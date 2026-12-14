import assert from "node:assert/strict";
import test from "node:test";
import { readCsv } from "./inventory-csv";
import { csvReviewVehicles, mapReviewFeatures } from "./inventory-review";

test("maps a CSV batch with quoted values, missing details and repeated stock", () => {
  const csv = '\uFEFFStock,Brand,Name,Year,KES,Description\r\nCSV-1,Mazda,CX-5,2020,"3,250,000","Clean, with ""two keys""."\r\ncsv-1,Mazda,CX-5,2020,3250000,Repeat\r\nCSV-2,Land Rover,Freelander,,,Incomplete';
  const rows = csvReviewVehicles(readCsv(csv), {
    stock_id: 0, make: 1, model: 2, year: 3, price: 4, description: 5,
  });
  assert.deepEqual(rows.map((row) => row.outcome), ["ready", "duplicate", "needs_details"]);
  assert.equal(rows[0].price, "3250000");
  assert.equal(rows[0].description, 'Clean, with "two keys".');
});

test("maps listed features without guessing air-conditioning type", () => {
  const mapped = mapReviewFeatures(["Heated Seats", "Power Windows", "Electric Windows", "Air Conditioning", "Reverse Camera"]);
  assert.equal(mapped.features.length, 3);
  assert.deepEqual(mapped.unconfirmedFeatures, ["Air Conditioning"]);
});
