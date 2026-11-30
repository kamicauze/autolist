"use client";

import { useDeferredValue } from "react";
import { CountyTownFields } from "@/components/shared/county-town-fields";
import { inferCounty } from "@/lib/location/selection";
import { normalizeLocationText } from "@/lib/location/normalize";
import { MapPin, Ship } from "lucide-react";
import { LISTING_CONDITION_OPTIONS } from "@/lib/constants/marketplace";
import { cn } from "@/lib/utils";
import { getImportTaxLabel, IMPORT_COUNTRIES, isImportCountry, MAX_IMPORT_COUNTRY_LENGTH, OTHER_IMPORT_COUNTRY } from "@/lib/utils/listing-import";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Icon3D } from "@/components/ui/icon-3d";
import { formatKES, formatPriceInput, MAX_TITLE_LENGTH, unformatPrice, useWizard } from "./wizard-context";
import { sellerInputClass, sellerLabelClass, sellerSelectClass } from "../seller-dashboard-ui";

const COUNTRY_OPTIONS = ["Kenya", "Uganda", "Tanzania", "Rwanda"].map((country) => ({
  value: country,
  label: country,
}));

const CONDITION_OPTIONS = LISTING_CONDITION_OPTIONS.map((item) => ({ value: item.value, label: item.label }));
import { GoogleMapEmbed } from "@/components/maps/google-map-embed";
import { buildGoogleMapsQuery } from "@/lib/google-maps";

export function StepBasicInfo({ googleMapsApiKey = "" }: { googleMapsApiKey?: string }) {
  const { draft, updateField, showValidationErrors, usesDealerLocation,
    canChooseVehicleAvailability, isForImport, importCountry } = useWizard();
  const isOtherCountry = draft.importCountryOption === OTHER_IMPORT_COUNTRY;
  const invalidCountry = showValidationErrors && isForImport && !isImportCountry(importCountry);
  const invalidTax = showValidationErrors && isForImport && draft.priceIncludesTax === null;
  const locationPreview = buildGoogleMapsQuery([
    draft.locationArea,
    draft.cityTown,
    draft.country,
  ]);
  const deferredLocationPreview = useDeferredValue(locationPreview);

  return (
    <div className="space-y-4">
      <div className="rounded-[14px] border border-[#ededed] bg-[#faf9f7] p-4">
        <h2 className="font-heading text-[22px] font-semibold text-[#202224]">Listing Basics</h2>
        <p className="mt-1 max-w-3xl text-[13px] leading-5 text-[#767676]">
          Add the headline information buyers need to identify and compare your vehicle quickly.
        </p>
      </div>

      <section className="space-y-4 rounded-[14px] border border-[#ededed] bg-white p-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <label className={sellerLabelClass}>Listing Title</label>
            <input
              value={draft.title}
              maxLength={MAX_TITLE_LENGTH}
              readOnly
              placeholder="Generated from year, make, model, and trim"
              className={cn(
                `${sellerInputClass} bg-[#f7f8fb]`,
                showValidationErrors && !draft.title.trim() && "border-[#f04438]"
              )}
            />
            <p className="mt-2 text-[12px] text-[#8a8a8a]">
              Auto-filled from the vehicle details step. {draft.title.length}/{MAX_TITLE_LENGTH}
            </p>
          </div>

          <div>
            <label className={sellerLabelClass}>Condition *</label>
            <select
              value={draft.condition}
              onChange={(event) => updateField("condition", event.target.value as typeof draft.condition)}
              aria-label="Condition"
              aria-invalid={showValidationErrors && !draft.condition}
              className={cn(sellerSelectClass, showValidationErrors && !draft.condition && "border-[#f04438]")}
            >
              <option value="">Select condition</option>
              {CONDITION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>

          <div>
            <label className={sellerLabelClass}>Price (KES) *</label>
            <input
              value={formatPriceInput(draft.priceKes)}
              onChange={(event) => updateField("priceKes", unformatPrice(event.target.value))}
              inputMode="numeric"
              aria-label="Price (KES)"
              aria-invalid={showValidationErrors && (!draft.priceKes || Number(draft.priceKes) <= 0)}
              placeholder="0"
              className={cn(
                sellerInputClass,
                showValidationErrors && (!draft.priceKes || Number(draft.priceKes) <= 0) && "border-[#f04438]"
              )}
            />
            {draft.priceKes ? (
              <p className="mt-2 text-[12px] text-[#8a8a8a]">{formatKES(draft.priceKes)}</p>
            ) : null}
          </div>

        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <label className="flex items-center gap-3 rounded-[12px] border border-[#ededed] bg-[#faf9f7] px-4 py-3 text-[13px] text-[#202224]">
            <input
              type="checkbox"
              checked={draft.negotiable}
              onChange={(event) => updateField("negotiable", event.target.checked)}
            />
            Negotiable
          </label>
          <div className="rounded-[12px] border border-[#ededed] bg-[#faf9f7] px-4 py-3">
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-[#6b7280]">
              Trade-In Accepted
            </p>
            <div className="mt-3 flex gap-3">
              {[
                { label: "Yes", value: true },
                { label: "No", value: false },
              ].map((option) => {
                const active = draft.tradeInAccepted === option.value;
                return (
                  <button
                    key={option.label}
                    type="button"
                    onClick={() => updateField("tradeInAccepted", option.value)}
                    className={cn(
                    "inline-flex h-9 min-w-[78px] items-center justify-center rounded-[10px] border px-3 text-[13px] font-semibold transition",
                      active
                        ? "border-primary bg-brand-tint text-primary"
                        : "border-[#d9d9d9] bg-white text-[#202224] hover:border-primary"
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {canChooseVehicleAvailability ? (
        <fieldset className="rounded-[14px] border border-[#ededed] bg-white p-4">
          <legend className="px-1 text-[14px] font-semibold text-[#202224]">Vehicle availability</legend>
          <div className="grid gap-3 md:grid-cols-2">
            {[
              { forImport: false, label: "Available locally", description: "The vehicle is in Kenya.", icon: MapPin },
              { forImport: true, label: "Being imported", description: "The vehicle is outside Kenya.", icon: Ship },
            ].map((option) => (
              <label key={option.label} className={cn(
                "flex cursor-pointer items-center gap-3 rounded-[12px] border px-4 py-3 text-[13px]",
                isForImport === option.forImport ? "border-primary bg-brand-tint" : "border-[#ededed]"
              )}>
                <input
                  type="radio"
                  name="vehicle-availability"
                  checked={isForImport === option.forImport}
                  onChange={() => updateField("forImport", option.forImport)}
                  aria-label={option.label}
                  className="accent-primary"
                />
                <option.icon aria-hidden="true" className="size-5 shrink-0" />
                <span>
                  <span className="block font-semibold text-[#202224]">{option.label}</span>
                  <span className="text-[#60646c]">{option.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {isForImport ? (
        <section className="space-y-4 rounded-[14px] border border-[#ededed] bg-white p-4">
          <h3 className="text-[14px] font-semibold text-[#202224]">Import details</h3>
          <div>
            <label htmlFor="import-country" className={sellerLabelClass}>Country of vehicle location *</label>
            <select
              id="import-country"
              value={draft.importCountryOption}
              onChange={(event) => updateField("importCountryOption", event.target.value)}
              aria-required="true"
              aria-invalid={invalidCountry && !isOtherCountry}
              className={cn(sellerSelectClass, invalidCountry && !isOtherCountry && "border-[#f04438]")}
            >
              <option value="">Select country</option>
              {IMPORT_COUNTRIES.map((country) => <option key={country} value={country}>{country}</option>)}
              <option value={OTHER_IMPORT_COUNTRY}>Other (type country)</option>
            </select>
            {isOtherCountry ? (
              <div className="mt-3">
                <label htmlFor="other-import-country" className={sellerLabelClass}>Other country *</label>
                <input
                  id="other-import-country"
                  value={draft.otherImportCountry}
                  onChange={(event) => updateField("otherImportCountry", event.target.value)}
                  maxLength={MAX_IMPORT_COUNTRY_LENGTH}
                  aria-required="true"
                  aria-invalid={invalidCountry}
                  className={cn(sellerInputClass, invalidCountry && "border-[#f04438]")}
                />
              </div>
            ) : null}
            {invalidCountry ? <p className="mt-2 text-sm text-red-600">Enter a country outside Kenya.</p> : null}
          </div>
          <fieldset>
            <legend className={sellerLabelClass}>Price includes tax? *</legend>
            <div className="flex flex-wrap gap-3">
              {[true, false].map((includesTax) => (
                <label key={String(includesTax)} className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-[10px] border px-3 py-2 text-[13px] font-medium",
                  draft.priceIncludesTax === includesTax
                    ? "border-primary bg-brand-tint"
                    : "border-[#ededed]",
                  invalidTax && "border-[#f04438]"
                )}>
                  <input
                    type="radio"
                    name="import-price-tax"
                    checked={draft.priceIncludesTax === includesTax}
                    onChange={() => updateField("priceIncludesTax", includesTax)}
                    aria-required="true"
                    aria-invalid={invalidTax}
                    className="accent-primary"
                  />
                  {getImportTaxLabel(includesTax)}
                </label>
              ))}
            </div>
            {invalidTax ? <p className="mt-2 text-sm text-red-600">Select whether the price includes tax.</p> : null}
          </fieldset>
        </section>
      ) : null}

      {usesDealerLocation || isForImport ? null : (
      <section className="space-y-4 rounded-[14px] border border-[#ededed] bg-white p-4">
        <div className="flex items-center gap-2 text-[14px] font-semibold text-[#202224]">
          <Icon3D icon={MapPin} variant="glyph" />
          Vehicle location
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className={sellerLabelClass}>Country</label>
            <SearchableSelect
              value={draft.country}
              onChange={(value) => updateField("country", value)}
              options={COUNTRY_OPTIONS}
              placeholder="Select country"
              searchPlaceholder="Search country"
              aria-label="Country"
              aria-invalid={showValidationErrors && !draft.country.trim()}
              className={cn(sellerSelectClass, showValidationErrors && !draft.country && "border-[#f04438]")}
            />
          </div>

          {draft.country === "Kenya" ? (
            <CountyTownFields
              county={draft.county || inferCounty(draft.cityTown)}
              town={draft.cityTown}
              onChange={({ county, town }) => {
                updateField("county", county);
                updateField("cityTown", town);
              }}
              className={sellerSelectClass}
              labelClassName={sellerLabelClass}
              showValidationErrors={showValidationErrors}
            />
          ) : (
            <div>
              <label className={sellerLabelClass}>City / Town</label>
              <input
                aria-label="City / Town"
                aria-invalid={showValidationErrors && !draft.cityTown.trim()}
                value={draft.cityTown}
                onChange={(event) => updateField("cityTown", event.target.value)}
                onBlur={(event) => updateField("cityTown", normalizeLocationText(event.target.value))}
                className={sellerInputClass}
              />
            </div>
          )}

          <div className="md:col-span-2">
            <label className={sellerLabelClass}>Location / Area</label>
            <input
              value={draft.locationArea}
              aria-label="Location / Area"
              aria-invalid={showValidationErrors && !draft.locationArea.trim()}
              onChange={(event) => updateField("locationArea", event.target.value)}
              onBlur={(event) => updateField("locationArea", normalizeLocationText(event.target.value))}
              placeholder="Westlands"
              className={cn(
                sellerInputClass,
                showValidationErrors && !draft.locationArea.trim() && "border-[#f04438]"
              )}
            />
          </div>
        </div>

        <div className="rounded-[14px] border border-[#ededed] bg-[#f6f8fb] p-4">
          <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-[#7b8190]">Location Preview</p>
          <div className="mt-3 overflow-hidden rounded-[12px] border border-dashed border-[#d9dee8] bg-white">
            {locationPreview ? (
              <div className="space-y-3 p-4">
                <p className="text-[14px] font-medium text-[#475467]">{locationPreview}</p>
                <div className="min-h-[160px] overflow-hidden rounded-[10px] border border-[#e4e7ec] bg-[#f6f8fb]">
                  <GoogleMapEmbed
                    apiKey={googleMapsApiKey}
                    query={deferredLocationPreview}
                    title="Listing location preview"
                    className="min-h-[160px]"
                    fallback={
                      <div className="flex min-h-[160px] items-center justify-center px-6 text-center text-[13px] text-[#8a8fa0]">
                        {locationPreview}
                      </div>
                    }
                  />
                </div>
              </div>
            ) : (
              <div className="flex min-h-[140px] items-center justify-center px-6 text-center text-[13px] text-[#8a8fa0]">
                Map preview will appear once the location is fully configured.
              </div>
            )}
          </div>
        </div>
      </section>
      )}
    </div>
  );
}
