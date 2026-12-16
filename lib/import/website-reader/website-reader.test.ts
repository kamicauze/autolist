import assert from "node:assert/strict";
import { test } from "node:test";
import { fillMissingWithAi, isGroundedInPage } from "./ai-fill";
import { findInventoryIndexLinks, groupCandidateUrls, isAllowedByRobots, parseRobots, parseSitemap } from "./discover";
import { classifyVehicle, extractVehicle, parseNumber, readPageTitle, readSpecTable } from "./extract";
import { visibleLines } from "./html";
import { discoverCarPages, readDealerWebsite, type PageFetcher } from "./read-site";
import { isPrivateAddress, normalizeSiteUrl } from "./safe-url";

const SITE = "https://dealer.example";

function carPage({
  jsonLd,
  title = "Sample Motors",
  main = "",
}: { jsonLd?: Record<string, unknown>; title?: string; main?: string }) {
  return `<html><head><title>${title}</title>${
    jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>` : ""
  }</head><body><nav><a href="/stock">Stock</a></nav><main>${main}</main></body></html>`;
}

const structuredCar = {
  "@context": "https://schema.org",
  "@type": ["Car", "Product"],
  name: "2020 Toyota Hilux GR-Sport",
  sku: "hilux-77",
  brand: { "@type": "Brand", name: "toyota" },
  model: "Hilux",
  vehicleModelDate: "2020",
  fuelType: "diesel",
  vehicleTransmission: "automatic",
  mileageFromOdometer: { "@type": "QuantitativeValue", value: 71000, unitCode: "KMT" },
  image: ["/media/cars/a.webp", "/media/cars/b.webp"],
  offers: { "@type": "Offer", price: 5500000, priceCurrency: "KES", availability: "https://schema.org/InStock" },
};

test("reads schema.org vehicle markup and resolves relative photo URLs", () => {
  const vehicle = extractVehicle(carPage({ jsonLd: structuredCar }), `${SITE}/car/hilux-77`);

  assert.equal(vehicle.isVehiclePage, true);
  assert.deepEqual(vehicle.fields.make, { value: "Toyota", source: "structured_data" });
  assert.equal(vehicle.fields.year?.value, 2020);
  assert.equal(vehicle.fields.price?.value, 5500000);
  assert.equal(vehicle.fields.mileage?.value, 71000);
  assert.equal(vehicle.fields.fuel_type?.value, "Diesel");
  assert.equal(vehicle.fields.stock_id?.value, "hilux-77");
  assert.equal(vehicle.fields.availability?.value, "available");
  assert.deepEqual(vehicle.images, [`${SITE}/media/cars/a.webp`, `${SITE}/media/cars/b.webp`]);
  assert.equal(classifyVehicle(vehicle).outcome, "ready");
});

test("reads a labelled specification table when there is no structured data", () => {
  const main = `
    <h1>2019 Mazda CX-5</h1>
    <dl><dt>Make</dt><dd>Mazda</dd><dt>Model</dt><dd>CX-5</dd><dt>Variant</dt><dd></dd>
    <dt>Year</dt><dd>2019</dd><dt>Mileage</dt><dd>71,000 km</dd><dt>Engine</dt><dd>2.2L / 2,200 cc</dd>
    <dt>Drive Type</dt><dd>Ask our team</dd><dt>Stock Number</dt><dd>UD-1037</dd></dl>
    <p>Cash Price</p><p>KSh 3,250,000</p>
    <h2>Key Features</h2><ul><li>Heated Seats</li><li>Reverse Camera</li></ul>
    <h2>Description</h2><p>One owner, full service history.</p>
    <h2>You May Also Like</h2><dl><dt>Make</dt><dd>Honda</dd></dl><img src="/media/cars/other.webp">`;
  const vehicle = extractVehicle(carPage({ main, title: "2019 Mazda CX-5 | Sample Motors" }), `${SITE}/vehicles/cx5`);

  assert.equal(vehicle.isVehiclePage, true);
  assert.deepEqual(vehicle.fields.make, { value: "Mazda", source: "spec_table" });
  assert.equal(vehicle.fields.mileage?.value, 71000);
  assert.equal(vehicle.fields.engine_cc?.value, 2200);
  assert.equal(vehicle.fields.price?.value, 3250000);
  assert.equal(vehicle.fields.stock_id?.value, "UD-1037");
  assert.equal(vehicle.fields.variant, undefined);
  assert.equal(vehicle.fields.drive_type, undefined);
  assert.deepEqual(vehicle.features, ["Heated Seats", "Reverse Camera"]);
  assert.equal(vehicle.fields.description?.value, "One owner, full service history.");
  assert.deepEqual(classifyVehicle(vehicle), { outcome: "needs_details", reasons: ["No photos found."] });
});

test("keeps both values when the page disagrees with itself", () => {
  const main = "<dl><dt>Fuel</dt><dd>Electric</dd><dt>Year</dt><dd>2020</dd></dl>";
  const vehicle = extractVehicle(carPage({ jsonLd: structuredCar, main }), `${SITE}/car/hilux-77`);

  assert.deepEqual(vehicle.conflicts, [
    {
      field: "fuel_type",
      values: [
        { source: "structured_data", value: "Diesel" },
        { source: "spec_table", value: "Electric" },
      ],
    },
  ]);
  assert.equal(vehicle.fields.fuel_type?.value, "Diesel");
  const review = classifyVehicle(vehicle);
  assert.equal(review.outcome, "needs_details");
  assert.match(review.reasons[0], /two values for fuel_type: Diesel \/ Electric/);
});

test("completes a partial structured gallery only up to the count the page states", () => {
  const gallery = ["a", "b", "c", "d"].map((name) => `<img src="/media/cars/${name}.webp?w=640">`).join("");
  const main = `<span>1</span><span>/</span><span>4</span>${gallery}<img src="/logo.png">
    <h2>Similar cars</h2><img src="/media/cars/z.webp">`;
  const vehicle = extractVehicle(carPage({ jsonLd: structuredCar, main }), `${SITE}/car/hilux-77`);

  assert.equal(vehicle.statedPhotoCount, 4);
  assert.deepEqual(
    vehicle.images.map((image) => image.slice(-6)),
    ["a.webp", "b.webp", "c.webp", "d.webp"]
  );
  assert.deepEqual(vehicle.warnings, []);

  const short = extractVehicle(
    carPage({ jsonLd: structuredCar, main: "<span>1 / 9</span>" }),
    `${SITE}/car/hilux-77`
  );
  assert.deepEqual(short.warnings, ["Found 2 of 9 photos."]);
});

test("sets aside sold cars and pages that are not vehicles", () => {
  const sold = extractVehicle(
    carPage({ jsonLd: { ...structuredCar, offers: { price: 1, availability: "https://schema.org/SoldOut" } } }),
    `${SITE}/car/hilux-77`
  );
  assert.deepEqual(classifyVehicle(sold), { outcome: "set_aside", reasons: ["Marked as sold on the website."] });

  const category = extractVehicle(
    carPage({ title: "Toyota for sale | Sample Motors", main: "<h1>Toyota</h1><a href='/car/a'>2020 Toyota Hilux</a>" }),
    `${SITE}/stock/toyota`
  );
  assert.equal(category.isVehiclePage, false);
  assert.equal(classifyVehicle(category).outcome, "set_aside");

  const filters = "<label>Make</label><span>1</span><label>Model</label><span>C200</span><label>Fuel</label><span>Petrol</span><label>Transmission</label><span>Automatic</span><label>Body type</label><span>Sedan</span>";
  const index = extractVehicle(carPage({ title: "Mercedes-Benz for sale", main: filters }), `${SITE}/stock/mercedes-benz`);
  assert.equal(index.isVehiclePage, false);
});

test("parses the number formats dealers write", () => {
  assert.equal(parseNumber("price", "KSh 3,250,000"), 3250000);
  assert.equal(parseNumber("price", "3.25M"), 3250000);
  assert.equal(parseNumber("engine_cc", "2200cc"), 2200);
  assert.equal(parseNumber("engine_cc", "2.4L"), 2400);
  assert.equal(parseNumber("engine_cc", "Electric"), null);
  assert.equal(parseNumber("engine_cc", 1.8), 1800);
  assert.equal(parseNumber("year", "20"), null);
  assert.equal(readSpecTable(["Mileage", "Not stated"]).fields.mileage, undefined);
  assert.deepEqual(readPageTitle("2020 Mazda CX-5 — KSh 3,250,000 | Sample Motors"), {
    year: 2020,
    price: 3250000,
    make: "Mazda",
    model: "CX-5",
  });
});

test("ranks sibling car URLs above blog posts and reads robots and sitemaps", () => {
  const urls = [
    ...[1, 2, 3].map((id) => `${SITE}/blog/post-${id}`),
    ...[1, 2].map((id) => `${SITE}/vehicles/2020-car-${id}`),
    `${SITE}/contact`,
  ];
  assert.deepEqual(
    groupCandidateUrls(urls).map((group) => group.pattern),
    ["/vehicles/*"]
  );

  const robots = parseRobots("User-agent: *\nDisallow: /admin\nDisallow: /api/\n\nSitemap: https://dealer.example/sitemap.xml");
  assert.deepEqual(robots.sitemaps, [`${SITE}/sitemap.xml`]);
  assert.equal(isAllowedByRobots(`${SITE}/api/cars`, robots.disallow), false);
  assert.equal(isAllowedByRobots(`${SITE}/vehicles/a`, robots.disallow), true);

  assert.deepEqual(parseSitemap("<urlset><url><loc>https://dealer.example/a?x=1&amp;y=2</loc></url></urlset>").urls, [
    `${SITE}/a?x=1&y=2`,
  ]);
  assert.deepEqual(parseSitemap("<sitemapindex><sitemap><loc>https://dealer.example/s1.xml</loc></sitemap></sitemapindex>").sitemaps, [
    `${SITE}/s1.xml`,
  ]);
  assert.deepEqual(
    findInventoryIndexLinks([`${SITE}/vehicles`, `${SITE}/vehicles?page=2`, `${SITE}/blog`, `${SITE}/vehicles/2020-car-1`]),
    [`${SITE}/vehicles`, `${SITE}/vehicles?page=2`]
  );
});

test("accepts AI answers only when the page text contains them", async () => {
  const main = `<h1>Land Rover Freelander</h1><p>Clean 2012 unit, asking KSh 1,850,000, diesel automatic.</p>
    <p>Sunroof, leather seats and cruise control.</p>`;
  const html = carPage({
    jsonLd: { "@type": "Car", name: "Land Rover Freelander", brand: "Land Rover", model: "Freelander", image: "/media/cars/f.webp" },
    main,
  });
  const vehicle = extractVehicle(html, `${SITE}/car/freelander`);
  assert.equal(classifyVehicle(vehicle).outcome, "needs_details");

  let prompt = "";
  const outcome = await fillMissingWithAi(vehicle, visibleLines(html), async (input) => {
    prompt = input.prompt;
    return {
      data: { year: 2012, price: 1850000, mileage: 98000, fuel_type: "Diesel", color: "Blue", features: ["Sunroof", "Heated seats"] },
    };
  });

  assert.match(prompt, /Clean 2012 unit/);
  assert.deepEqual(vehicle.fields.year, { value: 2012, source: "ai" });
  assert.equal(vehicle.fields.price?.value, 1850000);
  assert.equal(vehicle.fields.fuel_type?.value, "Diesel");
  assert.equal(vehicle.fields.mileage, undefined);
  assert.equal(vehicle.fields.color, undefined);
  assert.deepEqual(vehicle.features, ["Sunroof"]);
  assert.deepEqual(outcome.rejected, ["mileage=98000", "color=Blue"]);
  assert.equal(classifyVehicle(vehicle).outcome, "ready");

  assert.equal(isGroundedInPage("engine_cc", 2400, "Engine 2.4L turbo"), true);
  assert.equal(isGroundedInPage("price", 185000, "KSh 1,850,000"), false);
});

test("walks a site from its sitemap and skips duplicates and category pages", async () => {
  const pages: Record<string, string> = {
    "/robots.txt": "User-agent: *\nDisallow: /admin\nSitemap: https://dealer.example/sitemap.xml",
    "/sitemap.xml": `<urlset>${["/car/hilux-77", "/car/hilux-copy", "/car/gone", "/stock/toyota", "/stock/mazda", "/admin/x"]
      .map((path) => `<url><loc>${SITE}${path}</loc></url>`)
      .join("")}</urlset>`,
    "/car/hilux-77": carPage({ jsonLd: structuredCar }),
    "/car/hilux-copy": carPage({ jsonLd: structuredCar }),
    "/stock/toyota": carPage({ main: "<h1>Toyota</h1>" }),
    "/stock/mazda": carPage({ main: "<h1>Mazda</h1>" }),
  };
  const requested: string[] = [];
  const fetcher: PageFetcher = async (url) => {
    const path = new URL(url).pathname;
    requested.push(path);
    return pages[path] ? { status: 200, url, body: pages[path] } : { status: 404, url, body: "" };
  };

  const result = await readDealerWebsite({ siteUrl: SITE, fetcher });

  assert.deepEqual(result.discovery, { method: "sitemap", patterns: ["/car/*"], candidates: 3 });
  assert.deepEqual(result.counts, { ready: 1, needs_details: 0, set_aside: 2 });
  assert.deepEqual(
    result.items.map((item) => [item.url.replace(SITE, ""), item.reasons[0] ?? "ready"]),
    [
      ["/car/hilux-77", "ready"],
      ["/car/hilux-copy", "Same vehicle as another page in this run."],
      ["/car/gone", "Page no longer exists."],
    ]
  );
  assert.equal(requested.includes("/admin/x"), false);
  assert.equal(result.complete, true);

  const discovery = await discoverCarPages({ siteUrl: SITE, fetcher });
  assert.deepEqual(
    [discovery.method, discovery.patterns, discovery.candidates.length],
    ["sitemap", ["/car/*"], 3]
  );
});

test("falls back to the same domain without www when the saved address does not answer", async () => {
  const pages: Record<string, string> = {
    "/robots.txt": `Sitemap: ${SITE}/sitemap.xml`,
    "/sitemap.xml": `<urlset><loc>${SITE}/car/a</loc><loc>${SITE}/car/b</loc></urlset>`,
    "/car/a": carPage({ jsonLd: structuredCar }),
    "/car/b": carPage({ jsonLd: structuredCar }),
  };
  const fetcher: PageFetcher = async (url) => {
    const { host, pathname } = new URL(url);
    if (host !== "dealer.example") return { status: 0, url, body: "" };
    return { status: pages[pathname] ? 200 : 404, url, body: pages[pathname] ?? "" };
  };
  const discovery = await discoverCarPages({ siteUrl: "https://www.dealer.example", fetcher });
  assert.equal(discovery.origin, SITE);
  assert.equal(discovery.candidates.length, 2);

  const unreachable = await discoverCarPages({ siteUrl: SITE, fetcher: async (url) => ({ status: 0, url, body: "" }) });
  assert.deepEqual([unreachable.origin, unreachable.candidates.length], [SITE, 0]);
});

test("accepts only public dealer domains as a site to read", () => {
  assert.equal(normalizeSiteUrl(" UrbanDrive.co.ke "), "https://urbandrive.co.ke");
  assert.equal(normalizeSiteUrl("http://www.dealer.example.com/cars?page=2"), "https://www.dealer.example.com");
  for (const bad of ["", "localhost", "127.0.0.1", "http://10.0.0.5", "dealer.local", "dealer.co.ke:8080", "user:pw@dealer.co.ke", "not a site", "ftp://dealer.co.ke"]) {
    assert.equal(normalizeSiteUrl(bad), null, bad);
  }
  for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1"]) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  assert.equal(isPrivateAddress("41.90.1.1"), false);
});
