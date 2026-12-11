import { decodeEntities } from "./html";

export function parseRobots(text: string) {
  const disallow: string[] = [];
  const sitemaps: string[] = [];
  let applies = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === "sitemap" && value) sitemaps.push(value);
    else if (key === "user-agent") applies = value === "*";
    else if (key === "disallow" && applies && value) disallow.push(value);
  }

  return { disallow, sitemaps };
}

export function isAllowedByRobots(url: string, disallow: string[]) {
  const path = new URL(url).pathname;
  return !disallow.some((rule) => path.startsWith(rule.replace(/\*.*$/, "")));
}

/** `<loc>` entries of a sitemap, split into page URLs and nested sitemap files. */
export function parseSitemap(xml: string) {
  const isIndex = /<sitemapindex\b/i.test(xml);
  const locations: string[] = [];
  const pattern = /<loc>\s*([^<\s][^<]*?)\s*<\/loc>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml))) locations.push(decodeEntities(match[1]));
  return isIndex ? { urls: [], sitemaps: locations } : { urls: locations, sitemaps: [] };
}

/** "/vehicles/2020-mazda-cx-5-1037" and "/vehicles/2019-axio-998" share the pattern "/vehicles/*". */
export function urlPattern(url: string) {
  const segments = new URL(url).pathname.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  return `/${segments.slice(0, -1).join("/")}/*`;
}

const INVENTORY_WORDS = /(vehicle|car|stock|inventory|listing|used|showroom|for-sale|product|auto)/i;
const NON_INVENTORY_WORDS = /(blog|news|post|article|tag|categor|author|page|service|team|career|faq|polic|about)/i;

export type UrlGroup = { pattern: string; urls: string[]; score: number };

/**
 * Group same-shaped URLs and rank the groups by how likely they are to be
 * car pages. A dealer's stock is usually the largest group of sibling pages.
 */
export function groupCandidateUrls(urls: string[]): UrlGroup[] {
  const groups = new Map<string, Set<string>>();
  for (const url of urls) {
    const pattern = urlPattern(url);
    if (!pattern) continue;
    if (!groups.has(pattern)) groups.set(pattern, new Set());
    groups.get(pattern)?.add(url);
  }

  return Array.from(groups, ([pattern, members]) => ({
    pattern,
    urls: Array.from(members),
    score:
      members.size +
      (INVENTORY_WORDS.test(pattern) ? 1000 : 0) -
      (NON_INVENTORY_WORDS.test(pattern) ? 2000 : 0),
  }))
    .filter((group) => group.urls.length >= 2 && group.score > 0)
    .sort((a, b) => b.score - a.score);
}

/** Links that look like an inventory index or its numbered pages. */
export function findInventoryIndexLinks(links: string[]) {
  return links.filter((link) => {
    const url = new URL(link);
    const segments = url.pathname.split("/").filter(Boolean);
    const isPaged = /(^|[?&])(page|p|paged|pg)=\d+/i.test(url.search) || /\/page\/\d+\/?$/.test(url.pathname);
    return (
      segments.length >= 1 &&
      segments.length <= 2 &&
      INVENTORY_WORDS.test(segments[0]) &&
      !NON_INVENTORY_WORDS.test(segments[0]) &&
      (segments.length === 1 || isPaged)
    );
  });
}
