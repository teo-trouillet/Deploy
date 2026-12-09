/* Page Accueil façon « Howdy » + avatar d'en-tête. Chargé avant shell.js, qui appelle DP.home() pour afficher la page. */
(() => {
const D = window.DP, { h, ic, gh, ago, dur, cur, go, icons } = D;
const authed = () => D.LS("fe_token") || D.S.proxy;
const stat = (r) => r.status !== "completed" ? ["En cours", "run"] : r.conclusion === "success" ? ["Réussi", "ok"] : r.conclusion === "cancelled" ? ["Annulé", ""] : ["Échec", "fail"];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const FILTERS = { all: ["Tous les déploiements", () => true], ok: ["Réussis", (r) => r.conclusion === "success"], fail: ["Échecs", (r) => r.conclusion === "failure"], run: ["En cours", (r) => r.status !== "completed"] };

// Avatar de l'en-tête : suit le profil GitHub (renseigné de façon asynchrone par app.js).
const me = document.getElementById("gh-me");
const syncMe = () => {
  const u = D.S.user; if (!me) return;
  me.replaceChildren(u?.avatar_url ? h("img", { src: u.avatar_url, alt: "" }) : h("span", {}, u ? u.login.slice(0, 2).toUpperCase() : "?"));
  me.title = u ? u.login : "Compte GitHub";
  const r = document.querySelector(".gh-home"); if (r) { r.querySelector(".gh-hero h2").textContent = hello(); load(r); }
};
const hello = () => "Bonjour" + (D.S.user ? " " + D.S.user.login : "");
me?.addEventListener("click", () => go("Git"));
new MutationObserver(syncMe).observe(document.querySelector(".user-name"), { childList: true, characterData: true, subtree: true });

const empty = (txt, ...x) => h("div", { class: "gh-empty" }, h("span", {}, txt), ...x);

function card(r, repo) {
  const [lab, k] = stat(r), u = r.actor, done = r.status === "completed";
  return h("article", { class: "gh-card" },
    h("header", { class: "gh-ch" }, u?.avatar_url ? h("img", { class: "gh-av", src: u.avatar_url, alt: "" }) : h("span", { class: "gh-av" }),
      h("span", { class: "gh-who" }, h("b", {}, u?.login || "—"), " a déployé ", h("b", {}, repo)), h("time", {}, ago(r.created_at)),
      h("a", { class: "gh-more", href: r.html_url, target: "_blank", rel: "noopener", "aria-label": "Ouvrir l'exécution sur GitHub" }, ic("ellipsis"))),
    h("h3", { class: "gh-ct" }, r.display_title || "Sans message"),
    h("div", { class: "gh-panel" },
      h("b", {}, "Résumé"), h("p", {}, `Déploiement ${lab.toLowerCase()} sur la branche ${r.head_branch}${done ? " en " + dur(r.run_started_at, r.updated_at) : ""}.`),
      h("b", {}, "Détails"), h("ul", {}, h("li", {}, "Commit " + r.head_sha.slice(0, 7)), h("li", {}, "Déclencheur : " + r.event), h("li", {}, "Workflow : " + (r.name || "—")))),
    h("footer", { class: "gh-cf" }, h("span", { class: "gh-st" }, h("i", { class: "fe-dot " + k }), lab), h("span", { class: "gh-sp" }),
      h("button", { type: "button", class: "gh-go edge", "aria-label": "Tous les déploiements", title: "Tous les déploiements", onclick: () => go("Déploiements") }, ic("rocket")),
      h("a", { class: "gh-go edge", href: r.html_url, target: "_blank", rel: "noopener", "aria-label": "Ouvrir sur GitHub", title: "Ouvrir sur GitHub" }, ic("external-link"))));
}

async function load(root) {
  if (root.dataset.ready === "1" || !authed()) return;
  root.dataset.ready = "1";
  const feed = root.querySelector(".gh-feed"), quick = root.querySelector(".gh-qlist"), badge = root.querySelector(".gh-inbox b"), sel = root.querySelector(".gh-sel");
  feed.replaceChildren(h("div", { class: "gh-skel" }));
  D.repos().then((rs) => { quick.replaceChildren(...rs.slice(0, 7).map((r) => h("button", { type: "button", class: "gh-q", title: r.full_name, onclick: () => D.setProject(r.full_name) }, h("img", { src: r.owner.avatar_url, alt: "" }), h("span", {}, r.full_name)))); }).catch(() => {});
  const repo = cur();
  if (!repo) return feed.replaceChildren(empty("Sélectionnez un projet pour voir ses déploiements.", D.btn("Sélectionner un projet", "folder-git-2", () => document.getElementById("project-switcher").click(), "primary"))), icons();
  try {
    const runs = (await gh(`/repos/${repo}/actions/runs?per_page=30`)).workflow_runs;
    badge.textContent = String(runs.filter(FILTERS.fail[1]).length);
    const draw = () => { const l = runs.filter(FILTERS[sel.value][1]).slice(0, 4); feed.replaceChildren(...(l.length ? l.map((r) => card(r, repo)) : [empty("Aucun déploiement pour ce filtre.")])); icons(); };
    sel.onchange = draw; root.querySelector(".gh-inbox").onclick = () => { sel.value = "fail"; draw(); };
    draw();
  } catch (e) { feed.replaceChildren(empty("Erreur : " + e.message)); }
}

function home() {
  const now = new Date(), d = cap(now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })) + " · " + now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const sel = h("select", { class: "gh-sel", "aria-label": "Filtrer les déploiements" }, ...Object.entries(FILTERS).map(([v, [t]]) => h("option", { value: v }, t)));
  const root = h("section", { class: "gh-home", "data-ready": "0" },
    h("div", { class: "gh-main" },
      h("div", { class: "gh-hero" }, h("h2", {}, hello()), h("p", {}, d)),
      h("div", { class: "gh-bar" }, h("div", { class: "gh-selw" }, sel, ic("list-filter")),
        h("div", { class: "gh-note" }, ic("sparkles"), h("span", {}, "Basé sur votre projet actuel")), h("span", { class: "gh-sp" }),
        h("button", { type: "button", class: "gh-inbox", title: "Voir les échecs" }, ic("inbox"), "Échecs", h("b", {}, "0"))),
      h("div", { class: "gh-feed" }, authed() ? null : empty("Connectez votre compte GitHub pour commencer.", D.btn("Ouvrir Paramètres › Git", "key-round", () => go("Git"), "primary")))),
    h("aside", { class: "gh-quick", "aria-label": "Accès rapide" },
      h("div", { class: "gh-qh" }, h("span", {}, "Accès rapide"), h("button", { type: "button", "aria-label": "Nouveau projet", title: "Nouveau projet", onclick: () => window.Deploy.action("new") }, ic("plus"))),
      h("div", { class: "gh-qlist" }, h("span", { class: "gh-q empty" }, "Aucun projet pour l'instant"))));
  setTimeout(() => { icons(); load(root); }, 0);
  return root;
}
D.home = home; syncMe();
})();
