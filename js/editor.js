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
  const tree = await listTree(api, head.tree.sha);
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
  const code = h("textarea", { class: "ed-code", "aria-label": "Code source", "aria-describedby": "ed-shortcuts",
    spellcheck: "false", autocomplete: "off", autocapitalize: "off", wrap: "off" });
  const gutter = h("pre", { class: "ed-gutter", "aria-hidden": "true" });
  const codePane = h("div", { class: "ed-code-pane", hidden: true }, gutter, code);
  const position = h("span");
  const codeStatus = h("div", { class: "ed-code-status", hidden: true }, position,
    h("span", { id: "ed-shortcuts" }, "Ctrl/⌘ + S · Enregistrer"));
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
  const rename = btn("Renommer", "pencil", () => changePath(true));
  const remove = btn("Supprimer", "trash-2", deleteFile);
  const discard = btn("Abandonner le brouillon", null, discardDraft);
  const save = btn("Enregistrer", "save", saveDraft);
  const publish = btn("Publier", "rocket", publishDraft, "primary");
  const newFile = btn("Nouveau", "file-plus", () => changePath(false));
  newFile.setAttribute("aria-label", "Nouveau fichier");
  const upload = btn("Importer", "upload", () => importFile.click());
  const selector = nameInput("Sélecteur CSS", "Sélecteur CSS, ex. .hero h1");
  const text = nameInput("Nouveau texte", "Nouveau texte");
  const style = nameInput("Style CSS", "Style CSS, ex. color: #155eef");
  const applyVisual = btn("Appliquer à l’élément", null, visualizeEdit);
  const visual = h("details", { class: "ed-inspector", hidden: true },
    h("summary", {}, "Modifier un élément HTML"),
    h("div", { class: "ed-inspector-fields" }, selector, text, style, applyVisual));

  const liveLink = publishedUrl && h("a", { class: "fe-btn ed-panel-action", href: publishedUrl, target: "_blank",
    rel: "noopener", title: "Ouvrir le site publié", "aria-label": "Ouvrir le site publié" }, ic("external-link"), "Ouvrir");

  root.append(h("div", { class: "ed-workspace" },
    h("div", { class: "ed-toolbar" },
      h("span", { class: "ed-branch fe-meta" }, h("strong", {}, project.name), ic("git-branch"), branch),
      h("div", { class: "ed-publish-actions" }, message, discard, save, publish), status),
    h("div", { class: "ed-panes" },
      h("section", { class: "ed-panel ed-explorer", "aria-label": "Explorateur" },
        h("div", { class: "ed-panel-head" }, h("h2", {}, "Fichiers"),
          h("div", { class: "ed-panel-actions" }, newFile, upload, importFile)),
        filter, list),
      h("section", { class: "ed-panel ed-source", "aria-label": "Édition du code" },
        h("div", { class: "ed-panel-head" }, title, rename, remove),
        fileMessage, codePane, visual, codeStatus),
      h("section", { class: "ed-panel ed-preview", "aria-label": "Aperçu du projet" },
        h("div", { class: "ed-panel-head" }, h("h2", {}, "Aperçu"), mode, size, liveLink),
        h("div", { class: "ed-preview-page" }, choices),
        stage, previewNote))));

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
    if (root.isConnected) fitPreview();
    else fitObserver.disconnect();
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

  function showStatus(text) {
    status.textContent = text;
  }

  function refreshControls() {
    for (const control of [publish, newFile, upload, message]) control.disabled = busy;
    save.disabled = busy || !state.changes.size;
    discard.disabled = busy || !state.changes.size;
    rename.disabled = remove.disabled = busy || !selected || !entry(selected);
    code.readOnly = busy;
    applyVisual.disabled = busy;
  }

  function renderFiles() {
    const query = filter.value.trim().toLowerCase();
    list.replaceChildren(...paths().filter((path) => path.toLowerCase().includes(query)).map((path) => {
      const separator = path.lastIndexOf("/");
      const item = h("button", { type: "button", class: "ed-file", "aria-current": path === selected ? "true" : null,
        title: path, "aria-label": path, onclick: () => openFile(path) },
      h("span", { class: "ed-file-name" }, path.slice(separator + 1)),
      separator >= 0 && h("span", { class: "ed-file-directory" }, path.slice(0, separator)),
      state.changes.has(path) && h("span", { class: "ed-changed", title: "Modifié" }, "●"));
      return h("li", {}, item);
    }));
    if (!list.children.length) list.append(h("li", { class: "ed-message fe-meta" }, "Aucun fichier."));
    refreshControls();
  }

  function updatePages(preferred = activePreview) {
    const pages = paths().filter(isHtml);
    activePreview = pages.includes(preferred) ? preferred
      : ["index.html", "docs/index.html", "public/index.html", ...pages].find((path) => pages.includes(path)) || "";
    choices.replaceChildren(...pages.map((path) => h("option", { value: path }, path)));
    choices.value = activePreview;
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

  async function openFile(path) {
    selected = path;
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
      code.value = openedText = source;
      codePane.hidden = codeStatus.hidden = false;
      code.scrollTop = code.scrollLeft = 0;
      updateGutter();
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
    if (busy || !selected || codePane.hidden || openedText === code.value) return;
    const current = entry(selected);
    const content = toB64(code.value);
    const original = files.get(selected);
    if (original && blobCache.has(original.sha)) {
      const path = selected;
      const snapshot = code.value;
      blobCache.get(original.sha).then((originalContent) => {
        if (originalContent === content && selected === path && code.value === snapshot && state.changes.get(path)?.content === content) {
          state.changes.delete(path);
          changed();
          renderFiles();
        }
      });
    }
    setChange(selected, { mode: current.mode, type: "blob", content });
    openedText = code.value;
    updateGutter();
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
      if (renaming) setChange(source, null);
      changed();
      updatePages(path === activePreview || source === activePreview ? path : activePreview);
      await openFile(path);
      if (!codePane.hidden) code.focus();
    } catch (error) { showStatus(error.message); }
  }

  function deleteFile() {
    if (busy || !selected || !confirm(`Supprimer ${selected} du brouillon ?`)) return;
    setChange(selected, null);
    changed();
    updatePages();
    openFile("");
  }

  function saveDraft() {
    if (busy || !state.changes.size) return;
    try {
      writeDraft(key, state);
      showStatus("Brouillon enregistré dans cet onglet.");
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
      showStatus(count ? "Commit publié. Déploiement lancé." : "Déploiement lancé.");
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
      code.value = editElement(code.value, selector.value.trim(), text.value, style.value);
      updateCode();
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
    const before = code.value.slice(0, code.selectionStart);
    const line = before.split("\n").length;
    const column = before.length - before.lastIndexOf("\n");
    position.textContent = `Ligne ${line}, col. ${column}`;
  }

  function updateGutter() {
    const total = code.value.split("\n").length;
    gutter.textContent = Array.from({ length: total }, (_, i) => i + 1).join("\n");
    gutter.scrollTop = code.scrollTop;
    updatePosition();
  }

  code.addEventListener("scroll", () => { gutter.scrollTop = code.scrollTop; });
  code.addEventListener("selectionchange", updatePosition);
  code.addEventListener("keyup", updatePosition);
  code.addEventListener("click", updatePosition);
  code.addEventListener("keydown", (event) => {
    if (busy) return;
    if (event.key === "Escape") code.blur();
    if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || code.readOnly || code.selectionStart !== code.selectionEnd) return;
    event.preventDefault();
    code.setRangeText("  ", code.selectionStart, code.selectionEnd, "end");
    updateCode();
  });
  code.addEventListener("input", updateCode);
  filter.addEventListener("input", renderFiles);
  choices.addEventListener("change", () => updatePages(choices.value));
  size.addEventListener("change", fitPreview);
  mode.addEventListener("change", queuePreview);
  root.addEventListener("keydown", (event) => {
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
