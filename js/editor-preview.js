(() => {
const { h } = window.DP;
const origin = "https://preview.invalid/";
const policy = [
  "default-src 'none'", "style-src 'unsafe-inline' data:", "img-src data:",
  "font-src data:", "media-src data:", "base-uri 'none'", "form-action 'none'"
].join("; ");
const types = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  svg: "image/svg+xml", avif: "image/avif", ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2",
  ttf: "font/ttf", otf: "font/otf", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", ogg: "audio/ogg"
};
const decode = (content) => new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(content), (c) => c.charCodeAt(0)));

function parse(source) {
  const template = document.createElement("template");
  // L'analyse reste dans un fragment inerte, y compris pour les ressources d'un dépôt privé.
  template.innerHTML = source.replace(/<(\/?)(html|head|body)(?=[\s/>])/gi, "<$1deploy-preview-$2");
  return template;
}

function resolve(raw, from) {
  const url = new URL(raw, origin + from.split("/").map(encodeURIComponent).join("/"));
  return url.origin === new URL(origin).origin ? decodeURIComponent(url.pathname.slice(1)) : null;
}

async function rewrite(source, pattern, replacer) {
  const matches = [...source.matchAll(pattern)];
  const replacements = await Promise.all(matches.map(replacer));
  let i = 0;
  return source.replace(pattern, () => replacements[i++]);
}

async function preview(path, read) {
  const page = parse(decode(await read(path)));
  const doc = page.content;
  const assets = new Map();
  async function asset(raw, from) {
    if (/^data:(image|font|audio|video)\//i.test(raw)) return raw;
    try {
      const file = resolve(raw, from);
      const type = file && types[file.split(".").pop().toLowerCase()];
      if (!type) return "";
      if (!assets.has(file)) assets.set(file, read(file).then((content) => `data:${type};base64,${content}`).catch(() => ""));
      return assets.get(file);
    } catch { return ""; }
  }

  async function css(source, file, visited = new Set([file])) {
    const imported = await rewrite(source, /@import\s+(?:url\(\s*["']?([^"'\s)]+)["']?\s*\)|["']([^"']+)["'])([^;]*);/gi, async (m) => {
      try {
        const child = resolve(m[1] || m[2], file);
        if (!child || visited.has(child) || visited.size >= 12) return "";
        const text = await css(decode(await read(child)), child, new Set([...visited, child]));
        return m[3].trim() ? `@media ${m[3].trim()} { ${text} }` : text;
      } catch { return ""; }
    });
    return rewrite(imported, /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,
      async (m) => `url("${await asset((m[1] ?? m[2] ?? m[3]).trim(), file)}")`);
  }

  doc.querySelectorAll("script, noscript, iframe, frame, object, embed, base, meta[http-equiv], template").forEach((el) => el.remove());
  await Promise.all([...doc.querySelectorAll("link, style, [style], [src], [poster], [href], [srcset]")].map(async (el) => {
    el.removeAttribute("srcset");
    if (el.localName === "link") {
      const style = h("style");
      if (el.media) style.media = el.media;
      if (el.relList.contains("stylesheet")) {
        try {
          const file = resolve(el.getAttribute("href") || "", path);
          if (file) style.textContent = await css(decode(await read(file)), file);
        } catch { /* La feuille n'est pas disponible dans les fichiers du projet. */ }
      }
      el.replaceWith(style);
      return;
    }
    const href = el.getAttribute("href");
    if (href && !href.startsWith("#")) el.removeAttribute("href");
    for (const attr of ["src", "poster"]) {
      if (!el.hasAttribute(attr)) continue;
      const value = await asset(el.getAttribute(attr), path);
      if (value) el.setAttribute(attr, value);
      else el.removeAttribute(attr);
    }
    if (el.localName === "style") el.textContent = await css(el.textContent, path);
    if (el.hasAttribute("style")) el.setAttribute("style", await css(el.getAttribute("style"), path));
  }));

  const markup = page.innerHTML.replace(/<(\/?)(?:deploy-preview-)(html|head|body)(?=[\s/>])/gi, "<$1$2");
  // La CSP précède le contenu du dépôt. Le bac à sable n'accorde ni scripts ni origine commune.
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">${markup}`;
}

function editElement(source, selector, text, inlineStyle) {
  const page = parse(source);
  const el = page.content.querySelector(selector);
  if (!el) throw new Error("Aucun élément ne correspond au sélecteur.");
  if (text !== "") el.textContent = text;
  if (inlineStyle !== "") el.setAttribute("style", inlineStyle);
  const doctype = source.match(/^\s*<!doctype[^>]*>/i)?.[0] || "";
  return doctype + page.innerHTML.replace(/<(\/?)(?:deploy-preview-)(html|head|body)(?=[\s/>])/gi, "<$1$2");
}

Object.assign(window.DP, { editorPreview: preview, editElement, decodeEditorText: decode, editorMediaTypes: types });
})();
