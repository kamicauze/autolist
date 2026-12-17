"use client";

import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, List } from "lucide-react";
import {
  SellerPageHeader,
  sellerGhostButtonClass,
  sellerInputClass,
  sellerPrimaryButtonClass,
  sellerSelectClass,
  sellerSurfaceClass,
  sellerTextareaClass,
} from "@/components/dashboard/seller-dashboard-ui";
import { cn } from "@/lib/utils";
import { buildDashboardPaginationItems, paginateDashboardItems } from "@/lib/utils/dashboard-listing-pagination";
import { finalizeListingImageUploads } from "@/lib/actions/listings";
import { advanceWebsiteImport, copyImportPhotos, saveImportedDraft } from "@/lib/actions/website-import";
import type { DealerImportRun } from "@/lib/data/dealer-import-runs";
import { isNonVehiclePage, MAX_SOURCE_PHOTOS, type ReviewVehicle } from "@/lib/import/inventory-review";
import type { ListingMediaUploadReference } from "@/lib/listing-media-upload";

type ExistingListing = { id: string; make: string; model: string; year: number; price: number; status: string };
type FeatureOption = { id: string; label: string };
const outcomeLabels: Record<ReviewVehicle["outcome"], string> = {
  ready: "Ready to review",
  needs_details: "Needs details",
  set_aside: "Set aside",
  duplicate: "Duplicate in this batch",
  draft: "Draft saved",
  linked: "Linked to an existing listing",
};

function ScanProgress({ runId, processed, total }: { runId: string; processed: number; total: number }) {
  const router = useRouter();
  const [count, setCount] = useState(processed);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;

    async function scan() {
      try {
        while (!cancelled) {
          const result = await advanceWebsiteImport(runId);
          if (cancelled) return;
          if (result.error || result.count == null) {
            setError(result.error ?? "Scan paused. Resume to try again.");
            return;
          }
          setCount(result.count);
          if (result.done) {
            router.refresh();
            return;
          }
        }
      } catch {
        if (!cancelled) setError("Scan paused. Resume to try again.");
      }
    }

    void scan();
    return () => { cancelled = true; };
  }, [attempt, router, runId]);

  return (
    <div className={cn(sellerSurfaceClass, "space-y-3 p-6")}>
      <p role="status">Read {count} of {total} pages</p>
      <progress className="w-full accent-primary" aria-label="Website scan progress" max={total} value={count} />
      <p className="text-sm text-muted-foreground">You can resume this run from Past imports if you leave.</p>
      {error ? (
        <div>
          <p role="alert" className="text-sm text-red-700">{error}</p>
          <button className={sellerPrimaryButtonClass} onClick={() => { setError(""); setAttempt((value) => value + 1); }}>Resume scan</button>
        </div>
      ) : null}
    </div>
  );
}

function ImportPhotos({ runId, row, listingId, autoStart }: {
  runId: string; row: ReviewVehicle; listingId: string; autoStart: boolean;
}) {
  const router = useRouter();
  const started = useRef(false);
  const mounted = useRef(true);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const editor = `/dashboard/listings/${listingId}/edit`;

  const addPhotos = useCallback(async () => {
    setError("");
    setProgress("Adding photos to your draft…");
    try {
      const uploads: ListingMediaUploadReference[] = [];
      for (let offset: number | null = 0; offset !== null;) {
        const result = await copyImportPhotos(runId, row.key, offset);
        if ("error" in result) throw new Error(result.error);
        uploads.push(...result.uploads);
        setProgress(`Copied ${uploads.length} photos…`);
        offset = result.next;
      }
      if (uploads.length < 3) {
        throw new Error(`We could copy only ${uploads.length} of ${row.photos.length} photos, and a listing needs at least 3. Add your photos in the listing editor.`);
      }
      setProgress(`Preparing ${uploads.length} photos…`);
      const result = await finalizeListingImageUploads(listingId, uploads, `${row.make} ${row.model}`.trim());
      if ("error" in result) throw new Error(result.error);
      if (mounted.current) router.push(editor);
    } catch (cause) {
      setProgress("");
      setError(cause instanceof Error ? cause.message : "We could not add these photos. Try again.");
    }
  }, [editor, listingId, router, row, runId]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!autoStart || started.current) return;
    started.current = true;
    void addPhotos();
  }, [addPhotos, autoStart]);

  return (
    <div className="space-y-3">
      {progress ? <p role="status" className="text-sm text-muted-foreground">Draft saved. {progress} Keep this page open.</p> : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Link href={editor} className={sellerPrimaryButtonClass}>Open listing editor</Link>
        {row.outcome === "draft" && row.photos.length && !progress ? (
          <button type="button" className={sellerGhostButtonClass} onClick={() => void addPhotos()}>
            {error ? "Try photos again" : "Add source photos to draft"}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function matchesListing(row: ReviewVehicle, listing: ExistingListing) {
  return row.make.trim().toLowerCase() === listing.make.toLowerCase() &&
    row.model.trim().toLowerCase() === listing.model.toLowerCase() &&
    Number(row.year) === listing.year &&
    Math.abs(Number(row.price) - listing.price) <= Number(row.price) * 0.01;
}

function sourcePhotos(row: ReviewVehicle) {
  return row.photos.filter((url) => /^https:\/\/[^\s]+$/i.test(url));
}

type ListView = "all" | "pages";
const LIST_VIEW_KEY = "dealer-import-list-view";
const VEHICLES_PER_PAGE = 10;
const pageButtonClass = "flex size-11 items-center justify-center rounded-[10px] border border-[#ededed] bg-white text-sm font-medium hover:border-primary/40 disabled:cursor-not-allowed disabled:opacity-40 aria-[current=page]:border-primary aria-[current=page]:bg-primary aria-[current=page]:text-white";

function VehicleList({ rows, selectedKey, onSelect }: {
  rows: ReviewVehicle[]; selectedKey?: string; onSelect: (key: string) => void;
}) {
  const [view, setView] = useState<ListView>("all");
  // Until a page is picked, show the one holding the open car.
  const [page, setPage] = useState<number | null>(null);

  useEffect(() => {
    try {
      if (localStorage.getItem(LIST_VIEW_KEY) === "pages") setView("pages");
    } catch {
      // Storage can be blocked; the full list still works.
    }
  }, []);

  function changeView(next: ListView) {
    setView(next);
    setPage(null);
    try {
      localStorage.setItem(LIST_VIEW_KEY, next);
    } catch {
      // The choice still applies to this visit.
    }
  }

  const paged = view === "pages" && rows.length > VEHICLES_PER_PAGE;
  const selectedPage = Math.floor(rows.findIndex((item) => item.key === selectedKey) / VEHICLES_PER_PAGE) + 1;
  const { items, currentPage, totalPages } = paginateDashboardItems(rows, page ?? selectedPage, VEHICLES_PER_PAGE);

  return (
    <div className="min-w-0 space-y-3">
      {rows.length > VEHICLES_PER_PAGE ? (
        <div role="group" aria-label="List view" className="inline-flex items-center gap-1 rounded-[12px] border border-[#e1e5ea] bg-[#f5f7fa] p-1">
          {([["all", "Full list", List], ["pages", "Pages", BookOpen]] as const).map(([value, label, Icon]) => (
            <button key={value} type="button" aria-pressed={view === value} onClick={() => changeView(value)}
              className="inline-flex h-10 items-center gap-2 rounded-[9px] px-4 text-sm font-semibold text-[#667085] transition hover:text-[#24272c] aria-pressed:bg-white aria-pressed:text-primary aria-pressed:shadow-[0_2px_8px_rgba(15,23,42,0.1)]">
              <Icon aria-hidden className="size-4" /> {label}
            </button>
          ))}
        </div>
      ) : null}
      <ul aria-label="Imported vehicles" className={cn(sellerSurfaceClass, "divide-y divide-[#ededed] overflow-hidden", !paged && "max-h-[65vh] overflow-y-auto")}>
        {(paged ? items : rows).map((item) => {
          const photo = sourcePhotos(item)[0];
          return (
            <li key={item.key}>
              <button aria-pressed={item.key === selectedKey} type="button" onClick={() => onSelect(item.key)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted aria-pressed:bg-brand-tint">
                <span className="h-16 w-24 shrink-0 overflow-hidden rounded-lg bg-[url('/placeholder-car.jpg')] bg-cover bg-center">
                  {photo ? (
                    // eslint-disable-next-line @next/next/no-img-element -- Preview source photos without proxying them.
                    <img src={photo} alt="" width={96} height={64} className="h-full w-full object-cover" loading="lazy" referrerPolicy="no-referrer"
                      onError={(event) => { event.currentTarget.hidden = true; }} />
                  ) : null}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{item.title}</span>
                  <span className="block text-xs text-muted-foreground">{outcomeLabels[item.outcome]}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {paged ? (
        <nav aria-label="Imported vehicle pages" className="flex flex-wrap justify-center gap-2">
          <button type="button" aria-label="Previous page" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)} className={pageButtonClass}>&lt;</button>
          {buildDashboardPaginationItems(currentPage, totalPages).map((item, index) => item === "ellipsis" ? (
            <span key={`ellipsis-${index}`} className="flex h-11 w-6 items-center justify-center text-muted-foreground">…</span>
          ) : (
            <button key={item} type="button" aria-label={`Page ${item}`} aria-current={item === currentPage ? "page" : undefined}
              onClick={() => setPage(item)} className={pageButtonClass}>{item}</button>
          ))}
          <button type="button" aria-label="Next page" disabled={currentPage === totalPages} onClick={() => setPage(currentPage + 1)} className={pageButtonClass}>&gt;</button>
        </nav>
      ) : null}
    </div>
  );
}

function ReviewEditor({ runId, row, matches, featureOptions, socialSource, onSave }: {
  runId: string;
  row: ReviewVehicle;
  matches: ExistingListing[];
  featureOptions: FeatureOption[];
  socialSource: boolean;
  onSave: () => void;
}) {
  const [result, action, pending] = useActionState(saveImportedDraft.bind(null, runId, row.key), { error: null });
  const disabled = row.outcome === "set_aside" || row.outcome === "duplicate" || !row.stockId;
  const fields = [
    { key: "make", label: "Make" }, { key: "model", label: "Model" },
    { key: "year", label: "Year" }, { key: "price", label: "Asking price (KSh)" },
    { key: "mileage", label: "Mileage (km)" }, { key: "fuel", label: "Fuel" },
    { key: "transmission", label: "Transmission" },
  ] as const;

  return (
    <section aria-labelledby="review-vehicle-title" className={cn(sellerSurfaceClass, "space-y-4 p-5")}>
      <div>
        <h2 id="review-vehicle-title" className="text-xl font-semibold">{row.title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {outcomeLabels[row.outcome]}{row.stockId ? ` · ${socialSource ? "Post" : "Stock"} ${row.stockId}` : ""}
        </p>
        {row.url ? <a className="text-sm font-medium text-primary underline" href={row.url} target="_blank" rel="noreferrer">Open source listing</a> : null}
      </div>
      {row.notes.length ? (
        <ul className="list-disc space-y-1 rounded-lg bg-amber-50 py-3 pl-8 pr-3 text-sm text-amber-950">
          {row.notes.map((note, index) => <li key={index}>{note}</li>)}
        </ul>
      ) : null}
      {row.photos.length ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Source photos ({row.photos.length})</h3>
          <div className="flex gap-2 overflow-x-auto pb-2">
            {sourcePhotos(row).map((url, index) => (
              <a key={url} href={url} target="_blank" rel="noreferrer" aria-label={`Open source photo ${index + 1}`}
                className="shrink-0 rounded-[14px] border border-[#ededed] p-1 text-sm text-primary">
                {/* eslint-disable-next-line @next/next/no-img-element -- Preview source photos without proxying them. */}
                <img src={url} alt={`Source photo ${index + 1}`} width={110} height={75}
                  className="h-[75px] w-[110px] rounded object-cover" loading="lazy" referrerPolicy="no-referrer" />
              </a>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{row.photos.length > MAX_SOURCE_PHOTOS ? `The first ${MAX_SOURCE_PHOTOS} photos` : "These photos"} are added when you save the draft. Check them in the listing editor before submitting.</p>
        </div>
      ) : null}
      {row.listingId ? (
        <ImportPhotos runId={runId} row={row} listingId={row.listingId} autoStart={result.savedListingId === row.listingId} />
      ) : !disabled && (
        <form action={action} onSubmit={onSave} className="space-y-4">
          {matches.length ? (
            <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm">
              <p>Possible duplicate. Open the matching listing to check it, then link it here if it’s the same car.</p>
              {matches.map((listing) => (
                <div className="flex items-center gap-3" key={listing.id}>
                  <Link href={`/dashboard/listings/${listing.id}/edit`} target="_blank" className="underline">
                    {listing.year} {listing.make} {listing.model} · KSh {Number(listing.price).toLocaleString()}
                  </Link>
                  <button type="submit" name="linkListing" value={listing.id} formNoValidate disabled={pending}
                    className={cn(sellerGhostButtonClass, "px-3 py-2 disabled:opacity-50")}>Link this listing</button>
                </div>
              ))}
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(({ key, label }) => (
              <label key={key} className="text-sm font-medium">
                {label}
                <input name={key} defaultValue={row[key]} className={cn(sellerInputClass, "mt-1 block")}
                  required={["make", "model", "year", "price"].includes(key)} />
              </label>
            ))}
            <label className="text-sm font-medium">
              Condition
              <select name="condition" defaultValue={row.condition} className={cn(sellerSelectClass, "mt-1 block appearance-auto pr-2")}>
                <option value="">Confirm in the editor</option>
                <option value="new">Brand new</option>
                <option value="locally_used">Locally used</option>
                <option value="foreign_used">Foreign used</option>
              </select>
            </label>
          </div>
          <label className="block text-sm font-medium">Description
            <textarea name="description" defaultValue={row.description} maxLength={800} className={cn(sellerTextareaClass, "mt-1 block min-h-[100px]")} rows={3} />
          </label>
          {row.unconfirmedFeatures.length ? (
            <p className="text-sm text-amber-900">Confirm these source features in the listing editor: {row.unconfirmedFeatures.join(", ")}.</p>
          ) : null}
          <fieldset>
            <legend className="text-sm font-medium">Matched features</legend>
            {row.features.length ? (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {featureOptions.filter((option) => row.features.includes(option.id)).map((option) => (
                  <label className="flex items-center gap-2 text-sm" key={option.id}>
                    <input name="features" value={option.id} type="checkbox" defaultChecked /> {option.label}
                  </label>
                ))}
              </div>
            ) : <p className="mt-2 text-sm text-muted-foreground">Choose features in the listing editor.</p>}
          </fieldset>
          {result.error ? <p role="alert" className="text-sm text-red-700">{result.error}</p> : null}
          <button type="submit" className={sellerPrimaryButtonClass} disabled={pending || matches.length > 0}>
            {pending ? "Saving…" : "Save draft and open editor"}
          </button>
          <button type="submit" name="decision" value="skip" formNoValidate disabled={pending}
            className={cn(sellerGhostButtonClass, "ml-2 disabled:opacity-50")}>Skip vehicle</button>
        </form>
      )}
    </section>
  );
}

export function ImportReview({ runId, source, sourceLabel, state, rows, processed, total, inventory, featureOptions }: {
  runId: string;
  source: DealerImportRun["source"];
  sourceLabel: string;
  state: DealerImportRun["state"];
  rows: ReviewVehicle[];
  processed: number;
  total: number;
  inventory: ExistingListing[];
  featureOptions: FeatureOption[];
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const cars = rows.filter((item) => !isNonVehiclePage(item));
  const hiddenPages = rows.length - cars.length;
  const row = cars.find((candidate) => candidate.key === selected) ??
    cars.find((candidate) => candidate.outcome === "ready" || candidate.outcome === "needs_details") ?? cars[0];
  return (
    <div className="space-y-5">
      <Link href="/dashboard/listings/import" className="text-sm font-medium text-primary underline">Back to imports</Link>
      <SellerPageHeader title={state === "reading" ? "Reading your website" : "Review imported cars"} description={sourceLabel} />
      {state === "reading" ? (
        <ScanProgress key={runId} runId={runId} processed={processed} total={total} />
      ) : (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            {cars.filter((item) => item.outcome === "ready").length} ready · {cars.filter((item) => item.outcome === "needs_details").length} need details · {cars.length} results
            {hiddenPages ? ` · ${hiddenPages} ${hiddenPages === 1 ? "page wasn’t a car" : "pages weren’t cars"}` : ""}
            {state === "partial" ? " · Some pages could not be read" : ""}
          </p>
          {row ? <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <VehicleList rows={cars} selectedKey={row.key} onSelect={setSelected} />
            <ReviewEditor key={row.key} runId={runId} row={row} matches={inventory.filter((listing) => matchesListing(row, listing))}
              featureOptions={featureOptions} socialSource={source === "facebook" || source === "instagram"}
              // Stay on this car while its photos are added, instead of jumping to the next one.
              onSave={() => setSelected(row.key)} />
          </div> : null}
        </>
      )}
    </div>
  );
}
