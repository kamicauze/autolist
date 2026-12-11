/**
 * Read-only preview of what a dealer website import would produce.
 * Nothing is written to the database or to storage.
 *
 *   tsx scripts/website-import-preview.ts https://dealer.example [--max 50]
 *     [--no-sitemap] [--ai] [--ai-max 5] [--out preview.json]
 *   tsx scripts/website-import-preview.ts --page https://dealer.example/car/x [--ai]
 */
import { writeFile } from "node:fs/promises";
import type { AiGenerate } from "../lib/import/website-reader/ai-fill";
import { fillMissingWithAi } from "../lib/import/website-reader/ai-fill";
import { classifyVehicle, extractVehicle } from "../lib/import/website-reader/extract";
import { visibleLines } from "../lib/import/website-reader/html";
import { createPoliteFetcher, readDealerWebsite } from "../lib/import/website-reader/read-site";

function readFlag(name: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const siteUrl = process.argv[2];
  const pageUrl = readFlag("--page");
  if (!pageUrl && (!siteUrl || siteUrl.startsWith("--"))) {
    throw new Error("Usage: tsx scripts/website-import-preview.ts <site-url> [--max N] [--no-sitemap] [--ai] [--ai-max N] [--out file]");
  }

  let ai: { generate: AiGenerate; maxPages: number } | undefined;
  if (process.argv.includes("--ai")) {
    const { generateAiJson, getAiProviderConfig } = await import("../lib/ai/provider");
    if (!getAiProviderConfig().enabled) throw new Error("--ai needs a configured AI provider.");
    ai = {
      generate: (input) => generateAiJson(input),
      maxPages: Number(readFlag("--ai-max") ?? 5),
    };
  }

  if (pageUrl) {
    const page = await createPoliteFetcher()(pageUrl);
    const vehicle = extractVehicle(page.body, page.url);
    const before = classifyVehicle(vehicle);
    const aiResult = ai ? await fillMissingWithAi(vehicle, visibleLines(page.body), ai.generate) : undefined;
    console.log(JSON.stringify({ status: page.status, before, ai: aiResult, after: classifyVehicle(vehicle), vehicle }, null, 2));
    return;
  }

  const result = await readDealerWebsite({
    siteUrl: /^https?:\/\//.test(siteUrl) ? siteUrl : `https://${siteUrl}`,
    fetcher: createPoliteFetcher(),
    maxPages: Number(readFlag("--max") ?? 400),
    useSitemap: !process.argv.includes("--no-sitemap"),
    ai,
    onProgress: (message) => console.error(`  ${message}`),
  });

  console.log(`\n${result.origin}`);
  console.log(`  found by: ${result.discovery.method} ${result.discovery.patterns.join(", ")}`);
  console.log(`  candidate pages: ${result.discovery.candidates}, read: ${result.pagesFetched}, complete: ${result.complete}`);
  console.log(`  ready: ${result.counts.ready}, need details: ${result.counts.needs_details}, set aside: ${result.counts.set_aside}`);

  const reasons = new Map<string, number>();
  for (const item of result.items) {
    if (item.outcome === "ready") continue;
    for (const reason of item.reasons) {
      const key = `${item.outcome}: ${reason.replace(/:.*$/, "")}`;
      reasons.set(key, (reasons.get(key) ?? 0) + 1);
    }
  }
  for (const [reason, count] of reasons) console.log(`    ${count} × ${reason}`);

  const vehicles = result.items.filter((item) => item.vehicle?.isVehiclePage);
  const withAll = (check: (item: (typeof vehicles)[number]) => boolean) => vehicles.filter(check).length;
  console.log(`  of ${vehicles.length} vehicle pages:`);
  console.log(`    stock id: ${withAll((item) => Boolean(item.vehicle?.fields.stock_id))}`);
  console.log(`    mileage: ${withAll((item) => Boolean(item.vehicle?.fields.mileage))}`);
  console.log(`    features: ${withAll((item) => (item.vehicle?.features.length ?? 0) > 0)}`);
  console.log(`    full gallery: ${withAll((item) => !item.vehicle?.warnings.some((warning) => warning.startsWith("Found ")))}`);
  console.log(`    used AI: ${withAll((item) => Boolean(item.ai?.accepted.length))}`);

  const out = readFlag("--out");
  if (out) {
    await writeFile(out, JSON.stringify(result, null, 2));
    console.log(`  full result: ${out}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
