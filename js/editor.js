(() => {
const { h, ic, btn, gh, cur, S, VIEWS, getMeta, encPath, commitTree, toB64, deploy, icons, editorPreview, editElement, decodeEditorText, editorMediaTypes } = window.DP;
const isHtml = (path) => /\.html?$/i.test(path);
const isEditable = (entry) => entry?.type === "blob" && ["100644", "100755"].includes(entry.mode);
const sessions = new Map();

async function listTree(api, sha) {
  const full = await gh(`${api}/trees/${sha}?recursive=1`);
  if (!full.truncated) return full.tree;
  const entries = [];
  const pending = [[sha, ""]];
  while (pending.length) {
    const [branch, prefix] = pending.pop();
    const result = await gh(`${api}/trees/${branch}`);
    if (result.truncated) throw new Error("Un dossier dépasse la limite de l’API GitHub.");
    for (const entry of result.tree) {
      const path = prefix + entry.path;
      if (entry.type === "tree") pending.push([entry.sha, path + "/"]);
      else entries.push({ ...entry, path });
    }
  }
  return entries;
}

const modes = {
  html: "htmlmixed", htm: "htmlmixed", svg: "xml", xml: "xml",
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "jsx",
  ts: "text/typescript", tsx: "text/typescript-jsx", json: "application/json",
  css: "css", scss: "text/x-scss", less: "text/x-less", md: "markdown",
  py: "python", sh: "shell", bash: "shell", yaml: "yaml", yml: "yaml", sql: "sql"
};

let codeMirrorReady;
function loadCodeMirror() {
  codeMirrorReady ||= Promise.all([
    loadAsset(h("link", { rel: "stylesheet", href: "css/vendor/codemirror.css" })),
    loadAsset(h("script", { src: "js/vendor/codemirror.js" }))
  ]).then(() => window.CodeMirror).catch((error) => {
    codeMirrorReady = null;
    throw error;
  });
  return codeMirrorReady;
}

function loadAsset(element) {
  return new Promise((resolve, reject) => {
    element.addEventListener("load", resolve, { once: true });
    element.addEventListener("error", () => {
      element.remove();
      reject(new Error("Le moteur d’édition n’a pas pu être chargé."));
    }, { once: true });
    document.head.append(element);
  });
}

function extension(path) {
  return (path.split("/").pop().split(".").pop() || "").toLowerCase();
}

function readDraft(key) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key));
    if (draft?.head?.sha && draft.head.tree?.sha && Array.isArray(draft.changes)) return { ...draft, changes: new Map(draft.changes) };
  } catch { /* Le stockage navigateur est facultatif. */ }
  return null;
}

function writeDraft(key, state) {
  if (state.changes.size) sessionStorage.setItem(key, JSON.stringify({ head: state.head, changes: [...state.changes] }));
  else sessionStorage.removeItem(key);
}

function fileData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.onerror = () => reject(new Error("Impossible de lire " + file.name));
    reader.readAsDataURL(file);
  });
}

const nameInput = (label, placeholder) => h("input", { class: "fe-input", "aria-label": label, placeholder });
const iconBtn = (label, icon, fn, cls = "") => h("button", { type: "button", class: "ed-icon-btn " + cls, title: label, "aria-label": label, onclick: fn }, ic(icon));
const fmtTime = (ms) => ms >= 1000 ? (ms / 1000).toFixed(1) + "s" : ms.toFixed(1) + "ms";

VIEWS["Éditeur"] = async (root) => {
  const route = window.DeployEditorRoute;
  const repo = route?.repo;
  if (!repo) {
    root.append(h("div", { class: "ed-login" }, h("p", {}, "Ouvrez un projet dans Deploy pour accéder à son éditeur."),
      h("a", { class: "fe-btn primary", href: "./#projets" }, "Choisir un projet")));
    return;
  }
  await window.DP.authReady;
  if (!root.isConnected) return;
  if (!S.user) {
    const gate = h("div", { class: "ed-login" },
      h("h2", {}, "Connexion GitHub requise"),
      h("p", {}, "Connectez-vous pour charger les fichiers de " + repo + "."));
    root.append(gate);
    await VIEWS.Git(gate);
    return;
  }
  const account = S.user;
  const project = await getMeta(repo);
  if (!root.isConnected || cur() !== repo) return;
  if (project.permissions?.push === false) throw new Error("Votre compte GitHub ne peut pas modifier ce dépôt.");
  document.title = `${project.name} · Éditeur Deploy`;
  document.getElementById("content-title").textContent = `/ ${project.name} / Éditeur`;
  const branch = project.default_branch;
  const api = `/repos/${repo}/git`;
  const ref = `${api}/ref/heads/${encPath(branch)}`;
  const key = `deploy_editor:${account.id || account.login}:${repo}:${branch}`;
  const saved = sessions.get(key) || readDraft(key);
  const remoteRef = await gh(ref);
  const base = saved?.changes.size ? saved.head : await gh(`${api}/commits/${remoteRef.object.sha}`);
  const head = { sha: base.sha, tree: { sha: base.tree.sha } };
  const [tree, CM] = await Promise.all([listTree(api, head.tree.sha), loadCodeMirror()]);
  if (!root.isConnected || cur() !== repo) return;

  const files = new Map(tree.filter((entry) => entry.type !== "tree").map((entry) => [entry.path, entry]));
  const state = saved?.changes.size ? saved : { head, changes: new Map() };
  sessions.set(key, state);
  const blobCache = new Map();
  let selected = "";
  let openedText = null;
  let activePreview = "";
  let previewTimer, fileVersion = 0, previewVersion = 0;
  let busy = false;

  const filter = nameInput("Filtrer les fichiers", "Filtrer les fichiers…");
  const list = h("ul", { class: "ed-files", "aria-label": "Fichiers du projet" });
  const title = h("strong", { class: "ed-path" }, "Sélectionnez un fichier");
  const codePane = h("div", { class: "ed-code-pane", hidden: true });
  const tabs = h("div", { class: "ed-tabs", role: "group", "aria-label": "Fichiers ouverts" });
  const documents = new Map(), openTabs = new Set(), expandedFolders = new Set();
  const code = CM(codePane, {
    theme: "deploy", screenReaderLabel: "Code source", lineNumbers: true, styleActiveLine: true,
    matchBrackets: true, autoCloseBrackets: true, indentUnit: 2, tabSize: 2,
    foldGutter: true, gutters: ["CodeMirror-linenumbers", "CodeMirror-foldgutter"],
    extraKeys: {
      "Ctrl-/": "toggleComment", "Cmd-/": "toggleComment",
      "Ctrl-h": "replace", "Cmd-Alt-f": "replace",
      Tab: (editor) => {
        if (editor.somethingSelected()) editor.indentSelection("add");
        else editor.replaceSelection(" ".repeat(editor.getOption("indentUnit")), "end", "+input");
      },
      "Shift-Tab": (editor) => editor.indentSelection("subtract"),
      Esc: (editor) => editor.getInputField().blur()
    }
  });
  const position = h("span");
  const language = h("span");
  const codeStatus = h("div", { class: "ed-code-status", hidden: true }, position,
    language, h("span", {}, "UTF-8"));
  const fileMessage = h("p", { class: "ed-message fe-meta" });
  const status = h("span", { class: "ed-status fe-meta", role: "status" });
  const message = nameInput("Message du commit", "Message du commit");
  const choices = h("select", { class: "fe-select", "aria-label": "Page à prévisualiser" });
  const size = h("select", { class: "fe-select ed-size", "aria-label": "Format de l’aperçu" },
    h("option", { value: "desktop" }, "Ordinateur"), h("option", { value: "mobile" }, "Mobile"));
  const publishedUrl = /^https?:\/\//i.test(project._url || "") ? project._url : "";
  const mode = h("select", { class: "fe-select", "aria-label": "Source de l’aperçu", hidden: !publishedUrl },
    h("option", { value: "draft" }, "Brouillon"), h("option", { value: "live" }, "Site publié"));
  const frame = h("iframe", { class: "ed-frame", sandbox: "", title: "Aperçu du projet", hidden: true, referrerpolicy: "no-referrer" });
  const publishedFrame = h("iframe", { class: "ed-frame", sandbox: "allow-scripts", title: "Aperçu du site publié", hidden: true, referrerpolicy: "no-referrer" });
  const stage = h("div", { class: "ed-preview-stage" }, frame, publishedFrame);
  const previewNote = h("p", { class: "ed-preview-note fe-meta", role: "status" });
  const importFile = h("input", { type: "file", tabindex: "-1", hidden: true });
  const find = iconBtn("Rechercher dans le fichier", "search", () => code.execCommand("findPersistent"));
  const rename = iconBtn("Renommer", "pencil", () => changePath(true));
  const remove = iconBtn("Supprimer", "trash-2", deleteFile);
  const discard = btn("Abandonner le brouillon", null, discardDraft);
  const save = btn("Enregistrer", "save", saveDraft);
  const publish = btn("Publier", "rocket", publishDraft, "primary");
  const newFile = iconBtn("Nouveau fichier", "file-plus", () => changePath(false));
  const upload = iconBtn("Importer un fichier", "upload", () => importFile.click());
  const selector = nameInput("Sélecteur CSS", "Sélecteur CSS, ex. .hero h1");
  const text = nameInput("Nouveau texte", "Nouveau texte");
  const style = nameInput("Style CSS", "Style CSS, ex. color: #155eef");
  const applyVisual = btn("Appliquer à l’élément", null, visualizeEdit);
  const visual = h("details", { class: "ed-inspector", hidden: true },
    h("summary", {}, "Modifier un élément HTML"),
    h("div", { class: "ed-inspector-fields" }, selector, text, style, applyVisual));

  const liveLink = publishedUrl && h("a", { class: "fe-btn ed-panel-action", href: publishedUrl, target: "_blank",
    rel: "noopener", title: "Ouvrir le site publié", "aria-label": "Ouvrir le site publié" }, ic("external-link"), "Ouvrir");

  const previewPanel = h("section", { class: "ed-panel ed-preview", "aria-label": "Aperçu du projet" },
    h("div", { class: "ed-panel-head" }, h("h2", {}, "Aperçu"), mode, size, liveLink),
    h("div", { class: "ed-preview-page" }, choices), stage, previewNote);
  const toggleLabel = h("span", {}, "Masquer l’aperçu");
  const previewToggle = h("button", { type: "button", class: "fe-btn", "aria-expanded": "true", onclick: () => {
    const hidden = previewPanel.hidden = !previewPanel.hidden;
    panes.classList.toggle("ed-code-only", hidden);
    toggleLabel.textContent = hidden ? "Afficher l’aperçu" : "Masquer l’aperçu";
    previewToggle.setAttribute("aria-expanded", String(!hidden));
    code.refresh();
  } }, ic("panel-right"), toggleLabel);
  const panes = h("div", { class: "ed-panes" },
    h("section", { class: "ed-panel ed-explorer", "aria-label": "Explorateur" },
      h("div", { class: "ed-panel-head" }, h("h2", {}, "Fichiers"),
        h("div", { class: "ed-panel-actions" }, newFile, upload, importFile)),
      filter, list),
    h("section", { class: "ed-panel ed-source", "aria-label": "Édition du code" },
      tabs, h("div", { class: "ed-panel-head ed-file-tools" }, title, find, rename, remove),
      fileMessage, codePane, visual, codeStatus), previewPanel);
  const projectLabel = h("strong", {}, project.name);
  const codeWorkspace = h("div", { class: "ed-code-workspace" },
    h("div", { class: "ed-toolbar" },
      h("span", { class: "ed-branch fe-meta" }, ic("git-branch"), branch),
      h("div", { class: "ed-publish-actions" }, message, previewToggle, discard, save, publish), status), panes);

  /* ---------- Interface « IDE » : barre, menus, rail, panneau d'outils, canevas de nœuds ---------- */
  const flowStatus = h("span", { class: "ed-flow-status", role: "status" });
  const flowTime = h("span", { class: "ed-flow-time" });
  const flowToast = h("div", { class: "ed-toast" }, flowStatus, flowTime);
  const fileCount = h("span");
  const changeCount = h("span");
  const pageName = h("span");
  const barChanges = h("span", { class: "ed-bar-changes" });
  const publishTime = h("span", { class: "ed-node-time" });

  const play = (label, fn) => h("button", { type: "button", class: "ed-node-run", title: label, "aria-label": label, onclick: fn }, ic("play"));
  const flowSave = play("Enregistrer le brouillon", saveDraft);
  const flowPublish = play("Publier", publishDraft);
  const flowPreview = play("Ouvrir l’aperçu", () => {
    showWorkspace(true);
    if (previewPanel.hidden) previewToggle.click();
    previewPanel.scrollIntoView({ block: "nearest" });
    if (!choices.hidden) choices.focus({ preventScroll: true });
    else mode.focus({ preventScroll: true });
  });
  const flowFiles = play("Ouvrir les fichiers", () => {
    showWorkspace(true);
    filter.focus();
  });
  const viewFlow = h("button", { type: "button", "aria-pressed": "true", onclick: () => showWorkspace(false) }, "Flux");
  const viewCode = h("button", { type: "button", "aria-pressed": "false", onclick: () => showWorkspace(true) }, "Code");
  const zoom = h("select", { "aria-label": "Zoom du canevas" },
    [75, 100, 125].map((level) => h("option", { value: level, selected: level === 100 }, level + "%")));
  const flowMessage = nameInput("Message de publication", "Message du commit");
  flowMessage.addEventListener("input", () => { message.value = flowMessage.value; });
  message.addEventListener("input", () => { flowMessage.value = message.value; });

  /* ----- Nœuds (même anatomie que la maquette : en-tête, champs avec pastille, ligne de sortie) ----- */
  const port = (name) => h("span", { class: "ed-node-port ed-port-" + name, "aria-hidden": "true" });
  const info = (tip) => h("span", { class: "ed-info", title: tip }, ic("info"));
  const field = (content, extra) => h("div", { class: "ed-field" }, h("span", {}, content), extra);
  const locked = (content) => h("div", { class: "ed-field locked" }, h("span", {}, content), ic("lock"));
  const row = (label, tip, content, ports = [], required = false) => h("div", { class: "ed-row" },
    h("span", { class: "ed-node-label" }, label, required && h("b", { class: "ed-req" }, "*"), info(tip)), content, ports.map(port));
  const node = (id, icon, name, description, rows, output, outPorts, tools) => h("article", { class: "ed-node ed-node-" + id },
    h("header", {}, h("h3", {}, ic(icon), h("span", { class: "ed-node-title" }, name), h("span", { class: "ed-node-tools" }, tools)), h("p", {}, description)),
    h("div", { class: "ed-node-rows" }, rows),
    h("footer", {}, h("span", {}, output), ic("list"), outPorts.map(port)));

  const sourceNode = node("files", "folder-tree", "Fichiers", "Consultez et modifiez le contenu du dépôt.",
    [row("Dépôt", "Fichiers du dépôt GitHub", field(fileCount))], "Fichiers source", ["out"], [flowFiles]);
  const draftNode = node("draft", "layers", "Brouillon", "Conservez vos modifications dans cet onglet.",
    [row("Modifications", "Changements non publiés", field(changeCount))], "Brouillon local", ["out"], [flowSave]);
  const previewNode = node("preview", "panels-top-left", "Aperçu", "Vérifiez le rendu des changements.",
    [row("Page active", "Page HTML affichée", field(pageName, ic("chevron-down")), ["model"], true),
      row("Fichiers", "Reçoit les fichiers du dépôt", locked("Réception des fichiers"), ["in"]),
      row("Brouillon", "Reçoit le brouillon", locked("Réception du brouillon"), ["in-draft"])],
    ["Rendu du site", ic("chevron-down")], ["out"], [flowPreview]);
  const publishNode = node("publish", "git-pull-request-arrow", "Publication", "Créez un commit et lancez le déploiement.",
    [row("Branche cible", "Branche qui reçoit le commit", locked(branch), ["in"], true),
      row("Message du commit", "Message du commit", flowMessage)],
    "Déploiement", ["out"], [publishTime, flowPublish]);

  const graph = h("div", { class: "ed-flow-graph" }, sourceNode, draftNode, previewNode, publishNode);
  const svgNS = "http://www.w3.org/2000/svg";
  const wires = document.createElementNS(svgNS, "svg");
  wires.setAttribute("class", "ed-flow-wires");
  wires.setAttribute("aria-hidden", "true");
  const routes = [[sourceNode, previewNode, "in"], [draftNode, previewNode, "in-draft"], [previewNode, publishNode, "in"]];
  const pathsSvg = routes.map(() => document.createElementNS(svgNS, "path"));
  wires.append(...pathsSvg);
  graph.prepend(wires);

  /* ----- Outils : panneau latéral et rail ----- */
  const openDraft = () => {
    showWorkspace(false);
    draftNode.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (!flowSave.disabled) flowSave.focus({ preventScroll: true });
  };
  const openPublish = () => {
    showWorkspace(false);
    publishNode.scrollIntoView({ block: "nearest", inline: "nearest" });
    flowMessage.focus({ preventScroll: true });
  };
  const tools = [
    ["Fichiers", "folder-tree", () => flowFiles.click()],
    ["Brouillon", "layers", openDraft],
    ["Aperçu", "panels-top-left", () => flowPreview.click()],
    ["Publication", "git-pull-request-arrow", openPublish]
  ];
  const toolButtons = tools.map(([label, icon, action]) => btn(label, icon, action, "ed-flow-link"));
  if (publishedUrl) toolButtons.push(h("a", { class: "fe-btn ed-flow-link", href: publishedUrl, target: "_blank", rel: "noopener" }, ic("external-link"), "Site publié"));
  const toolNames = [...tools.map((t) => t[0]), "Site publié"];
  const filterTools = nameInput("Filtrer les outils", "Filtrer les outils");
  const noTools = h("p", { class: "ed-flow-empty", hidden: true }, "Aucun outil trouvé.");
  filterTools.addEventListener("input", () => {
    const query = filterTools.value.trim().toLocaleLowerCase("fr");
    toolButtons.forEach((button, index) => {
      button.hidden = !toolNames[index].toLocaleLowerCase("fr").includes(query);
    });
    noTools.hidden = toolButtons.some((button) => !button.hidden);
  });

  const railFlow = iconBtn("Flux", "layout-grid", () => showWorkspace(false));
  const railCode = iconBtn("Fichiers et code", "folder-tree", () => { showWorkspace(true); filter.focus(); });
  const rail = h("nav", { class: "ed-rail", "aria-label": "Espace de travail" },
    railFlow, railCode,
    iconBtn("Rechercher dans les fichiers", "search", () => { showWorkspace(true); filter.focus(); }),
    iconBtn("Brouillon", "git-branch", openDraft),
    iconBtn("Aperçu", "eye", () => flowPreview.click()),
    iconBtn("Publication", "rocket", openPublish),
    iconBtn("Changer de thème", "sun-moon", () => document.getElementById("theme-toggle").click(), "ed-rail-end"));

  const sidebar = h("aside", { class: "ed-flow-sidebar", "aria-label": "Outils du projet" },
    h("div", { class: "ed-side-head" }, h("h2", {}, "Outils du projet"),
      iconBtn("Nouveau fichier", "square-pen", () => { showWorkspace(true); changePath(false); })),
    h("div", { class: "ed-search" }, filterTools, h("kbd", { class: "ed-kbd" }, "/")),
    h("div", { class: "ed-side-body" },
      h("p", { class: "ed-flow-caption" }, "Outils"),
      h("div", { class: "ed-flow-links" }, toolButtons, noTools)),
    h("button", { type: "button", class: "ed-flow-create", onclick: () => { showWorkspace(true); changePath(false); } }, "Nouveau fichier", ic("plus")));

  /* ----- Canevas : fil d'Ariane, nœuds, toast et contrôle de zoom ----- */
  const crumbs = (cls) => h("div", { class: "ed-crumb " + cls }, h("span", {}, project.name), ic("chevron-right"), h("span", { class: "on" }, ic("git-branch"), branch));
  const setZoom = (level) => { zoom.value = String(level); zoom.dispatchEvent(new Event("change")); };
  const lock = h("button", { type: "button", class: "ed-zoom-btn", "aria-label": "Verrouiller le zoom", "aria-pressed": "false", onclick: () => {
    const on = lock.getAttribute("aria-pressed") !== "true";
    lock.setAttribute("aria-pressed", String(on));
    zoom.disabled = on;
  } }, ic("lock-open"));
  const help = h("button", { type: "button", class: "ed-zoom-btn", "aria-label": "Raccourcis", title: "Raccourcis", onclick: () =>
    showStatus("Raccourcis : / filtre les outils · Ctrl+S enregistre le brouillon · Ctrl+H remplace · Ctrl+/ commente.") }, ic("circle-help"));
  const zoomBox = h("div", { class: "ed-zoom" }, lock, h("label", { class: "ed-zoom-select" }, zoom, ic("chevron-up")), help);
  const flow = h("div", { class: "ed-flow" }, sidebar,
    h("section", { class: "ed-flow-board", "aria-label": "Flux du projet" }, crumbs("ed-crumb-top"),
      h("div", { class: "ed-flow-scroll" }, graph),
      h("div", { class: "ed-flow-foot" }, flowToast, zoomBox)));

  /* ----- Barre du haut : logo · Flux | Code · projet · menus · panneaux ----- */
  let openMenu = null;
  function closeMenus() {
    openMenu?.classList.remove("open");
    openMenu?.firstChild?.setAttribute("aria-expanded", "false");
    openMenu = null;
  }
  const away = () => { if (root.isConnected) closeMenus(); else document.removeEventListener("click", away); };
  document.addEventListener("click", away);
  root.addEventListener("keydown", (event) => { if (event.key === "Escape") closeMenus(); });
  function menu(label, items) {
    const trigger = h("button", { type: "button", class: "ed-menu-btn", "aria-haspopup": "menu", "aria-expanded": "false" }, label);
    const pop = h("div", { class: "ed-pop", role: "menu" }, items.map((item) => item === "-" ? h("hr") :
      h("button", { type: "button", role: "menuitem", onclick: () => { closeMenus(); item[1](); } }, h("span", {}, item[0]), item[2] && h("kbd", {}, item[2]))));
    const wrap = h("div", { class: "ed-menu-item" }, trigger, pop);
    const toggle = () => {
      const was = openMenu === wrap;
      closeMenus();
      if (was) return;
      wrap.classList.add("open");
      trigger.setAttribute("aria-expanded", "true");
      openMenu = wrap;
    };
    trigger.addEventListener("click", (event) => { event.stopPropagation(); toggle(); });
    trigger.addEventListener("mouseenter", () => { if (openMenu && openMenu !== wrap) toggle(); });
    return wrap;
  }
  const inCode = (fn) => () => { showWorkspace(true); code.focus(); fn(); };
  const gh_ = (path) => () => window.open("https://github.com/" + repo + path, "_blank", "noopener");
  const toggleSide = () => { workspace.classList.toggle("ed-no-side"); requestAnimationFrame(() => code.refresh()); };
  const toggleStatus = () => workspace.classList.toggle("ed-no-status");
  const togglePreview = () => { showWorkspace(true); previewToggle.click(); };
  const themeClick = () => document.getElementById("theme-toggle").click();

  const menus = h("nav", { class: "ed-menu", "aria-label": "Menus" },
    menu("Fichier", [["Nouveau fichier", () => { showWorkspace(true); changePath(false); }], ["Importer un fichier…", () => importFile.click()], "-",
      ["Enregistrer le brouillon", saveDraft, "Ctrl S"], "-", ["Renommer", () => { showWorkspace(true); changePath(true); }], ["Supprimer", deleteFile],
      ["Fermer l’onglet", () => selected && closeTab(selected)], "-", ["Retour à Deploy", () => { location.href = "./"; }]]),
    menu("Édition", [["Annuler", inCode(() => code.undo()), "Ctrl Z"], ["Rétablir", inCode(() => code.redo()), "Ctrl Y"], "-",
      ["Rechercher", inCode(() => code.execCommand("findPersistent")), "Ctrl F"], ["Remplacer", inCode(() => code.execCommand("replace")), "Ctrl H"], "-",
      ["Abandonner le brouillon", discardDraft]]),
    menu("Sélection", [["Tout sélectionner", inCode(() => code.execCommand("selectAll")), "Ctrl A"], ["Commenter / décommenter", inCode(() => code.execCommand("toggleComment")), "Ctrl /"], "-",
      ["Augmenter l’indentation", inCode(() => code.execCommand("indentMore"))], ["Réduire l’indentation", inCode(() => code.execCommand("indentLess"))]]),
    menu("Affichage", [["Vue Flux", () => showWorkspace(false)], ["Vue Code", () => showWorkspace(true)], "-",
      ["Panneau latéral", toggleSide], ["Aperçu", togglePreview], ["Barre d’état", toggleStatus], "-",
      ["Zoom 75 %", () => setZoom(75)], ["Zoom 100 %", () => setZoom(100)], ["Zoom 125 %", () => setZoom(125)], "-", ["Changer de thème", themeClick]]),
    menu("Aller à", tools.map(([label, , action]) => [label, action])),
    menu("Exécuter", [["Publier (commit et déploiement)", publishDraft], ["Ouvrir l’aperçu", () => flowPreview.click()]]),
    menu("Git", [["Enregistrer le brouillon", saveDraft, "Ctrl S"], ["Publier", publishDraft], ["Abandonner le brouillon", discardDraft], "-",
      ["Ouvrir le dépôt sur GitHub", gh_("")], ["Historique des commits", gh_("/commits/" + encPath(branch))]]),
    menu("Développeur", [["Actions GitHub", gh_("/actions")], ["Paramètres du dépôt", gh_("/settings")],
      ...(publishedUrl ? [["Site publié", () => window.open(publishedUrl, "_blank", "noopener")]] : [])]),
    menu("Aide", [["Raccourcis clavier", () => showStatus("Raccourcis : / filtre les outils · Ctrl+S enregistre le brouillon · Ctrl+H remplace · Ctrl+/ commente.")]]));

  const home = h("a", { class: "ed-workbench-home", href: "./", title: "Retour à Deploy", "aria-label": "Retour à Deploy" });
  home.innerHTML = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 6l9 16H7z" fill="currentColor"/></svg>';
  const bar = h("div", { class: "ed-workbench-bar" }, home,
    h("div", { class: "ed-workbench-views", role: "group", "aria-label": "Espace de travail" }, viewFlow, viewCode),
    h("a", { class: "ed-project", href: "./#projets", title: "Changer de projet" }, h("span", {}, project.name), ic("chevron-down")),
    menus,
    h("div", { class: "ed-bar-icons" },
      iconBtn("Panneau latéral", "panel-left", toggleSide, "ed-bar-ico"),
      iconBtn("Barre d’état", "panel-bottom", toggleStatus, "ed-bar-ico"),
      iconBtn("Aperçu", "panel-right", togglePreview, "ed-bar-ico"),
      h("span", { class: "ed-bar-sep", "aria-hidden": "true" }),
      iconBtn("Changer de thème", "sun-moon", themeClick, "ed-bar-ico")));

  const statusBar = h("footer", { class: "ed-statusbar" }, crumbs("ed-crumb-bottom"), h("span", { class: "ed-sp" }), barChanges);
  const workspace = h("div", { class: "ed-workspace" }, bar, h("div", { class: "ed-body" }, rail, flow, codeWorkspace), statusBar);
  root.append(workspace);
  showWorkspace(false);

  function showWorkspace(editing) {
    codeWorkspace.hidden = !editing;
    flow.hidden = editing;
    for (const [button, on] of [[viewFlow, !editing], [viewCode, editing], [railFlow, !editing], [railCode, editing]]) {
      button.setAttribute("aria-pressed", String(on));
    }
    workspace.classList.toggle("ed-mode-code", editing);
    closeMenus();
    if (editing) requestAnimationFrame(() => { code.refresh(); fitPreview(); });
  }

  function drawConnections() {
    const bounds = graph.getBoundingClientRect();
    for (const [i, [from, to, targetPort]] of routes.entries()) {
      const out = from.querySelector(".ed-port-out").getBoundingClientRect();
      const input = to.querySelector(".ed-port-" + targetPort).getBoundingClientRect();
      const scale = Number(zoom.value) / 100;
      const x1 = (out.left + out.width / 2 - bounds.left) / scale;
      const y1 = (out.top + out.height / 2 - bounds.top) / scale;
      const x2 = (input.left + input.width / 2 - bounds.left) / scale;
      const y2 = (input.top + input.height / 2 - bounds.top) / scale;
      const bend = Math.max(12, (x2 - x1) / 2);
      pathsSvg[i].setAttribute("d", `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`);
    }
  }

  zoom.addEventListener("change", () => {
    graph.style.zoom = Number(zoom.value) / 100;
    drawConnections();
  });
  const graphObserver = new ResizeObserver(() => {
    if (!root.isConnected) graphObserver.disconnect();
    else if (!flow.hidden) drawConnections();
  });
  [graph, sourceNode, draftNode, previewNode, publishNode].forEach((item) => graphObserver.observe(item));

  function fitPreview() {
    const { clientWidth, clientHeight } = stage;
    if (!clientWidth || !clientHeight) return;
    const width = size.value === "mobile" ? 390 : 1280;
    const scale = Math.min(1, clientWidth / width);
    stage.style.setProperty("--ed-page-width", width + "px");
    stage.style.setProperty("--ed-page-height", Math.ceil(clientHeight / scale) + "px");
    stage.style.setProperty("--ed-page-scale", scale);
  }

  const fitObserver = new ResizeObserver(() => {
    if (root.isConnected) {
      fitPreview();
      if (!codePane.hidden) code.refresh();
    } else fitObserver.disconnect();
  });
  fitObserver.observe(stage);


  function entry(path) {
    return state.changes.has(path) ? state.changes.get(path) : files.get(path);
  }

  function paths() {
    return [...new Set([...files.keys(), ...state.changes.keys()])].filter((path) => isEditable(entry(path))).sort((a, b) => a.localeCompare(b));
  }

  async function read(path) {
    const file = entry(path);
    if (!isEditable(file)) throw new Error("Fichier indisponible : " + path);
    if (file.content !== undefined) return file.content;
    if (!blobCache.has(file.sha)) blobCache.set(file.sha, gh(`${api}/blobs/${file.sha}`).then((blob) => {
      if (blob?.encoding !== "base64") throw new Error("Format de fichier indisponible.");
      return blob.content.replace(/\s/g, "");
    }).catch((error) => { blobCache.delete(file.sha); throw error; }));
    return blobCache.get(file.sha);
  }

  function showStatus(text, ok = false) {
    status.textContent = flowStatus.textContent = text;
    flowTime.textContent = "";
    flowToast.classList.toggle("ok", ok);
  }

  function refreshControls() {
    for (const control of [publish, newFile, upload, message]) control.disabled = busy;
    save.disabled = flowSave.disabled = busy || !state.changes.size;
    flowMessage.disabled = flowPublish.disabled = busy;
    changeCount.textContent = state.changes.size ? `${state.changes.size} fichier(s) modifié(s)` : "Aucune modification";
    barChanges.textContent = changeCount.textContent;
    discard.disabled = busy || !state.changes.size;
    rename.disabled = remove.disabled = busy || !selected || !entry(selected);
    code.setOption("readOnly", busy);
    find.disabled = codePane.hidden;
    applyVisual.disabled = busy;
  }

  function renderFiles() {
    const query = filter.value.trim().toLowerCase();
    const allPaths = paths();
    fileCount.textContent = allPaths.length === 1 ? "1 fichier" : `${allPaths.length} fichiers`;
    const available = allPaths.filter((path) => path.toLowerCase().includes(query));
    const folders = new Map([["", list]]);
    list.replaceChildren();
    for (const path of available) {
      const parts = path.split("/");
      const name = parts.pop();
      let prefix = "";
      let parent = list;
      for (const part of parts) {
        prefix += part + "/";
        if (!folders.has(prefix)) {
          const key = prefix;
          const children = h("ul", { class: "ed-tree-children" });
          const folder = h("details", { open: Boolean(query) || expandedFolders.has(key) },
            h("summary", {}, h("span", { class: "ed-tree-marker", "aria-hidden": "true" }, "▸"), h("span", {}, part)), children);
          folder.querySelector("summary").addEventListener("click", () => {
            if (folder.open) expandedFolders.delete(key);
            else expandedFolders.add(key);
          });
          parent.append(h("li", {}, folder));
          folders.set(key, children);
        }
        parent = folders.get(prefix);
      }
      const item = h("button", { type: "button", class: "ed-file", "aria-current": path === selected ? "true" : null,
        title: path, "aria-label": path, onclick: () => openFile(path, true) },
      h("span", { class: "ed-file-type", "aria-hidden": "true" }, extension(path).slice(0, 3)),
      h("span", { class: "ed-file-name" }, name),
      state.changes.has(path) && h("span", { class: "ed-changed", title: "Modifié" }, "●"));
      parent.append(h("li", {}, item));
    }
    if (!available.length) list.append(h("li", { class: "ed-message fe-meta" }, "Aucun fichier."));
    renderTabs();
    refreshControls();
  }

  function renderTabs() {
    tabs.replaceChildren(...[...openTabs].map((path) => h("div", {
      class: "ed-tab" + (path === selected ? " ed-tab-active" : "")
    },
    h("button", { type: "button", class: "ed-tab-select", title: path, "aria-current": path === selected ? "true" : null,
      onclick: () => openFile(path, true) }, path.split("/").pop()),
    state.changes.has(path) && h("span", { class: "ed-changed", title: "Modifié" }, "●"),
    h("button", { type: "button", class: "ed-tab-close", title: "Fermer " + path,
      "aria-label": "Fermer " + path, onclick: () => closeTab(path) }, "×"))));
  }

  function closeTab(path) {
    const paths = [...openTabs];
    const index = paths.indexOf(path);
    openTabs.delete(path);
    if (selected === path) openFile(paths[index + 1] || paths[index - 1] || "", true);
    else renderTabs();
  }

  function updatePages(preferred = activePreview) {
    const pages = paths().filter(isHtml);
    activePreview = pages.includes(preferred) ? preferred
      : ["index.html", "docs/index.html", "public/index.html", ...pages].find((path) => pages.includes(path)) || "";
    choices.replaceChildren(...pages.map((path) => h("option", { value: path }, path)));
    choices.value = activePreview;
    pageName.textContent = activePreview || (publishedUrl ? "Site publié" : "Aucune page HTML");
    choices.hidden = mode.value === "live" || !pages.length;
    size.hidden = !pages.length && !publishedUrl;
    queuePreview();
  }

  function queuePreview() {
    clearTimeout(previewTimer);
    const version = ++previewVersion;
    const live = mode.value === "live";
    choices.hidden = live || !activePreview;
    publishedFrame.hidden = !live;
    if (live) {
      frame.hidden = true;
      if (!publishedFrame.hasAttribute("src")) publishedFrame.src = publishedUrl;
      previewNote.textContent = "Version publiée. Ouvrez le site dans un onglet si son serveur bloque l’intégration.";
      return;
    }
    if (!activePreview) {
      frame.hidden = true;
      previewNote.textContent = "Ajoutez une page HTML ou ouvrez le site publié pour voir le rendu de l’application compilée.";
      return;
    }
    previewTimer = setTimeout(async () => {
      if (!root.isConnected) return;
      try {
        const source = await editorPreview(activePreview, read);
        if (!root.isConnected || version !== previewVersion) return;
        frame.hidden = false;
        if (frame.srcdoc !== source) frame.srcdoc = source;
        previewNote.textContent = "Brouillon · HTML, CSS et médias. Les scripts sont disponibles sur le site publié.";
      } catch (error) {
        if (version !== previewVersion) return;
        frame.hidden = true;
        previewNote.textContent = "Aperçu indisponible. " + error.message;
      }
    }, 350);
  }

  async function openFile(path, focus = false) {
    selected = path;
    if (path) {
      openTabs.add(path);
      const parts = path.split("/");
      parts.pop();
      parts.forEach((_, i) => expandedFolders.add(parts.slice(0, i + 1).join("/") + "/"));
    }
    const version = ++fileVersion;
    openedText = null;
    title.textContent = path || "Sélectionnez un fichier";
    codePane.hidden = codeStatus.hidden = visual.hidden = true;
    selector.value = text.value = style.value = "";
    fileMessage.textContent = path ? "Chargement du fichier…" : "";
    fileMessage.hidden = !path;
    renderFiles();
    if (!path) return;
    if (isHtml(path) && path !== activePreview) updatePages(path);
    try {
      const bytes = await read(path);
      if (version !== fileVersion || !root.isConnected) return;
      if (editorMediaTypes[path.split(".").pop().toLowerCase()] && !/\.svg$/i.test(path)) throw new TypeError("Fichier multimédia");
      const source = decodeEditorText(bytes);
      if (source.includes("\0")) throw new TypeError("Fichier binaire");
      const activeMode = Object.hasOwn(modes, extension(path)) ? modes[extension(path)] : null;
      let doc = documents.get(path);
      if (!doc || doc.getValue() !== source) {
        doc = new CM.Doc(source, activeMode);
        documents.set(path, doc);
      }
      openedText = source;
      if (code.getDoc() !== doc) code.swapDoc(doc);
      codePane.hidden = codeStatus.hidden = false;
      const labels = { htmlmixed: "HTML", javascript: "JavaScript", "text/typescript": "TypeScript",
        "text/typescript-jsx": "TypeScript JSX", "application/json": "JSON", python: "Python", markdown: "Markdown" };
      language.textContent = labels[activeMode] || activeMode?.replace("text/x-", "").toUpperCase() || "Texte";
      code.refresh();
      updatePosition();
      refreshControls();
      if (focus) code.focus();
      visual.hidden = !isHtml(path);
      fileMessage.hidden = true;
    } catch (error) {
      if (version !== fileVersion || !root.isConnected) return;
      fileMessage.textContent = error instanceof TypeError ? "Fichier binaire. Importez un fichier du même nom pour le remplacer." : error.message;
    }
  }

  function setChange(path, file) {
    if (file === null && !files.has(path)) state.changes.delete(path);
    else state.changes.set(path, file);
  }

  function changed() {
    showStatus(state.changes.size ? `${state.changes.size} fichier(s) modifié(s) · brouillon non enregistré` : "Aucune modification.");
    refreshControls();
  }

  function updateCode() {
    if (busy || !selected || codePane.hidden || openedText === code.getValue()) return;
    const current = entry(selected);
    const content = toB64(code.getValue());
    const original = files.get(selected);
    if (original && blobCache.has(original.sha)) {
      const path = selected;
      const snapshot = code.getValue();
      blobCache.get(original.sha).then((originalContent) => {
        if (originalContent === content && selected === path && code.getValue() === snapshot && state.changes.get(path)?.content === content) {
          state.changes.delete(path);
          changed();
          renderFiles();
        }
      });
    }
    setChange(selected, { mode: current.mode, type: "blob", content });
    openedText = code.getValue();
    updatePosition();
    changed();
    renderFiles();
    queuePreview();
  }

  function validatePath(value) {
    if (!value || value.split("/").some((part) => !part || /^\.{1,2}$|^\.git$/i.test(part)) || /[\\\x00-\x1f]/.test(value)) {
      throw new Error("Saisissez un chemin relatif au dépôt, par exemple pages/contact.html.");
    }
    for (const existing of new Set([...files.keys(), ...state.changes.keys()])) {
      if (entry(existing) && (existing.startsWith(value + "/") || value.startsWith(existing + "/"))) {
        throw new Error("Un fichier ou un dossier utilise déjà ce chemin.");
      }
    }
    return value;
  }

  async function changePath(renaming) {
    if (busy) return;
    const source = selected;
    const value = prompt(renaming ? "Nouveau chemin du fichier" : "Chemin du nouveau fichier", renaming ? source : "");
    if (value === null || (renaming && value.trim() === source)) return;
    try {
      const path = validatePath(value.trim());
      if (entry(path)) throw new Error("Un fichier existe déjà à ce chemin.");
      const previous = renaming ? entry(source) : { type: "blob", mode: "100644", content: "" };
      setChange(path, previous);
      if (renaming) {
        setChange(source, null);
        openTabs.delete(source);
        documents.delete(source);
      }
      changed();
      updatePages(path === activePreview || source === activePreview ? path : activePreview);
      await openFile(path);
      if (!codePane.hidden) code.focus();
    } catch (error) { showStatus(error.message); }
  }

  function deleteFile() {
    if (busy || !selected || !confirm(`Supprimer ${selected} du brouillon ?`)) return;
    setChange(selected, null);
    openTabs.delete(selected);
    documents.delete(selected);
    changed();
    updatePages();
    openFile("");
  }

  function saveDraft() {
    if (busy || !state.changes.size) return;
    try {
      writeDraft(key, state);
      showStatus("Brouillon enregistré dans cet onglet.", true);
    } catch { showStatus("Stockage de l’onglet plein ou indisponible. Le brouillon reste en mémoire."); }
  }

  function discardDraft() {
    if (busy || !confirm("Abandonner les modifications de ce brouillon ?")) return;
    try { sessionStorage.removeItem(key); } catch { /* Stockage indisponible. */ }
    state.changes.clear();
    sessions.delete(key);
    if (root.isConnected) window.Deploy.render("Éditeur", root.parentElement);
  }

  async function publishDraft() {
    if (busy) return;
    const count = state.changes.size;
    const question = count ? `Publier ${count} fichier(s) sur ${repo}, branche ${branch} ?` : `Relancer le déploiement de ${repo} ?`;
    if (!confirm(question)) return;
    const t0 = performance.now();
    busy = true;
    refreshControls();
    let committed = false;
    try {
      if (count) {
        showStatus("Publication du commit…");
        const current = await gh(ref);
        if (current.object.sha !== state.head.sha) {
          throw new Error("La branche GitHub a avancé. Copiez vos modifications avant d’abandonner ce brouillon et de recharger les fichiers.");
        }
        const entries = [];
        for (const [path, file] of state.changes) {
          if (!file) {
            entries.push({ path, mode: files.get(path).mode, type: "blob", sha: null });
            continue;
          }
          let sha = file.sha;
          if (file.content !== undefined) {
            const blob = await gh(`${api}/blobs`, { method: "POST", body: { content: file.content, encoding: "base64" } });
            sha = blob.sha;
            blobCache.set(sha, Promise.resolve(file.content));
          }
          entries.push({ path, mode: file.mode, type: "blob", sha });
        }
        const result = await commitTree(repo, branch, state.head, entries, message.value.trim() || "Modifier le site depuis Deploy");
        committed = true;
        for (const item of entries) {
          if (item.sha) files.set(item.path, item);
          else files.delete(item.path);
        }
        state.head = result;
        state.changes.clear();
        try { sessionStorage.removeItem(key); } catch { /* Le commit est déjà publié. */ }
        renderFiles();
      }
      showStatus("Lancement du déploiement…");
      await deploy(repo, branch);
      showStatus(count ? "Commit publié. Déploiement lancé." : "Déploiement lancé.", true);
      flowTime.textContent = publishTime.textContent = fmtTime(performance.now() - t0);
    } catch (error) {
      showStatus((committed ? "Commit publié. Déploiement manuel impossible : " : "") + error.message);
    } finally {
      busy = false;
      refreshControls();
    }
  }

  function visualizeEdit() {
    if (busy || codePane.hidden || !isHtml(selected) || !selector.value.trim()) return;
    try {
      if (!text.value && !style.value) throw new Error("Saisissez un texte ou des déclarations CSS à appliquer.");
      const source = editElement(code.getValue(), selector.value.trim(), text.value, style.value);
      code.replaceRange(source, { line: 0, ch: 0 }, code.posFromIndex(code.getValue().length), "+input");
    } catch (error) { showStatus(error.message); }
  }

  importFile.addEventListener("change", async () => {
    const file = importFile.files[0];
    importFile.value = "";
    if (!file || busy) return;
    const folder = selected.includes("/") ? selected.slice(0, selected.lastIndexOf("/") + 1) : "";
    const value = prompt("Chemin dans le projet", folder + file.name);
    if (value === null) return;
    try {
      const path = validatePath(value.trim());
      const previous = entry(path);
      if (previous && (!isEditable(previous) || !confirm(`Remplacer ${path} dans le brouillon ?`))) return;
      const content = await fileData(file);
      if (busy || !root.isConnected) return;
      setChange(path, { mode: previous?.mode || "100644", type: "blob", content });
      changed();
      updatePages();
      openFile(path);
    } catch (error) { showStatus(error.message); }
  });

  function updatePosition() {
    const { line, ch } = code.getCursor();
    position.textContent = `Ligne ${line + 1}, col. ${ch + 1}`;
  }

  code.on("cursorActivity", updatePosition);
  code.on("change", updateCode);
  filter.addEventListener("input", renderFiles);
  choices.addEventListener("change", () => updatePages(choices.value));
  size.addEventListener("change", fitPreview);
  mode.addEventListener("change", queuePreview);
  root.addEventListener("keydown", (event) => {
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) {
      event.preventDefault();
      (flow.hidden ? filter : filterTools).focus();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      saveDraft();
    }
  });

  showStatus(state.changes.size ? "Brouillon restauré." : "Enregistrer conserve un brouillon dans cet onglet.");
  renderFiles();
  updatePages();
  await openFile(activePreview || paths()[0] || "");
  icons();
};
})();
