/* Variables d'environnement : deux onglets, « Config » (variables visibles) et « Secret » (valeurs jamais affichées).
   Chargé après overview.js : remplace la vue définie dans app.js. */
(() => {
const D = window.DP, { h, ic, btn, gh, act, toast, ago, cur, icons, match, upsertVar, VIEWS } = D;

// Réglages lus par le workflow Deploy : proposés même tant qu'ils ne sont pas définis.
const KNOWN = {
  BUILD_COMMAND: ["Commande de build", "npm run build"],
  OUTPUT_DIR: ["Dossier de sortie", "dist"],
  NODE_VERSION: ["Version de Node (22 par défaut)", "22"],
  INSTALL_COMMAND: ["Commande d'installation", "pnpm install"],
  ROOT_DIR: ["Dossier racine (monorepo)", "."],
  SPA_FALLBACK: ["Application monopage (SPA) : copie index.html vers 404.html", "true"],
  SCHEDULED_REBUILD: ["Reconstruction planifiée chaque jour à 4 h UTC", "true"],
};
const PUBLIC = /^(VITE_|PUBLIC_|NEXT_PUBLIC_|REACT_APP_|GATSBY_|NUXT_PUBLIC_|ASTRO_PUBLIC_)/;
const byName = (a, b) => a.name.localeCompare(b.name);

// Chiffrement des secrets (libsodium). Le build navigateur autonome n'existe pas sur npm : il vient du dépôt GitHub de libsodium.js,
// servi par jsDelivr (trois miroirs essayés dans l'ordre).
const SODIUM_SRC = ["https://cdn.jsdelivr.net", "https://fastly.jsdelivr.net", "https://gcore.jsdelivr.net"].map((o) => o + "/gh/jedisct1/libsodium.js@0.7.13/dist/browsers/sodium.js");
const loadScript = (src) => new Promise((ok, ko) => { const s = h("script", { src, onload: ok, onerror: () => { s.remove(); ko(new Error("échec")); } }); document.head.appendChild(s); });
let sodiumP;
const loadSodium = () => (sodiumP ||= (async () => {
  if (window.sodium?.crypto_box_seal) return window.sodium;
  const ready = new Promise((ok) => { window.sodium = { onload: ok }; });
  for (const src of SODIUM_SRC) {
    try {
      await loadScript(src);
      const s = await Promise.race([ready, new Promise((_, ko) => setTimeout(() => ko(new Error("délai dépassé")), 15000))]);
      await (s.ready || window.sodium?.ready);
      return s;
    } catch { /* miroir suivant */ }
  }
  throw new Error("Impossible de charger libsodium (réseau ou bloqueur de contenu).");
})().catch((e) => { sodiumP = null; throw e; }));
async function sealSecret(repo, name, value) {
  // Avec le backend OAuth, le serveur chiffre lui-même : aucun script externe nécessaire.
  if (D.S.proxy) {
    try {
      const r = await fetch("/api/secrets", { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "deploy" }, body: JSON.stringify({ repo, name, value }) });
      if (r.ok) return;
    } catch { /* repli sur le chiffrement dans le navigateur */ }
  }
  const sodium = await loadSodium(), V = sodium.base64_variants.ORIGINAL;
  const k = await gh(`/repos/${repo}/actions/secrets/public-key`);
  const enc = sodium.to_base64(sodium.crypto_box_seal(sodium.from_string(value), sodium.from_base64(k.key, V)), V);
  await gh(`/repos/${repo}/actions/secrets/${name}`, { method: "PUT", body: { encrypted_value: enc, key_id: k.key_id } });
}

// Bouton « Supprimer » en deux temps : un premier clic arme le bouton, le second confirme.
function delBtn(run) {
  const label = h("span", {}, "Supprimer");
  const b = h("button", { type: "button", class: "fe-btn ghost ev-del" }, ic("trash-2"), label);
  let t;
  const reset = () => { clearTimeout(t); b.classList.remove("arm"); label.textContent = "Supprimer"; };
  b.addEventListener("click", () => {
    if (!b.classList.contains("arm")) { b.classList.add("arm"); label.textContent = "Confirmer"; t = setTimeout(reset, 3500); return; }
    reset(); run();
  });
  b.addEventListener("blur", reset);
  return b;
}

const nameCell = (name, sub, chips = []) => h("div", { class: "ev-name" },
  h("b", {}, h("span", { class: "ev-key", title: name }, name), ...chips), sub ? h("span", { class: "ev-hint" }, sub) : null);
const chipsFor = (n) => [KNOWN[n] && h("span", { class: "cf-chip" }, "Build"), PUBLIC.test(n) && h("span", { class: "cf-chip" }, "Publique")].filter(Boolean);

async function vEnv(root) {
  const repo = cur(); if (!repo) return root.append(h("div", { class: "fe-empty" }, "Sélectionnez un projet."));
  const [vd, sd] = await Promise.all([
    gh(`/repos/${repo}/actions/variables?per_page=100`),
    gh(`/repos/${repo}/actions/secrets?per_page=100`).catch(() => null)]);
  let vars = vd.variables || [], secrets = sd ? sd.secrets || [] : null;
  let tab = "config", editing = null, adding = false;

  const mkTab = (id, icon, label) => {
    const count = h("em", { class: "ev-count" });
    const b = h("button", { type: "button", class: "ev-tab", role: "tab", onclick: () => { if (tab === id) return; tab = id; editing = null; adding = false; draw(); } }, ic(icon), h("span", {}, label), count);
    return { id, b, count };
  };
  const tabs = [mkTab("config", "braces", "Config"), mkTab("secret", "lock", "Secret")];
  const panel = h("div", { class: "ev-panel", role: "tabpanel" });
  const wrap = h("div", { class: "ev" }, h("div", { class: "ev-tabs", role: "tablist", "aria-label": "Type de variable" }, ...tabs.map((t) => t.b)), panel);
  root.append(wrap);

  const edit = (key) => { editing = key; adding = false; draw(); };
  const stop = () => { editing = null; adding = false; draw(); };

  // ---------- Écritures (la liste est mise à jour localement, sans recharger la page) ----------
  const saveVar = (name, value) => act(async () => {
    if (!value) throw new Error("La valeur ne peut pas être vide.");
    await upsertVar(repo, name, value);
    const i = vars.findIndex((x) => x.name === name);
    if (i >= 0) vars[i] = { ...vars[i], value }; else vars.push({ name, value });
    vars.sort(byName); stop();
  }, "Variable enregistrée");
  const delVar = (name) => act(async () => {
    await gh(`/repos/${repo}/actions/variables/${name}`, { method: "DELETE" });
    vars = vars.filter((x) => x.name !== name); draw();
  }, "Variable supprimée");
  const saveSecret = (name, value) => act(async () => {
    if (!value) throw new Error("La valeur ne peut pas être vide.");
    await sealSecret(repo, name, value);
    if (secrets) {
      const now = new Date().toISOString(), i = secrets.findIndex((x) => x.name === name);
      if (i >= 0) secrets[i] = { ...secrets[i], updated_at: now }; else secrets.push({ name, created_at: now, updated_at: now });
      secrets.sort(byName);
    }
    stop();
  }, "Secret enregistré");
  const delSecret = (name) => act(async () => {
    await gh(`/repos/${repo}/actions/secrets/${name}`, { method: "DELETE" });
    secrets = secrets.filter((x) => x.name !== name); draw();
  }, "Secret supprimé");

  // ---------- Composants ----------
  function editRow({ name, sub, chips, value, secret, placeholder, onSave }) {
    const i = h("input", { class: "fe-input ev-mono", type: secret ? "password" : "text", value: secret ? "" : value, placeholder, autocomplete: secret ? "new-password" : "off", spellcheck: "false", "aria-label": "Valeur de " + name, "data-focus": "" });
    const save = () => { if (secret || i.value !== value) onSave(i.value); else stop(); };
    i.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); else if (e.key === "Escape") stop(); });
    return h("div", { class: "ev-row edit" }, nameCell(name, sub, chips), i,
      h("div", { class: "ev-acts" }, btn("Annuler", null, stop, "ghost"), btn("Enregistrer", "check", save, "primary")));
  }

  function addForm(secret) {
    const n = h("input", { class: "fe-input ev-mono", placeholder: secret ? "NOM_DU_SECRET" : "NOM_DE_LA_VARIABLE", autocomplete: "off", spellcheck: "false", "data-focus": "" });
    const v = h("input", { class: "fe-input ev-mono", type: secret ? "password" : "text", placeholder: "valeur", autocomplete: secret ? "new-password" : "off", spellcheck: "false" });
    if (secret) n.addEventListener("input", () => { n.value = n.value.toUpperCase().replace(/\s+/g, "_"); });
    const submit = () => {
      const name = n.value.trim();
      const bad = secret ? !/^[A-Z_][A-Z0-9_]*$/.test(name) || /^GITHUB_/.test(name) : !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || /^GITHUB_/i.test(name);
      if (bad) return toast(secret ? "Nom en majuscules, chiffres et tirets bas (_), sans préfixe GITHUB_." : "Nom invalide : lettres, chiffres et tirets bas (_) uniquement, sans préfixe GITHUB_.", true);
      (secret ? saveSecret : saveVar)(name, v.value);
    };
    const keys = (e) => { if (e.key === "Enter") submit(); else if (e.key === "Escape") stop(); };
    n.addEventListener("keydown", keys); v.addEventListener("keydown", keys);
    return h("div", { class: "ev-form" },
      h("label", {}, "Nom", n), h("label", {}, "Valeur", v),
      h("div", { class: "ev-acts" }, btn("Annuler", null, stop, "ghost"), btn("Enregistrer", "check", submit, "primary")));
  }

  // La grande dalle noire en bas de la liste ; un clic la remplace par le formulaire.
  const addBlock = (secret) => adding ? addForm(secret)
    : h("button", { type: "button", class: "ev-add", onclick: () => { adding = true; editing = null; draw(); } }, secret ? "Ajouter un secret" : "Ajouter une variable");

  // ---------- Onglet Config ----------
  function configPanel() {
    const set = vars.filter((v) => match(v.name)), unset = Object.keys(KNOWN).filter((k) => !vars.some((v) => v.name === k) && match(k));
    const rows = set.map((v) => editing === "v:" + v.name
      ? editRow({ name: v.name, sub: KNOWN[v.name]?.[0], chips: chipsFor(v.name), value: v.value, placeholder: KNOWN[v.name]?.[1] || "valeur", onSave: (val) => saveVar(v.name, val) })
      : h("div", { class: "ev-row" }, nameCell(v.name, KNOWN[v.name]?.[0], chipsFor(v.name)), h("span", { class: "ev-val", title: v.value }, v.value),
        h("div", { class: "ev-acts" }, btn("Modifier", "pencil", () => edit("v:" + v.name), "ghost"), delBtn(() => delVar(v.name)))));
    if (unset.length) rows.push(h("div", { class: "ev-sep" }, "Réglages de build disponibles (non définis)"),
      ...unset.map((k) => editing === "v:" + k
        ? editRow({ name: k, sub: KNOWN[k][0], chips: chipsFor(k), value: "", placeholder: KNOWN[k][1], onSave: (val) => saveVar(k, val) })
        : h("div", { class: "ev-row unset" }, nameCell(k, KNOWN[k][0], chipsFor(k)), h("span", { class: "ev-val" }, "—"),
          h("div", { class: "ev-acts" }, btn("Définir", "plus", () => edit("v:" + k), "ghost")))));
    if (!rows.length) rows.push(h("div", { class: "ev-empty" }, D.S.q ? "Aucun résultat." : "Aucune variable définie."));
    return [
      h("p", { class: "ev-note" }, "Visibles par toute personne ayant accès au dépôt. Les variables préfixées VITE_, PUBLIC_, NEXT_PUBLIC_, REACT_APP_, GATSBY_, NUXT_PUBLIC_ ou ASTRO_PUBLIC_ sont injectées dans le build et se retrouvent dans le site publié : n'y stockez jamais d'information confidentielle."),
      h("div", { class: "ev-card" }, ...rows, addBlock(false))];
  }

  // ---------- Onglet Secret : valeurs masquées, on ne peut que les remplacer ou les supprimer ----------
  function secretPanel() {
    const list = (secrets || []).filter((s) => match(s.name));
    const rows = secrets === null
      ? [h("div", { class: "ev-empty" }, "Impossible de lire les secrets : vérifiez que votre jeton dispose du droit « repo ».")]
      : list.map((s) => editing === "s:" + s.name
        ? editRow({ name: s.name, sub: "La valeur actuelle n'est jamais affichée", value: "", secret: true, placeholder: "Nouvelle valeur", onSave: (val) => saveSecret(s.name, val) })
        : h("div", { class: "ev-row" }, nameCell(s.name, "Mis à jour " + ago(s.updated_at || s.created_at)),
          h("span", { class: "ev-val mask", "aria-label": "Valeur masquée" }, "••••••••••••"),
          h("div", { class: "ev-acts" }, btn("Modifier", "pencil", () => edit("s:" + s.name), "ghost"), delBtn(() => delSecret(s.name)))));
    if (secrets && !rows.length) rows.push(h("div", { class: "ev-empty" }, D.S.q ? "Aucun résultat." : "Aucun secret défini."));
    return [
      h("p", { class: "ev-note" }, "Chiffrés dans votre navigateur avant envoi à GitHub. Une fois créé, un secret ne peut plus être consulté : vous pouvez uniquement le remplacer ou le supprimer. Utilisables dans vos workflows via ${{ secrets.NOM }} ; le workflow Deploy ne les injecte pas dans le build."),
      h("div", { class: "ev-card" }, ...rows, addBlock(true))];
  }

  function draw() {
    tabs.forEach((t) => { const on = t.id === tab; t.b.classList.toggle("on", on); t.b.setAttribute("aria-selected", String(on)); });
    tabs[0].count.textContent = String(vars.length);
    tabs[1].count.textContent = secrets ? String(secrets.length) : "–";
    panel.replaceChildren(...(tab === "config" ? configPanel() : secretPanel()));
    icons();
    panel.querySelector("[data-focus]")?.focus();
  }
  draw();
}

VIEWS["Variables d'environnement"] = vEnv;
})();
