/* Onglet Projets : bandeau d'état, assistant de création sur un espace quadrillé (les étapes montent l'une après l'autre), liste des projets.
   Chargé après project.js : remplace la vue « Projets ». */
(() => {
const { h, ic, btn, gh, act, ago, S, icons, repos, setupAuto, match, toB64, TEMPLATES, upsertVar, VIEWS } = window.DP;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NEUTRAL = ["cancelled", "skipped", "neutral"];
// Une seule source de vérité pour le libellé, la pastille et le compteur d'alertes : tout ce qui n'est ni réussi, ni en cours, ni annulé est un échec (failure, startup_failure, timed_out…).
const kind = (r) => !r ? "" : r.status !== "completed" ? "run" : r.conclusion === "success" ? "ok" : NEUTRAL.includes(r.conclusion) ? "" : "fail";
const state = (r) => !r ? "" : r.status !== "completed" ? "En cours" : r.conclusion === "success" ? "Prêt" : r.conclusion === "cancelled" ? "Annulé" : r.conclusion === "skipped" ? "Ignoré" : r.conclusion === "neutral" ? "Neutre" : "Échec";

/* ---------- Chargement de la création : flou sur le contenu + popup translucide, une étape après l'autre ---------- */
// Même interface que loading() : step(texte) ajoute une étape (la précédente passe à « terminée »), done(cb) affiche « Accéder au projet », close() ferme.
function progress(title) {
  const host = document.querySelector(".content"), page = host.querySelector(".content-body");
  const sub = h("span", { class: "dp-sub" }, "Merci de patienter…");
  const head = h("div", { class: "dp-head" }, h("span", { class: "dp-spin", "aria-hidden": "true" }), h("b", { class: "dp-title" }, title), sub);
  const list = h("ol", { class: "dp-steps" }), foot = h("div", { class: "dp-foot" });
  const card = h("div", { class: "dp-card", role: "dialog", "aria-modal": "true", "aria-label": title, tabindex: "-1" }, head, list, foot);
  const o = h("div", { class: "dp-overlay" }, card);
  let cur = null, closed = false;
  const finish = () => cur && cur.classList.add("done");
  const close = () => {
    if (closed) return;
    closed = true; page.inert = false; o.classList.add("out");
    setTimeout(() => { o.remove(); host.classList.remove("dp-busy"); }, 260);
  };
  host.classList.add("dp-busy");
  o.style.top = page.offsetTop + "px";
  page.inert = true; host.append(o); card.focus({ preventScroll: true });
  return {
    step(t) {
      finish();
      cur = h("li", { class: "dp-step" }, h("span", { class: "dp-ico", "aria-hidden": "true" }), h("span", {}, t));
      list.append(cur);
    },
    done(onGo) {
      finish(); head.classList.add("ok"); sub.textContent = "Votre projet est prêt.";
      const go = btn("Accéder au projet", "arrow-right", () => { close(); if (onGo) onGo(); }, "primary");
      foot.append(go); icons(); go.focus();
    },
    close,
  };
}

/* ---------- Assistant de création ---------- */
const FLOW = {
  github: ["Choisir une méthode", "Sélectionner un dépôt", "Créer et déployer"],
  hello: ["Choisir une méthode", "Créer et déployer"],
  tpl: ["Choisir une méthode", "Choisir un modèle", "Créer et déployer"],
  upload: ["Choisir une méthode", "Importer les fichiers", "Créer et déployer"],
};
const METHODS = [
  ["github", "github", "Continuer avec GitHub", "Importer un dépôt existant", "", true],
  ["hello", "globe", "Démarrer avec une page d'accueil", "Une page minimale, prête à être publiée", "green"],
  ["tpl", "compass", "Choisir un modèle", "Portfolio, lien en bio, page en construction…", "blue"],
  ["upload", "folder-open", "Importer des fichiers statiques", "HTML, CSS, JS, images : un seul commit", "amber"],
];
const MAX_FILES = 300;
const readB64 = (f) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result.split(",")[1]); r.onerror = ko; r.readAsDataURL(f); });
// Chemins des fichiers : si un dossier a été choisi, on retire le dossier parent commun pour que index.html soit à la racine du site.
const toItems = (fs) => {
  const raw = fs.map((f) => f.webkitRelativePath || f.name), top = raw[0]?.includes("/") ? raw[0].split("/")[0] + "/" : "";
  const strip = top && raw.every((p) => p.startsWith(top));
  return fs.map((f, i) => ({ f, path: strip ? raw[i].slice(top.length) : raw[i] }));
};
const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + " Mo" : Math.max(1, Math.round(b / 1024)) + " Ko");

async function pushFiles(repo, items, L) {
  L.step(`Envoi de ${items.length} fichier(s)`);
  const base = `/repos/${repo.full_name}`, ref = await gh(`${base}/git/ref/heads/${repo.default_branch}`), head = await gh(`${base}/git/commits/${ref.object.sha}`), tree = [];
  for (const { f, path } of items) {
    const blob = await gh(`${base}/git/blobs`, { method: "POST", body: { content: await readB64(f), encoding: "base64" } });
    tree.push({ path, mode: "100644", type: "blob", sha: blob.sha });
  }
  const t = await gh(`${base}/git/trees`, { method: "POST", body: { base_tree: head.tree.sha, tree } });
  const c = await gh(`${base}/git/commits`, { method: "POST", body: { message: "Initial deploy", tree: t.sha, parents: [ref.object.sha] } });
  await gh(`${base}/git/refs/heads/${repo.default_branch}`, { method: "PATCH", body: { sha: c.sha } });
}
async function createSite(n, L, D) {
  L.step("Création du dépôt GitHub");
  const repo = await gh("/user/repos", { method: "POST", body: { name: n, auto_init: true, description: "Créé avec Deploy" } });
  await sleep(1500);
  if (D.method === "upload") await pushFiles(repo, D.items, L);
  else {
    L.step("Ajout de la page d'accueil");
    await gh(`/repos/${repo.full_name}/contents/index.html`, { method: "PUT", body: { message: "Initial deploy", content: toB64(TEMPLATES[D.tpl](n)), branch: repo.default_branch } });
  }
  await setupAuto(repo.full_name, L);
  L.step("Site en ligne");
  return repo;
}

// Une étape = une carte dans l'espace quadrillé : titre, sous-titre, contenu et pied (Retour / Suivant).
const pane = (title, sub, content, back, next) => h("div", { class: "cf-wz-pane next" }, h("div", { class: "cf-wz-card" },
  h("div", { class: "cf-wz-body" }, h("b", { class: "cf-wz-h" }, title), sub && h("p", { class: "cf-wz-sub" }, sub), content),
  (back || next) && h("div", { class: "cf-wz-foot" }, back || h("span"), next || h("span"))));

function wizard(opts = {}) {
  const D = { method: null, repo: null, tpl: "Page simple", items: [] };
  let panes = [], at = 0, steps = ["Choisir une méthode"];
  const view = h("div", { class: "cf-wz-view" }), side = h("ol", { class: "cf-wz-steps" });
  // La hauteur du cadre suit la carte affichée ; --vh est la distance de glissement (assez grande pour sortir du cadre).
  const fit = () => { const p = panes[at]; if (!p) return; view.style.setProperty("--vh", Math.max(...panes.map((x) => x.offsetHeight)) + 120 + "px"); view.style.height = p.offsetHeight + 56 + "px"; };
  const ro = new ResizeObserver(() => fit());
  // Étape i : les précédentes montent et sortent par le haut, la suivante monte du bas et prend leur place.
  const show = (i) => {
    at = i;
    panes.forEach((p, k) => { p.className = "cf-wz-pane " + (k < i ? "past" : k === i ? "now" : "next"); p.inert = k !== i; });
    side.style.display = steps.length < 2 ? "none" : "";
    side.replaceChildren(...steps.map((t, k) => h("li", { class: k === at ? "on" : k < at ? "done" : "" }, h("i"), t)));
    fit(); panes[i]._on?.(); icons();
  };
  const add = (...els) => { els.forEach((e) => { panes.push(e); view.append(e); ro.observe(e); }); void view.offsetHeight; };
  const next = () => show(at + 1), prev = () => show(at - 1);
  const backBtn = () => btn("Retour", null, prev, "ghost");
  const nextBtn = (label = "Suivant", fn = next) => btn(label, "arrow-right", fn, "primary");

  const stepMethod = () => pane("Nouveau projet", "Partez d'un modèle, connectez un dépôt ou importez votre code.",
    h("div", { class: "cf-wz-opts" }, METHODS.map(([m, icon, t, d, c, dot]) => h("button", { type: "button", class: "cf-wz-opt", onclick: () => setMethod(m) },
      h("span", { class: "cf-wz-ico " + c }, ic(icon), dot && h("i", { class: "fe-dot ok" })), h("span", { class: "cf-wz-t" }, h("b", {}, t), h("small", {}, d))))));

  const stepRepo = () => {
    const own = h("select", { class: "fe-select", "aria-label": "Compte" }), q = h("input", { class: "fe-input", placeholder: "Rechercher des dépôts…", "aria-label": "Rechercher un dépôt" });
    const list = h("div", { class: "cf-wz-list" }, h("p", { class: "cf-none" }, "Chargement…")), go = nextBtn(); go.disabled = true;
    let all = [];
    const draw = () => {
      const f = q.value.toLowerCase(), rows = all.filter((r) => r.owner.login === own.value && r.name.toLowerCase().includes(f));
      list.replaceChildren(...(rows.length ? rows.map((r) => h("button", { type: "button", class: "cf-wz-item", "aria-pressed": String(D.repo === r.full_name), onclick: (e) => {
        D.repo = r.full_name; go.disabled = false; list.querySelectorAll(".cf-wz-item").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
      } }, h("span", {}, r.name), r.private && h("em", { class: "cf-chip" }, "Privé"))) : [h("p", { class: "cf-none" }, "Aucun dépôt.")]));
    };
    repos().then((a) => {
      all = a; const me = S.user?.login, owners = [...new Set(a.map((r) => r.owner.login))].sort((x, y) => (x === me ? -1 : y === me ? 1 : x.localeCompare(y)));
      own.replaceChildren(...owners.map((o) => h("option", { value: o }, o))); draw();
    }).catch((e) => list.replaceChildren(h("p", { class: "cf-none" }, e.message)));
    own.addEventListener("change", draw); q.addEventListener("input", draw);
    return pane("Sélectionner un dépôt", "Sélectionnez le dépôt GitHub à déployer.", [h("div", { class: "cf-wz-row" }, own, q), list], backBtn(), go);
  };

  const stepTpl = () => {
    const grid = h("div", { class: "cf-wz-tpls" }, Object.keys(TEMPLATES).map((k) => h("button", { type: "button", class: "cf-wz-tpl", "aria-pressed": String(k === D.tpl), onclick: (e) => {
      D.tpl = k; grid.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
    } }, ic("layout-template"), k)));
    return pane("Choisir un modèle", "Une base de site statique à personnaliser ensuite.", grid, backBtn(), nextBtn());
  };

  const stepFiles = () => {
    const sum = h("div", { class: "cf-wz-note" }, "Aucun fichier sélectionné."), go = nextBtn(); go.disabled = true;
    const set = (fs) => {
      D.items = fs.length ? toItems(fs) : [];
      const n = D.items.length, tooMany = n > MAX_FILES, hasIndex = D.items.some((x) => /^index\.html?$/i.test(x.path));
      sum.textContent = !n ? "Aucun fichier sélectionné." : tooMany ? `${n} fichiers sélectionnés : la limite est de ${MAX_FILES}.` : `${n} fichier(s) · ${fmtSize(D.items.reduce((a, x) => a + x.f.size, 0))}${hasIndex ? "" : " · index.html absent à la racine"}`;
      go.disabled = !n || tooMany; drop.classList.toggle("has", n > 0);
    };
    const fin = h("input", { type: "file", multiple: true, hidden: true, onchange: () => set([...fin.files]) });
    const din = h("input", { type: "file", multiple: true, hidden: true, webkitdirectory: "", onchange: () => set([...din.files]) });
    const drop = h("div", { class: "cf-wz-drop", ondragover: (e) => { e.preventDefault(); drop.classList.add("over"); }, ondragleave: () => drop.classList.remove("over"),
      ondrop: (e) => { e.preventDefault(); drop.classList.remove("over"); set([...e.dataTransfer.files]); } },
      ic("upload-cloud"), h("b", {}, "Déposez vos fichiers ici"), h("div", { class: "cf-wz-btns" }, btn("Choisir des fichiers", null, () => fin.click()), btn("Choisir un dossier", null, () => din.click())), sum, fin, din);
    return pane("Importer vos fichiers", "Ils seront envoyés en un seul commit dans un nouveau dépôt.", drop, backBtn(), go);
  };

  const stepFinal = () => {
    const gh_ = D.method === "github";
    const field = (k, label, ph) => { const i = h("input", { class: "fe-input", placeholder: ph, autocomplete: "off" }); return { k, i, row: h("label", { class: "cf-wz-f" }, h("span", { class: "cf-wz-lab" }, label, h("em", {}, "Optionnel")), i) }; };
    const F = gh_ ? [field("BUILD_COMMAND", "Commande de build", "npm run build"), field("OUTPUT_DIR", "Dossier de sortie", "dist"), field("NODE_VERSION", "Version de Node", "22"), field("ROOT_DIR", "Dossier racine", ".")] : [];
    const chip = h("a", { class: "cf-wz-repo", target: "_blank", rel: "noopener" }), name = h("input", { class: "fe-input", placeholder: "nom-du-site", autocomplete: "off", "aria-label": "Nom du projet" });
    const note = h("div", { class: "cf-wz-note" });
    const run = btn("Déployer", "rocket", () => act(async () => {
      let n = "";
      if (!gh_) { n = name.value.trim(); if (!/^[\w.-]+$/.test(n)) throw new Error("Nom invalide (lettres, chiffres, - _ .)."); }
      const undo = opts.busy?.(); // la modale se cache pendant le chargement, et revient en cas d'erreur
      const L = progress(gh_ ? "Déploiement de " + D.repo.split("/")[1] : "Création de " + n);
      try {
        let full = D.repo;
        if (gh_) {
          L.step("Enregistrement des réglages");
          for (const x of F) if (x.i.value.trim()) await upsertVar(D.repo, x.k, x.i.value.trim());
          await setupAuto(D.repo, L);
        } else full = (await createSite(n, L, D)).full_name;
        S.repos = null;
        opts.finish?.();
        // La popup reste affichée : « Accéder au projet » la ferme puis ouvre le projet.
        L.done(() => window.DP.setProject(full, "Déploiements"));
      } catch (e) { L.close(); undo?.(); throw e; }
    }), "primary");
    const p = pane("Configurer et déployer", gh_ ? "Configurez votre projet puis déployez-le sur GitHub Pages." : "Nommez votre projet : le dépôt GitHub et le site sont créés automatiquement.",
      gh_ ? [chip, ...F.map((x) => x.row), note] : [h("label", { class: "cf-wz-f" }, h("span", { class: "cf-wz-lab" }, "Nom du projet"), name), note], backBtn(), run);
    p._on = () => {
      if (gh_) { chip.href = "https://github.com/" + D.repo; chip.replaceChildren(ic("github"), h("span", {}, D.repo), ic("external-link")); note.textContent = "Le workflow .github/workflows/deploy.yml sera ajouté (ou remplacé) dans ce dépôt, sur sa branche par défaut."; }
      else { note.textContent = D.method === "upload" ? `${D.items.length} fichier(s) importé(s) · dépôt public, déploiement automatique et previews par pull request.` : `Modèle : ${D.tpl} · dépôt public, déploiement automatique et previews par pull request.`; setTimeout(() => name.focus({ preventScroll: true }), 650); }
      icons();
    };
    return p;
  };

  const setMethod = (m) => {
    if (D.method === m && panes.length > 1) return next();
    panes.slice(1).forEach((p) => { ro.unobserve(p); p.remove(); }); panes = panes.slice(0, 1);
    Object.assign(D, { method: m, repo: null, items: [], tpl: "Page simple" }); steps = FLOW[m];
    add(...{ github: [stepRepo, stepFinal], hello: [stepFinal], tpl: [stepTpl, stepFinal], upload: [stepFiles, stepFinal] }[m].map((f) => f()));
    next();
  };

  const frame = h("div", { class: "cf-wz-frame" }, h("i", { class: "gt" }), h("i", { class: "gb" }), h("i", { class: "gl" }), h("i", { class: "gr" }),
    ...["tl", "tr", "bl", "br"].map((c) => h("b", { class: "gh " + c })), view);
  view.style.transition = "none";
  add(stepMethod()); show(0);
  requestAnimationFrame(() => requestAnimationFrame(() => (view.style.transition = "")));
  return h("div", { class: "cf-wz" + (opts.modal ? " in-modal" : ""), id: opts.modal ? null : "fe-new" }, h("div", { class: "cf-wz-label" }), frame, h("div", { class: "cf-wz-side" }, side));
}

/* ---------- Assistant dans une modale (ouvert par « Nouveau projet ») ---------- */
let modal = null;
function openWizard() {
  if (modal) return;
  const from = document.activeElement;
  const focusables = () => [...modal.el.querySelectorAll("button,[href],input,select,textarea,[tabindex]:not([tabindex='-1'])")].filter((x) => !x.disabled && !x.closest("[inert]") && x.offsetParent !== null);
  const close = (back = true) => {
    if (!modal) return;
    document.removeEventListener("keydown", onKey, true); modal.el.remove(); modal = null;
    if (back && from?.isConnected) from.focus?.({ preventScroll: true });
  };
  const onKey = (e) => {
    if (modal.el.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "Tab") {
      const f = focusables(); if (!f.length) return;
      const a = f[0], z = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === a || !modal.el.contains(document.activeElement))) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && (document.activeElement === z || !modal.el.contains(document.activeElement))) { e.preventDefault(); a.focus(); }
    }
  };
  const w = wizard({
    modal: true,
    busy: () => { modal.el.hidden = true; return () => { modal.el.hidden = false; focusables()[0]?.focus({ preventScroll: true }); }; },
    finish: () => close(false),
  });
  const x = h("button", { type: "button", class: "dp-modal-x", "aria-label": "Fermer", title: "Fermer (Échap)", onclick: () => close() }, ic("x"));
  const el = h("div", { class: "dp-modal", onmousedown: (e) => { if (e.target === el) close(); } },
    h("div", { class: "dp-modal-card app-view", role: "dialog", "aria-modal": "true", "aria-label": "Nouveau projet" }, x, w));
  modal = { el };
  document.body.append(el); document.addEventListener("keydown", onKey, true); icons();
  setTimeout(() => el.querySelector(".cf-wz-opt")?.focus({ preventScroll: true }), 60);
}
// Appelé par le « + » du rail, la palette de commandes et le bouton de la liste.
window.DP.newProject = () => {
  const inline = document.getElementById("fe-new");
  if (inline) inline.scrollIntoView({ behavior: "smooth", block: "center" }); else openWizard();
};

/* ---------- Vue Projets ---------- */
async function vProjects(root) {
  const all = await repos(), rs = all.filter((r) => match(r.full_name, r.description));
  const pages = all.filter((r) => r.has_pages).length, priv = all.filter((r) => r.private).length;
  root.append(h("div", { class: "cf-strip" }, ic("folder-git-2"), h("span", { class: "cf-chip ok" }, `${all.length} projet${all.length > 1 ? "s" : ""}`),
    h("span", { class: "cf-strip-txt" }, `${pages} avec GitHub Pages actif · ${priv} privé${priv > 1 ? "s" : ""}.`),
    h("span", { class: "cf-strip-end" }, S.user && h("a", { class: "cf-chip", href: "https://github.com/" + S.user.login, target: "_blank", rel: "noopener" }, ic("github"), S.user.login))));
  if (!all.length) root.append(wizard()); // aucun projet : l'assistant reste déplié

  const open = (r) => window.DP.setProject(r.full_name), cells = {};
  const rows = rs.map((r) => {
    const dot = h("span", { class: "fe-dot " + (r.has_pages ? "ok" : "") }), lab = document.createTextNode(r.has_pages ? "En ligne" : "—");
    const msgText = h("span", {}, r.description || "Aucun déploiement"), msg = h("span", { class: "cf-msg plain" }, ic("git-commit-horizontal"), msgText), st = h("span", { class: "cf-st" }, dot, lab);
    cells[r.full_name] = { dot, lab, msg, msgText, st };
    return h("div", { class: "cf-prj", tabindex: "0", role: "link", onclick: () => open(r), onkeydown: (e) => e.key === "Enter" && open(r) },
      h("span", { class: "fe-avatar" }, r.name[0].toUpperCase()),
      h("div", { class: "cf-prj-main" }, h("b", {}, h("span", { class: "cf-prj-name" }, r.name), r.private && h("em", { class: "cf-chip" }, ic("lock"), "Privé")), h("span", { class: "cf-by" }, r.has_pages ? `${r.owner.login}.github.io/${r.name}` : "Non déployé")),
      msg, st, h("time", {}, ago(r.pushed_at)));
  });
  const alerts = h("span", { class: "cf-strip-txt" }, "Vérification…");
  const kv = (k, v) => h("div", { class: "cf-kv" }, h("span", {}, k), h("em", { class: "cf-chip" }, String(v)));
  const li = (r) => h("button", { type: "button", class: "cf-li cf-lib", onclick: () => open(r) }, ic("folder-git-2"), h("span", {}, r.name), h("em", { class: "cf-by" }, ago(r.pushed_at)));
  root.append(h("div", { class: "cf-two" },
    h("div", { class: "cf-card" }, h("div", { class: "cf-card-head" }, h("b", {}, "Projets"), h("span", { class: "cf-chip" }, String(rs.length)), all.length > 0 && h("button", { type: "button", class: "fe-btn primary cf-new", onclick: () => openWizard() }, ic("plus"), "Nouveau projet")), rows.length ? rows : h("p", { class: "cf-none pad" }, "Aucun projet.")),
    h("div", { class: "cf-side" },
      h("div", { class: "cf-card" }, h("div", { class: "cf-card-head" }, h("b", {}, "Synthèse")), h("div", { class: "cf-pad" }, kv("Projets", all.length), kv("GitHub Pages actif", pages), kv("Privés", priv))),
      h("div", { class: "cf-card" }, h("div", { class: "cf-card-head" }, h("b", {}, "Alertes")), h("div", { class: "cf-pad row" }, ic("bell"), alerts)),
      all.length > 0 && h("div", { class: "cf-card" }, h("div", { class: "cf-card-head" }, h("b", {}, "Projets récents")), all.slice(0, 3).map(li)))));
  icons();
  // Dernier déploiement de chacun des 20 premiers projets (une requête chacun).
  let fails = 0;
  await Promise.all(rs.slice(0, 20).map((r) => gh(`/repos/${r.full_name}/actions/runs?per_page=1`).then((d) => {
    const x = d.workflow_runs[0]; if (!x) return;
    const c = cells[r.full_name], k = kind(x); c.dot.className = "fe-dot " + k; c.st.className = "cf-st " + k; c.lab.textContent = state(x);
    c.msgText.textContent = x.display_title || "Sans message"; c.msg.classList.remove("plain"); if (k === "fail") fails++;
  }).catch(() => {})));
  alerts.textContent = fails ? `${fails} projet${fails > 1 ? "s" : ""} avec un dernier déploiement en échec.` : "Aucune alerte.";
}
VIEWS["Projets"] = vProjects;
})();