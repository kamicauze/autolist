import { fillMissingWithAi, type AiGenerate } from "./ai-fill";
import {
  findInventoryIndexLinks,
  groupCandidateUrls,
  isAllowedByRobots,
  parseRobots,
  parseSitemap,
} from "./discover";
import { classifyVehicle, extractVehicle, type ExtractedVehicle, type ReviewOutcome } from "./extract";
import { extractLinks, visibleLines } from "./html";

export type FetchedPage = { status: number; url: string; body: string };
export type PageFetcher = (url: string) => Promise<FetchedPage>;

/** One request at a time with a pause between them, so we behave like a polite visitor. */
export function createPoliteFetcher({
  delayMs = 1000,
  timeoutMs = 25000,
  userAgent = "Mozilla/5.0 (compatible; DealerInventoryPreview/0.1)",
  isAllowedUrl,
}: {
  delayMs?: number;
  timeoutMs?: number;
  userAgent?: string;
  /** Checked for the first URL and every redirect hop. Use it to keep requests on public hosts. */
  isAllowedUrl?: (url: string) => Promise<boolean>;
} = {}): PageFetcher {
  let lastRequestAt = 0;
  return async (url) => {
    const wait = lastRequestAt + delayMs - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastRequestAt = Date.now();
    try {
      let current = url;
      for (let hop = 0; hop < 5; hop += 1) {
        if (isAllowedUrl && !(await isAllowedUrl(current))) return { status: 0, url: current, body: "" };
        const response = await fetch(current, {
          headers: { "user-agent": userAgent, accept: "text/html,application/xhtml+xml,application/xml" },
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        });
        const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
        if (!location) return { status: response.status, url: current, body: await response.text() };
        current = new URL(location, current).toString();
      }
      return { status: 0, url: current, body: "" };
    } catch {
      return { status: 0, url, body: "" };
    }
  };
}

export type SiteReadItem = {
  url: string;
  sourceKey: string;
  outcome: ReviewOutcome;
  reasons: string[];
  vehicle: ExtractedVehicle | null;
  ai?: { accepted: string[]; rejected: string[] };
};

export type SiteReadResult = {
  origin: string;
  discovery: { method: "sitemap" | "crawl" | "none"; patterns: string[]; candidates: number };
  complete: boolean;
  pagesFetched: number;
  items: SiteReadItem[];
  counts: Record<ReviewOutcome, number>;
};

export type ReadSiteOptions = {
  siteUrl: string;
  fetcher: PageFetcher;
  maxPages?: number;
  useSitemap?: boolean;
  ai?: { generate: AiGenerate; maxPages: number };
  onProgress?: (message: string) => void;
};

const MAX_INDEX_PAGES = 25;

async function discoverFromSitemaps(origin: string, robotsSitemaps: string[], fetcher: PageFetcher) {
  const queue = robotsSitemaps.length ? [...robotsSitemaps] : [`${origin}/sitemap.xml`];
  const seen = new Set<string>();
  const urls: string[] = [];

  while (queue.length && seen.size < 12) {
    const sitemapUrl = queue.shift() as string;
    if (seen.has(sitemapUrl)) continue;
    seen.add(sitemapUrl);
    const page = await fetcher(sitemapUrl);
    if (page.status !== 200) continue;
    const parsed = parseSitemap(page.body);
    urls.push(...parsed.urls);
    queue.push(...parsed.sitemaps);
  }

  return urls;
}

async function discoverByCrawling(origin: string, fetcher: PageFetcher, onProgress?: (message: string) => void) {
  const home = await fetcher(origin);
  if (home.status !== 200) return [];
  const found = new Set(extractLinks(home.body, home.url));
  const queue = findInventoryIndexLinks(Array.from(found));
  const visited = new Set<string>();

  while (queue.length && visited.size < MAX_INDEX_PAGES) {
    const indexUrl = queue.shift() as string;
    if (visited.has(indexUrl)) continue;
    visited.add(indexUrl);
    const page = await fetcher(indexUrl);
    if (page.status !== 200) continue;
    const links = extractLinks(page.body, page.url);
    links.forEach((link) => found.add(link));
    // Only follow further numbered pages of the same index, not the whole site.
    const indexPath = new URL(indexUrl).pathname;
    for (const link of findInventoryIndexLinks(links)) {
      if (new URL(link).pathname === indexPath && !visited.has(link)) queue.push(link);
    }
    onProgress?.(`index ${indexUrl}: ${links.length} links`);
  }

  return Array.from(found);
}

function readPage(page: FetchedPage, requestedUrl: string): SiteReadItem {
  const base = { url: requestedUrl, sourceKey: new URL(requestedUrl).pathname };
  if (page.status !== 200) {
    const reason = page.status === 404 || page.status === 410 ? "Page no longer exists." : `Could not read the page (status ${page.status}).`;
    return { ...base, outcome: "set_aside", reasons: [reason], vehicle: null };
  }

  const vehicle = extractVehicle(page.body, page.url);
  const redirected = new URL(page.url).pathname !== new URL(requestedUrl).pathname;
  if (redirected && !vehicle.isVehiclePage) {
    return { ...base, outcome: "set_aside", reasons: ["Redirects to another page."], vehicle: null };
  }

  const stockId = vehicle.fields.stock_id?.value;
  return {
    ...base,
    sourceKey: stockId ? String(stockId) : new URL(page.url).pathname,
    ...classifyVehicle(vehicle),
    vehicle,
  };
}

export async function readCarPage(fetcher: PageFetcher, url: string) {
  return readPage(await fetcher(url), url);
}

export type CarPageDiscovery = {
  origin: string;
  method: SiteReadResult["discovery"]["method"];
  patterns: string[];
  candidates: string[];
  /** Pages already fetched while probing, so a full read does not fetch them twice. */
  probed: Map<string, { item: SiteReadItem; body: string }>;
};

/** Step one of a read: find which pages on the site are car pages. */
export async function discoverCarPages(
  options: Pick<ReadSiteOptions, "siteUrl" | "fetcher" | "useSitemap" | "onProgress">
): Promise<CarPageDiscovery> {
  const { fetcher, onProgress } = options;
  let origin = new URL(options.siteUrl).origin;

  let robotsPage = await fetcher(`${origin}/robots.txt`);
  if (robotsPage.status === 0) {
    // Dealers often set up only one of www and non-www, so the saved address may not answer.
    const other = new URL(origin);
    other.hostname = other.hostname.startsWith("www.") ? other.hostname.slice(4) : `www.${other.hostname}`;
    const otherRobots = await fetcher(`${other.origin}/robots.txt`);
    if (otherRobots.status !== 0) {
      origin = other.origin;
      robotsPage = otherRobots;
    }
  }
  const robots = parseRobots(robotsPage.status === 200 ? robotsPage.body : "");

  let method: SiteReadResult["discovery"]["method"] = "none";
  let discovered: string[] = [];
  if (options.useSitemap !== false) {
    discovered = await discoverFromSitemaps(origin, robots.sitemaps, fetcher);
    if (discovered.length) method = "sitemap";
  }
  if (groupCandidateUrls(discovered).length === 0) {
    discovered = await discoverByCrawling(origin, fetcher, onProgress);
    method = discovered.length ? "crawl" : "none";
  }

  const sameSite = discovered.filter((url) => {
    try {
      return new URL(url).host.replace(/^www\./, "") === new URL(origin).host.replace(/^www\./, "");
    } catch {
      return false;
    }
  });
  const allowed = sameSite.filter((url) => isAllowedByRobots(url, robots.disallow));

  // Probe each group of sibling URLs: keep a group once one sampled page reads as a vehicle.
  const cache = new Map<string, { item: SiteReadItem; body: string }>();
  const patterns: string[] = [];
  const candidates: string[] = [];
  for (const group of groupCandidateUrls(allowed).slice(0, 5)) {
    const samples = [group.urls[0], group.urls[group.urls.length - 1], group.urls[Math.floor(group.urls.length / 2)]];
    let isInventory = false;
    for (const sample of Array.from(new Set(samples))) {
      const page = await fetcher(sample);
      const item = readPage(page, sample);
      cache.set(sample, { item, body: page.body });
      if (item.vehicle?.isVehiclePage) {
        isInventory = true;
        break;
      }
    }
    onProgress?.(`${group.pattern}: ${group.urls.length} pages, ${isInventory ? "car pages" : "not car pages"}`);
    if (isInventory) {
      patterns.push(group.pattern);
      candidates.push(...group.urls);
    }
  }

  return { origin, method, patterns, candidates, probed: cache };
}

/**
 * Read a dealer website end to end without writing anything:
 * find the car pages, read each one, and sort the results for review.
 */
export async function readDealerWebsite(options: ReadSiteOptions): Promise<SiteReadResult> {
  const { fetcher, onProgress, maxPages = 400 } = options;
  const { origin, method, patterns, candidates, probed: cache } = await discoverCarPages(options);

  const toRead = candidates.slice(0, maxPages);
  const items: SiteReadItem[] = [];
  const seenKeys = new Set<string>();
  let aiPagesUsed = 0;

  for (const [index, url] of toRead.entries()) {
    const cached = cache.get(url);
    const page = cached ? null : await fetcher(url);
    const body = cached ? cached.body : (page as FetchedPage).body;
    let item = cached ? cached.item : readPage(page as FetchedPage, url);

    const aiWorthwhile = item.vehicle?.isVehiclePage && item.outcome !== "set_aside";
    if (options.ai && aiWorthwhile && item.vehicle && aiPagesUsed < options.ai.maxPages) {
      const needsHelp = item.reasons.some((reason) => reason.startsWith("Missing "));
      if (needsHelp) {
        aiPagesUsed += 1;
        try {
          item.ai = await fillMissingWithAi(item.vehicle, visibleLines(body), options.ai.generate);
          Object.assign(item, classifyVehicle(item.vehicle));
        } catch (error) {
          item.ai = { accepted: [], rejected: [`error: ${error instanceof Error ? error.message : "unknown"}`] };
        }
      }
    }

    if (item.vehicle && seenKeys.has(item.sourceKey)) {
      item = { ...item, outcome: "set_aside", reasons: ["Same vehicle as another page in this run."] };
    }
    seenKeys.add(item.sourceKey);
    items.push(item);
    if ((index + 1) % 10 === 0) onProgress?.(`read ${index + 1} of ${toRead.length}`);
  }

  const counts: Record<ReviewOutcome, number> = { ready: 0, needs_details: 0, set_aside: 0 };
  for (const item of items) counts[item.outcome] += 1;

  return {
    origin,
    discovery: { method, patterns, candidates: candidates.length },
    // An incomplete walk must never be read as "the missing cars were sold".
    complete: method !== "none" && candidates.length <= maxPages && items.every((item) => !item.reasons[0]?.startsWith("Could not read")),
    pagesFetched: items.length,
    items,
    counts,
  };
}
