const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  middot: "·",
};

export function decodeEntities(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const code =
        entity[1].toLowerCase() === "x"
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function readAttributes(tag: string) {
  const attributes: Record<string, string> = {};
  const pattern = /([a-z_:][-a-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(tag))) {
    attributes[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attributes;
}

/** Every schema.org node on the page, with arrays and @graph containers flattened. */
export function extractJsonLd(html: string) {
  const nodes: Record<string, unknown>[] = [];
  const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  const collect = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(collect);
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    nodes.push(node);
    if (Array.isArray(node["@graph"])) node["@graph"].forEach(collect);
  };

  while ((match = pattern.exec(html))) {
    if (!/application\/ld\+json/i.test(match[1])) continue;
    try {
      collect(JSON.parse(match[2].trim()));
    } catch {
      // Malformed structured data is common; the other layers still read the page.
    }
  }

  return nodes;
}

/** `<meta>` values keyed by property or name, plus the document title as `title`. */
export function extractMeta(html: string) {
  const meta: Record<string, string> = {};
  const pattern = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    const attributes = readAttributes(match[0]);
    const key = (attributes.property || attributes.name || "").toLowerCase();
    if (key && attributes.content && !(key in meta)) meta[key] = attributes.content.trim();
  }
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (title) meta.title = decodeEntities(title[1]).replace(/\s+/g, " ").trim();
  return meta;
}

function toSameOriginUrl(href: string, baseUrl: string) {
  try {
    const url = new URL(href, baseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.host.replace(/^www\./, "") !== new URL(baseUrl).host.replace(/^www\./, "")) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

/** Same-site links in document order, absolute and without fragments. */
export function extractLinks(html: string, baseUrl: string) {
  const links = new Set<string>();
  const pattern = /<a\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    const href = readAttributes(match[0]).href;
    const url = href ? toSameOriginUrl(href, baseUrl) : null;
    if (url) links.add(url);
  }
  return Array.from(links);
}

const RELATED_SECTION = />\s*(similar|related|you may also like|more from|other (cars|vehicles)|recently viewed)\b/i;

/** The page's main content, cut before any "similar cars" style section. */
export function mainContentHtml(html: string) {
  const withoutCode = html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ");
  const main = /<main\b[\s\S]*<\/main>/i.exec(withoutCode);
  const content = main ? main[0] : withoutCode.replace(/<(header|footer|nav)\b[\s\S]*?<\/\1>/gi, " ");
  const related = RELATED_SECTION.exec(content);
  return related ? content.slice(0, related.index + 1) : content;
}

/** Visible text of the main content, one trimmed line per text node. */
export function visibleLines(html: string) {
  return decodeEntities(mainContentHtml(html).replace(/<[^>]+>/g, "\n"))
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** Image URLs in the main content, in document order. */
export function mainContentImages(html: string, baseUrl: string) {
  const images = new Set<string>();
  const pattern = /<img\b[^>]*>/gi;
  const content = mainContentHtml(html);
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content))) {
    const attributes = readAttributes(match[0]);
    const source = attributes.src || attributes["data-src"];
    if (!source || source.startsWith("data:")) continue;
    try {
      images.add(new URL(source, baseUrl).toString());
    } catch {
      // Ignore unparseable image sources.
    }
  }
  return Array.from(images);
}
