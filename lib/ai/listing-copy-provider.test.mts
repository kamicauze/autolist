import assert from "node:assert/strict";
import { mock, test } from "node:test";

let description = "";
mock.module("./provider", {
  namedExports: {
    getAiProviderConfig: () => ({ enabled: true }),
    generateAiJson: async () => ({ provider: "openai", model: "listing-copy-test-model", data: { description } }),
  },
});
const { generateListingCopySuggestion } = await import("./listing-copy");

test("import previews reject local availability even after the correct country", async () => {
  const vehicle = {
    category: "car",
    title: "2018 Toyota Axio",
    description: "Available for sale in Kenya.",
    condition: "foreign_used",
    price: 1250000,
    cityTown: "Nairobi",
    locationArea: "",
    forImport: true,
    importCountry: "Japan",
    make: "Toyota",
    model: "Axio",
    year: 2018,
    features: [],
  };
  const opening = "This vehicle is for import from Japan.";

  for (const claim of ["Available for sale in Kenya.", "Available in NBO."]) {
    description = `${opening} ${claim}`;
    const result = await generateListingCopySuggestion(vehicle);
    assert.equal(result.provider, "rules");
    assert.ok(result.description.startsWith(opening));
    assert.ok(!result.description.includes(claim));
  }

  description = `${opening} Contact the dealer about delivery to Kenya.`;
  assert.equal((await generateListingCopySuggestion(vehicle)).description, description);
});
