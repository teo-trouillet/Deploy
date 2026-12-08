/* Deploy × GitHub : construit l'en-tête (logo, fil d'Ariane du projet) et la barre d'onglets horizontale.
   La barre latérale d'origine reste dans le DOM (masquée en CSS) : chaque onglet relaie le clic vers son lien,
   donc le routage, les groupes et les pages existantes ne changent pas. À charger APRÈS shell.js. */
(() => {
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k.startsWith("on") ? n.addEventListener(k.slice(2), v) : n.setAttribute(k, v);
  n.append(...kids.filter(Boolean)); return n;
};
const icon = (name) => el("i", { "data-lucide": name });
const slug = (l) => l.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const navItems = () => [...document.querySelectorAll(".nav-item")];
const labelOf = (a) => a.querySelector("span")?.textContent.trim();
const iconOf = (a) => { const i = a.querySelector("[data-lucide],svg"); return i?.dataset.lucide || [...(i?.classList || [])].find((c) => c.startsWith("lucide-"))?.slice(7) || "circle"; };
const go = (label) => navItems().find((a) => labelOf(a) === label)?.click();

// Onglets principaux [page, libellé affiché, icône] ; le reste va dans le menu « … ».
const MAIN = [["Aperçu", "Aperçu", "code"], ["Fichiers", "Fichiers", "folder-open"], ["Déploiements", "Déploiements", "rocket"], ["Journaux", "Journaux", "terminal"],
  ["Statistiques", "Statistiques", "bar-chart-3"], ["Publications", "Publications", "package"], ["Support", "Support", "life-buoy"], ["Général", "Paramètres", "settings"]];

// ---------- Menu déroulant ----------
let menu;
const closeMenu = () => { menu?.remove(); menu = null; };
function openMenu(anchor, entries) {
  const again = menu && menu.dataset.for === anchor.dataset.id; closeMenu(); if (again) return;
  const active = $(".nav-item.active");
  menu = el("div", { class: "gh-menu", role: "menu", "data-for": anchor.dataset.id },
    ...entries.map((a) => el("button", { type: "button", role: "menuitem", class: a === active ? "on" : "", onclick: () => { closeMenu(); a.click(); } }, icon(iconOf(a)), el("span", {}, labelOf(a)))));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  Object.assign(menu.style, { top: r.bottom + 6 + "px", left: Math.max(8, Math.min(r.left, innerWidth - 264)) + "px" });
  window.lucide?.createIcons();
}
document.addEventListener("click", (e) => { if (menu && !e.target.closest(".gh-menu,[data-id]")) closeMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

// ---------- En-tête : menu, logo, projet ----------
const header = $(".content-header"), switcher = $("#project-switcher"), projName = $("#project-name");
const ham = el("button", { type: "button", class: "gh-ico", "data-id": "all", "aria-label": "Toutes les pages", title: "Toutes les pages", onclick: (e) => openMenu(e.currentTarget, navItems()) }, icon("menu"));
const logo = el("span", { class: "gh-logo", "aria-hidden": "true" });
logo.innerHTML = '<svg viewBox="0 0 32 32"><path d="M16 6l8 14H8z"/></svg>';
const crumbOwner = el("span"), crumbRepo = el("b");
const crumb = el("button", { type: "button", class: "gh-crumb", title: "Changer de projet", onclick: () => switcher?.click() }, crumbOwner, crumbRepo, icon("chevrons-up-down"));
const syncCrumb = () => {
  const t = projName?.textContent.trim() || "Sélectionner un projet", i = t.indexOf("/");
  crumbOwner.textContent = i > 0 ? t.slice(0, i) + " /" : ""; crumbRepo.textContent = i > 0 ? t.slice(i + 1) : t;
};
syncCrumb();
if (projName) new MutationObserver(syncCrumb).observe(projName, { childList: true, characterData: true, subtree: true });
header.prepend(el("div", { class: "gh-brand" }, ham, logo, crumb));

// ---------- Barre d'onglets ----------
const mainSet = new Set(MAIN.map((m) => m[0]));
const tabs = el("nav", { class: "gh-tabs", "aria-label": "Pages du projet" });
const tabEls = MAIN.map(([page, text, ic]) => { const b = el("button", { type: "button", class: "gh-tab", "data-page": page, onclick: () => go(page) }, el("span", {}, icon(ic), text)); tabs.append(b); return b; });
const more = el("button", { type: "button", class: "gh-tab", "data-id": "more", "aria-label": "Autres pages", onclick: (e) => openMenu(e.currentTarget, navItems().filter((a) => !mainSet.has(labelOf(a)))) }, el("span", {}, icon("ellipsis")));
tabs.append(more); header.after(tabs);
window.lucide?.createIcons();

// ---------- Synchronisation avec la page active ----------
function sync() {
  const active = $(".nav-item.active"), page = active ? labelOf(active) : "";
  tabEls.forEach((t) => t.classList.toggle("on", t.dataset.page === page));
  more.classList.toggle("on", !!page && !mainSet.has(page));
  document.body.dataset.page = page ? slug(page) : "";
  $(".gh-tab.on")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}
new MutationObserver(sync).observe($(".nav"), { attributes: true, attributeFilter: ["class"], subtree: true });
sync();
})();
