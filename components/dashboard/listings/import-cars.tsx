"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CircleAlert,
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
} from "@/components/dashboard/seller-dashboard-ui";
import { findDealerCarPages, type FindCarPagesState } from "@/lib/actions/website-import";
import { cn } from "@/lib/utils";

const cardClass = "rounded-[16px] border border-border bg-white p-6";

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

function WebsiteResult({ state }: { state: FindCarPagesState }) {
  if (state.status === "idle") return null;

  if (state.status === "found") {
    return (
      <div role="status" className="flex gap-2.5 rounded-[12px] border border-[#bfe6cf] bg-[#eaf8ef] px-4 py-3 text-[13px] leading-5 text-[#087846]">
        <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          <span className="font-semibold">
            We found up to {state.carPages} car {state.carPages === 1 ? "page" : "pages"} on {state.site}.
          </span>{" "}
          The exact number is known once each page is read. Reading and reviewing them is the next step we are building, so nothing has been added to your listings.
        </p>
      </div>
    );
  }

  return (
    <div role="alert" className="flex gap-2.5 rounded-[12px] border border-[#f3d7a4] bg-[#fff7e8] px-4 py-3 text-[13px] leading-5 text-[#8a4908]">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p>
        {state.status === "none"
          ? `We could not find car pages on ${state.site}. You can still add cars one at a time, or ask our team to take a look.`
          : state.message}
      </p>
    </div>
  );
}

function ComingSoonSource({ icon, title, body }: { icon: LucideIcon; title: string; body: string }) {
  return (
    <section className="flex items-center gap-3.5 rounded-[16px] border border-border bg-white p-5">
      <SourceIcon icon={icon} muted />
      <div className="min-w-0 flex-1">
        <h2 className="text-[16px] font-semibold text-[#14213d]">{title}</h2>
        <p className="mt-1 text-[13px] leading-5 text-[#626270]">{body}</p>
      </div>
      <SellerStatusPill label="Coming soon" />
    </section>
  );
}

export function ImportCars({ website }: { website: string | null }) {
  const [state, formAction, pending] = React.useActionState(findDealerCarPages, { status: "idle" });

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
            We read the car pages on your site, draft each car, and check its photos.
          </p>
          {website ? (
            <form action={formAction}>
              <p className={sellerLabelClass}>Your website</p>
              <div className="flex flex-col gap-3 sm:flex-row">
                <p className="flex h-12 min-w-0 flex-1 items-center rounded-[14px] border border-[#e7e7e7] bg-[#f8f8f8] px-4 text-[14px] text-[#212121]">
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
          <WebsiteResult state={pending ? { status: "idle" } : state} />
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
          <div className="mt-auto">
            <SellerStatusPill label="Coming soon" />
          </div>
        </section>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <ComingSoonSource
          icon={Facebook}
          title="From Facebook"
          body="Connect your Page and we draft a car from each post."
        />
        <ComingSoonSource
          icon={Instagram}
          title="From Instagram"
          body="Connect your account and we draft a car from each post."
        />
      </div>

      <div className="flex items-center gap-2.5 rounded-[12px] border border-brand-muted-border bg-brand-tint px-4 py-3.5 text-[14px] font-medium text-brand-hover">
        <CircleCheck className="size-[18px] shrink-0" aria-hidden="true" />
        <p>Nothing is published until you approve it. Imported cars arrive as drafts only you can see.</p>
      </div>
    </div>
  );
}
