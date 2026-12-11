(() => {
const D = window.DP;
const { h, ic, btn, LS, SET, S, go, VIEWS } = D;
const repoUrl = "https://github.com/teo-trouillet/Deploy";
const commitsUrl = "https://api.github.com/repos/teo-trouillet/Deploy/commits";
const pageSize = 10;
const formatToday = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const formatTime = new Intl.DateTimeFormat("fr-FR", { timeStyle: "short" });
const formatDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" });

const recentKey = () => S.user && "fe_recent_projects_" + (S.user.id || S.user.login.toLowerCase());

function recentProjects() {
  const key = recentKey();
  if (!key) return [];
  try {
    const names = JSON.parse(LS(key));
    return Array.isArray(names) ? names.filter((name) => typeof name === "string" && /^[\w.-]+\/[\w.-]+$/.test(name)) : [];
  } catch {
    return [];
  }
}

D.rememberProject = (name) => {
  const key = recentKey();
  if (!key) return;
  const names = recentProjects().filter((recent) => recent.toLowerCase() !== name.toLowerCase());
  SET(key, JSON.stringify([name, ...names].slice(0, 5)));
};

function quickAccess() {
  const names = recentProjects();
  return h("aside", { class: "home-quick", "aria-labelledby": "home-quick-title" },
    h("div", { class: "home-quick-heading" },
      h("h2", { id: "home-quick-title" }, "Accès rapide"),
      S.user && h("button", { type: "button", class: "home-quick-new", title: "Nouveau projet", "aria-label": "Nouveau projet",
        onclick: () => Deploy.action("new") }, "+")),
    names.length ? h("ul", { "aria-label": "Projets ouverts récemment" }, names.map((name) => h("li", {},
      h("button", { type: "button", class: "home-project", onclick: () => D.setProject(name) },
        ic("folder-git-2"), h("span", {}, name)))))
      : h("p", { class: "fe-meta" }, S.user ? "Aucun projet ouvert récemment." : "Connectez-vous pour retrouver vos projets."),
    btn(S.user ? "Tous les projets" : "Connecter GitHub", S.user ? null : "github", () => go(S.user ? "Projets" : "Git"), "home-quick-link"));
}

function changeEntry(change) {
  const date = change.commit.committer.date;
  const author = change.author?.login || change.commit.author?.name;
  const [title, ...lines] = change.commit.message.split("\n");
  const description = lines.join("\n").trim();
  return h("li", { class: "home-change" },
    h("div", { class: "home-change-meta" },
      h("span", { class: "home-change-author" }, author || "Deploy"),
      h("time", { datetime: date }, formatDate.format(new Date(date)))),
    h("h3", {}, h("a", { href: repoUrl + "/commit/" + encodeURIComponent(change.sha), target: "_blank", rel: "noopener" }, title)),
    description && h("p", {}, description),
    h("footer", {}, "Commit ", h("code", {}, change.sha.slice(0, 7))));
}

VIEWS.Accueil = (root) => {
  const now = new Date();

  const list = h("ol", { class: "home-changes" });
  const status = h("p", { class: "fe-meta", role: "status" });
  const more = btn("Charger la suite", null, loadPage);
  const pagination = h("div", { class: "home-pagination" }, status, more);
  root.append(h("div", { class: "home-layout" },
    h("header", { class: "home-hero" },
      h("h1", {}, S.user ? "Bonjour " + S.user.login : "Bonjour"),
      h("time", { datetime: now.toISOString() }, formatToday.format(now) + " · " + formatTime.format(now))),
    quickAccess(),
    h("section", { class: "home-feed", "aria-labelledby": "home-changelog-title" },
      h("h2", { id: "home-changelog-title" }, ic("scroll-text"), "Changelog"),
      list, pagination)));

  const request = new AbortController();
  const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) loadPage();
  }, { root: root.closest(".content-body"), rootMargin: "0px 0px 120px" }) : null;

  S.cleanup = () => {
    observer?.disconnect();
    request.abort();
  };
  let page = 1;
  let loading = false;
  let finished = false;
  const shown = new Set();

  async function loadPage() {
    if (loading || finished || request.signal.aborted) return;
    loading = true;
    observer?.unobserve(pagination);
    more.hidden = true;
    status.textContent = "Chargement des modifications…";
    let observeNext = false;
    try {
      const response = await fetch(commitsUrl + "?per_page=" + pageSize + "&page=" + page, { signal: request.signal });
      if (!response.ok) throw new Error("Impossible de charger le changelog.");
      const changes = await response.json();
      if (request.signal.aborted) return;
      for (const change of changes) {
        if (shown.has(change.sha)) continue;
        list.append(changeEntry(change));
        shown.add(change.sha);
      }
      page++;
      finished = !/rel="next"/.test(response.headers.get("link") || "") && changes.length < pageSize;
      more.hidden = finished;
      more.textContent = "Charger la suite";
      status.textContent = finished && !list.children.length ? "Aucune modification publiée." : "";
      observeNext = !finished;
    } catch {
      if (request.signal.aborted) return;
      status.textContent = "Impossible de charger le changelog.";
      more.textContent = "Réessayer";
      more.hidden = false;
    } finally {
      loading = false;
      if (observeNext) observer?.observe(pagination);
    }
  }

  return loadPage();
};
})();
