"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CircleCheck,
  Facebook,
  FileSpreadsheet,
  Globe,
  Instagram,
  type LucideIcon,
} from "lucide-react";
import {
  SellerPageHeader,
  SellerStatusPill,
  sellerLabelClass,
  sellerPrimaryButtonClass,
  sellerInputClass,
  sellerSelectClass,
  sellerSurfaceClass,
} from "@/components/dashboard/seller-dashboard-ui";
import { beginCsvImport, beginWebsiteImport } from "@/lib/actions/website-import";
import { CSV_COLUMNS, MAX_CSV_BYTES, readCsv } from "@/lib/import/inventory-csv";
import type { SocialImportProvider } from "@/lib/import/meta-inventory";
import type { DealerImportRun } from "@/lib/data/dealer-import-runs";
import { cn } from "@/lib/utils";

const cardClass = cn(sellerSurfaceClass, "p-6");

function SourceIcon({ icon: Icon, muted = false }: { icon: LucideIcon; muted?: boolean }) {
  return (
    <span
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-[10px]",
        muted ? "bg-[#f0f1f5] text-[#475467]" : "bg-brand-tint text-brand-hover"
      )}
    >
      <Icon className="size-5" aria-hidden="true" />
    </span>
  );
}

function SocialSource({ icon, title, body, href }: { icon: LucideIcon; title: string; body: string; href?: string }) {
  return (
    <section className={cn(sellerSurfaceClass, "flex items-center gap-3.5 p-5")}>
      <SourceIcon icon={icon} muted={!href} />
      <div className="min-w-0 flex-1">
        <h2 className="text-[16px] font-semibold text-[#14213d]">{title}</h2>
        <p className="mt-1 text-[13px] leading-5 text-[#626270]">{body}</p>
      </div>
      {href ? <Link href={href} className={cn(sellerPrimaryButtonClass, "shrink-0")}>Choose posts</Link>
        : <SellerStatusPill label="Coming soon" />}
    </section>
  );
}

const csvHeaderAliases: Record<string, string> = {
  stock_number: "stock_id", stock_no: "stock_id", asking_price: "price",
  fuel_type: "fuel", gearbox: "transmission", photos: "photo_urls",
};

function CsvImportForm() {
  const [state, action, pending] = React.useActionState(beginCsvImport, { error: null });
  const [headers, setHeaders] = React.useState<string[]>([]);
  const [mapping, setMapping] = React.useState<Record<string, number>>({});
  const [fileError, setFileError] = React.useState("");
  const fileInput = React.useRef<HTMLInputElement>(null);

  async function chooseFile(file: File | undefined) {
    setHeaders([]);
    setFileError("");
    if (!file) return;
    try {
      if (file.size > MAX_CSV_BYTES) throw new Error("Choose a CSV file up to 500 KB.");
      const [header] = readCsv(await file.text());
      if (fileInput.current?.files?.[0] !== file) return;
      if (!header?.length) throw new Error("The CSV has no column headings.");
      const detected: Record<string, number> = {};
      const names = new Set<string>(CSV_COLUMNS);
      header.forEach((label, index) => {
        const slug = label.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/_$/, "");
        const field = csvHeaderAliases[slug] ?? slug;
        if (names.has(field) && detected[field] === undefined) detected[field] = index;
      });
      let saved: Record<string, number> = {};
      try {
        saved = JSON.parse(localStorage.getItem("dealer-import-csv:" + JSON.stringify(header)) ?? "{}");
      } catch { /* Column detection still works when browser storage is unavailable. */ }
      setHeaders(header);
      setMapping({ ...detected, ...saved });
    } catch (error) {
      setFileError((error as Error).message);
    }
  }

  return (
    <form action={action} className="space-y-3" onSubmit={() => {
      try {
        localStorage.setItem("dealer-import-csv:" + JSON.stringify(headers), JSON.stringify(mapping));
      } catch { /* The preview does not depend on browser storage. */ }
    }}>
      <label className="block text-sm font-medium">
        Select CSV file
        <input ref={fileInput} required name="csv" type="file" accept=".csv,text/csv" className="mt-2 block w-full text-sm" onChange={(event) => {
          void chooseFile(event.currentTarget.files?.[0]);
        }} />
      </label>
      {fileError || state.error ? <p role="alert" className="text-sm text-red-700">{fileError || state.error}</p> : null}
      {headers.length ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            {CSV_COLUMNS.map((field) => (
              <label key={field} className="text-sm capitalize">
                {field.replaceAll("_", " ")}
                <select className={cn(sellerSelectClass, "mt-1 block appearance-auto pr-2")} value={mapping[field] ?? ""} onChange={(event) => {
                  const value = event.currentTarget.value;
                  setMapping((old) => {
                    const next = { ...old };
                    if (value) next[field] = Number(value);
                    else delete next[field];
                    return next;
                  });
                }}>
                  <option value="">Choose a column</option>
                  {headers.map((label, index) => <option key={index} value={index}>{label || `Column ${index + 1}`}</option>)}
                </select>
              </label>
            ))}
          </div>
          <input type="hidden" name="columns" value={JSON.stringify(mapping)} />
          <button type="submit" disabled={pending} className={sellerPrimaryButtonClass}>{pending ? "Reading CSV…" : "Review CSV"}</button>
        </>
      ) : null}
    </form>
  );
}

type HistoryEntry = Pick<DealerImportRun, "id" | "source" | "source_label" | "state" | "started_at" | "finished_at">;

export function ImportCars({ website, history, socialSources }: {
  website: string | null; history: HistoryEntry[]; socialSources: SocialImportProvider[];
}) {
  const [state, formAction, pending] = React.useActionState(beginWebsiteImport, { error: null });

  return (
    <div className="space-y-7">
      <Link
        href="/dashboard/listings"
        className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[#475467] hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Listings
      </Link>

      <SellerPageHeader
        title="Import your cars"
        description="Bring your stock in from where it already lives. You review every car before anything is added."
      />

      <div className="grid gap-5 lg:grid-cols-2">
        <section className={cn(cardClass, "space-y-4")}>
          <div className="flex items-center gap-3">
            <SourceIcon icon={Globe} />
            <h2 className="text-[18px] font-semibold text-[#14213d]">From your website</h2>
          </div>
          <p className="text-[14px] leading-[22px] text-[#626270]">
            We read the car pages on your site so you can check their details and photos.
          </p>
          {website ? (
            <form action={formAction}>
              <p className={sellerLabelClass}>Your website</p>
              <div className="flex flex-col gap-3 sm:flex-row">
                <p className={cn(sellerInputClass, "flex min-w-0 flex-1 items-center bg-[#f8f8f8]")}>
                  <span className="truncate">{website}</span>
                </p>
                <button type="submit" disabled={pending} className={cn(sellerPrimaryButtonClass, "shrink-0 whitespace-nowrap")}>
                  {pending ? "Looking at your site…" : "Read my website"}
                </button>
              </div>
              <p className="mt-2 text-[12px] leading-[18px] text-[#626270]">
                This is the website on your dealership profile.{" "}
                <Link href="/dashboard/profile" className="font-semibold text-primary hover:underline">
                  Change it in your profile
                </Link>
              </p>
            </form>
          ) : (
            <div className="rounded-[12px] border border-[#f3d7a4] bg-[#fff7e8] px-4 py-3 text-[13px] leading-5 text-[#8a4908]">
              <p>We import only from the website saved on your dealership profile, and yours has none yet.</p>
              <Link href="/dashboard/profile" className="mt-1 inline-flex font-semibold underline">
                Add your website
              </Link>
            </div>
          )}
          {state.error && !pending ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
          <p className="text-[12px] leading-[18px] text-[#626270]">
            We read about one page a second, like a polite visitor, and only pages on your own site.
          </p>
        </section>

        <section className={cn(cardClass, "flex flex-col gap-4")}>
          <div className="flex items-center gap-3">
            <SourceIcon icon={FileSpreadsheet} />
            <h2 className="text-[18px] font-semibold text-[#14213d]">From a spreadsheet (CSV)</h2>
          </div>
          <p className="text-[14px] leading-[22px] text-[#626270]">
            Upload a spreadsheet of your cars, match its columns to ours, and add them all at once.
          </p>
          <CsvImportForm />
        </section>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <SocialSource
          icon={Facebook}
          title="From Facebook"
          body="Choose vehicle posts from a Page you manage."
          href={socialSources.includes("facebook") ? "/dashboard/listings/import/social/facebook" : undefined}
        />
        <SocialSource
          icon={Instagram}
          title="From Instagram"
          body="Choose vehicle posts from your professional account."
          href={socialSources.includes("instagram") ? "/dashboard/listings/import/social/instagram" : undefined}
        />
      </div>

      {history.length ? (
        <section className={cardClass}>
          <h2 className="text-base font-semibold">Past imports</h2>
          <ul className="mt-3 divide-y divide-[#ededed]">
            {history.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 py-3 text-sm">
                <Link href={`/dashboard/listings/import?run=${item.id}`} className="font-medium text-primary hover:underline">
                  {item.source_label}
                </Link>
                <span>{item.state === "reading" ? "Resume scan" : item.state === "partial" ? "Partial scan" : "Ready to review"}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="flex items-center gap-2.5 rounded-[12px] border border-brand-muted-border bg-brand-tint px-4 py-3.5 text-[14px] font-medium text-brand-hover">
        <CircleCheck className="size-[18px] shrink-0" aria-hidden="true" />
        <p>Review each vehicle before saving a draft. Website scans do not change availability on your existing listings.</p>
      </div>
    </div>
  );
}
