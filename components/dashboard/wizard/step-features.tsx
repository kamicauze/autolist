"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { LISTING_FEATURE_GROUPS_BY_CATEGORY, LISTING_FEATURES_BY_CATEGORY } from "@/lib/constants/marketplace";
import { useWizard } from "./wizard-context";
import { sellerGhostButtonClass, sellerInputClass } from "../seller-dashboard-ui";

export function StepFeatures() {
  const {
    draft,
    featureQuery,
    setFeatureQuery,
    selectedFeatureIdSet,
    toggleFeature,
    clearFeatureSelection,
    setFeatureSelection,
    expandedFeatureGroups,
    toggleFeatureGroupExpansion,
    showValidationErrors,
  } = useWizard();
  const isSearching = featureQuery.trim().length > 0;

  const groups = draft.category ? LISTING_FEATURES_BY_CATEGORY[draft.category] : null;
  const groupDef = draft.category ? LISTING_FEATURE_GROUPS_BY_CATEGORY[draft.category] : null;

  const visibleGroups = React.useMemo(() => {
    if (!groups || !groupDef) return [];

    return groupDef.order
      .map((key) => {
        const all = groups[key] ?? [];
        const visible = featureQuery.trim()
          ? all.filter((item) =>
              [item.label, item.id, ...(item.aliases ?? [])]
                .join(" ")
                .toLowerCase()
                .includes(featureQuery.toLowerCase())
            )
          : all;

        if (visible.length === 0) return null;
        return {
          key,
          label: groupDef.labels[key] ?? key,
          features: visible,
        };
      })
      .filter(Boolean) as Array<{ key: string; label: string; features: Array<{ id: string; label: string }> }>;
  }, [featureQuery, groupDef, groups]);

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div>
          <h2 className="font-heading text-[22px] font-semibold text-[#202224]">
            Features & Specifications
          </h2>
          <p className="mt-1 text-[13px] leading-5 text-[#767676]">
            Select at least one feature you can confirm on this vehicle.
          </p>
        </div>
      </div>

      <div className="rounded-[14px] border border-[#ededed] bg-white p-4 shadow-[0_8px_24px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <p className="text-[12px] font-semibold uppercase tracking-[0.18em] text-primary">
              Listing equipment
            </p>
            <p className="text-[15px] text-[#636363]">
              {draft.selectedFeatureIds.length} feature{draft.selectedFeatureIds.length === 1 ? "" : "s"} selected
            </p>
          </div>

          <div className="flex flex-col gap-2 md:flex-row">
            <input
              value={featureQuery}
              onChange={(event) => setFeatureQuery(event.target.value)}
              placeholder="Search feature name or code"
              className={`${sellerInputClass} md:min-w-[320px]`}
            />
            <button
              type="button"
              onClick={clearFeatureSelection}
              className={sellerGhostButtonClass}
            >
              Clear selection
            </button>
          </div>
        </div>
      </div>

      <div data-validation-error={showValidationErrors && draft.selectedFeatureIds.length === 0 || undefined} tabIndex={-1} className="space-y-3">
        {showValidationErrors && draft.selectedFeatureIds.length === 0 ? (
          <p className="text-[13px] text-[#f04438]">Select at least one confirmed feature.</p>
        ) : null}
        {visibleGroups.map((group) => (
          <section
            key={group.key}
            className="scroll-mt-24 rounded-[14px] border border-[#ededed] bg-white p-4 shadow-[0_8px_24px_rgba(15,23,42,0.04)]"
          >
            <div
              className={cn(
                "flex flex-wrap items-center justify-between gap-3",
                (isSearching || expandedFeatureGroups[group.key]) && "mb-3 border-b border-[#efefef] pb-3"
              )}
            >
              <button
                type="button"
                onClick={(event) => {
                  const section = event.currentTarget.closest("section");
                  toggleFeatureGroupExpansion(group.key);
                  if (!isSearching && !expandedFeatureGroups[group.key]) {
                    // Wait for the preceding group to collapse before positioning this heading.
                    window.requestAnimationFrame(() => section?.scrollIntoView({ block: "start", behavior: "instant" }));
                  }
                }}
                aria-expanded={isSearching || Boolean(expandedFeatureGroups[group.key])}
                className="flex w-full min-w-0 items-center gap-2 text-left sm:w-auto sm:flex-1"
              >
                <ChevronDown
                  className={cn(
                    "h-4 w-4 shrink-0 text-[#8a8a8a] transition",
                    !(isSearching || expandedFeatureGroups[group.key]) && "-rotate-90"
                  )}
                  aria-hidden
                />
                <h3 className="font-heading text-[18px] font-semibold text-[#202224]">
                  {group.label}
                </h3>
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFeatureSelection(group.features.map((feature) => feature.id), "add")}
                  className="rounded-full border border-[#d8e3ff] bg-white px-3 py-1.5 text-[12px] font-semibold text-primary transition hover:bg-brand-tint"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() => setFeatureSelection(group.features.map((feature) => feature.id), "remove")}
                  className="rounded-full border border-[#d9d9d9] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#5d6678] transition hover:border-primary hover:text-primary"
                >
                  Clear group
                </button>
                <div className="rounded-full bg-brand-tint px-3 py-1.5 text-[12px] font-semibold text-primary">
                  {group.features.filter((item) => selectedFeatureIdSet.has(item.id)).length} selected
                </div>
              </div>
            </div>

            {isSearching || expandedFeatureGroups[group.key] ? (
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {group.features.map((feature) => {
                const selected = selectedFeatureIdSet.has(feature.id);
                return (
                  <label
                    key={feature.id}
                    className={`flex items-start gap-3 rounded-[10px] border px-3 py-2.5 text-[13px] transition ${
                      selected
                        ? "border-primary bg-brand-tint"
                        : "border-[#ededed] bg-white hover:border-[#cfdaf7] hover:bg-[#fafcff]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleFeature(feature.id)}
                      className="mt-1 h-4 w-4 rounded border-[#c8c8c8]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-[#202224]">{feature.label}</p>
                    </div>
                  </label>
                );
              })}
            </div>
            ) : null}
          </section>
        ))}
      </div>
    </div>
  );
}
