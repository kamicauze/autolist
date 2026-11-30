import assert from "node:assert/strict";
import test from "node:test";
import type { Listing } from "@/lib/types/listing";
import { getListingCardProps } from "./listing-card-props";

function buildListing(overrides: Partial<Listing> = {}): Listing {
  return {
    id: "listing-1",
    make: "Toyota",
    model: "Prado",
    year: 2019,
    price: 6_500_000,
    currency: "KES",
    is_featured: false,
    images: [],
    ...overrides,
  } as Listing;
}

test("dealer listings show the dealership name and a call action", () => {
  const props = getListingCardProps(
    buildListing({
      dealer: { status: "APPROVED", id: "dealer-1", name: "Westlands Motors", logo_url: "/logo.png", city: " Nairobi " },
    } as Partial<Listing>),
  );

  assert.equal(props.sellerLabel, "Dealer: Westlands Motors");
  assert.equal(props.contactKind, "call");
  assert.equal(props.seller.name, "Westlands Motors");
  assert.equal(props.seller.avatarUrl, "/logo.png");
  assert.deepEqual(props.dealer, {
    name: "Westlands Motors",
    isVerified: true,
    href: "/dealers/dealer-1",
    city: "Nairobi",
    logoUrl: "/logo.png",
  });
  assert.equal(props.href, "/vehicle/listing-1");
});

test("private listings show a private seller label and a message action", () => {
  const props = getListingCardProps(buildListing());

  assert.equal(props.sellerLabel, "Private seller");
  assert.equal(props.contactKind, "message");
  assert.equal(props.dealer, undefined);
  assert.deepEqual(props.images, ["/placeholder-car.jpg"]);
});

test("images are ordered by image_order without mutating the listing", () => {
  const images = [
    { r2_key: "second.jpg", image_order: 1 },
    { r2_key: "first.jpg", image_order: 0 },
  ] as Listing["images"];
  const props = getListingCardProps(buildListing({ images }));

  assert.equal(props.images.length, 2);
  assert.match(props.images[0], /first/);
  assert.match(props.images[1], /second/);
  assert.equal(images?.[0].r2_key, "second.jpg");
});

test("import cards show the vehicle country and keep the dealership city separate", () => {
  const dealer = { id: "sample-dealer", name: "Import Test Motors", city: "Nairobi", logo_url: null };
  const importDetails = { country: "Japan", priceIncludesTax: false };
  const props = getListingCardProps(buildListing({
    dealer,
    metadata: { cityTown: "Nairobi", importDetails },
  }));
  assert.deepEqual(props.importDetails, importDetails);
  assert.equal(props.location, "Japan");
  assert.equal(props.dealer?.city, "Nairobi");

  const local = getListingCardProps(buildListing({ dealer, metadata: { cityTown: "Nairobi" } }));
  assert.equal(local.importDetails, null);
  assert.equal(local.location, "Nairobi");
});

test("farm cards show stored category, zero hours, and optional fuel without car facts", () => {
  const props = getListingCardProps(buildListing({ metadata: { category: "farm_agricultural", details: { taxonomyCategory: "Tractors", operatingHours: "0", fuelType: "diesel" } } }));
  assert.equal(props.equipmentCategory, "Tractors");
  assert.equal(props.hoursUsed, "0 hrs");
  assert.equal(props.fuelType, "Diesel");
});


test("unapproved and unknown dealer status never produces a verified badge or approved-only profile link", () => {
  for (const status of ["PENDING", "REJECTED", undefined] as const) {
    const props = getListingCardProps(buildListing({ dealer: {
      id: "sample-dealer", name: "Pending Motors", status, city: "Nairobi", logo_url: null,
    } }));
    assert.equal(props.dealer?.isVerified, false);
    assert.equal(props.dealer?.href, undefined);
    assert.equal(props.sellerLabel, "Dealer: Pending Motors");
  }
});
