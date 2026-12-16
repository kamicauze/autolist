"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Loader2, PackageOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Illustration3D } from "@/components/ui/icon-3d";
import { WizardShell } from "@/components/seller/wizard-shell";
import { LISTING_STATUS_META, LISTING_WIZARD_STEPS } from "@/lib/constants/marketplace";
import type { Listing } from "@/lib/types/listing";
import { formatKES, MIN_TOTAL_IMAGES, WIZARD_STEP, WizardProvider, useWizard, type AssignableSalesRep } from "./wizard-context";
import { StepBasicInfo } from "./step-basic-info";
import { StepCategory } from "./step-category";
import { StepDescription } from "./step-description";
import { StepFeatures } from "./step-features";
import { StepMedia } from "./step-media";
import { StepPriceIntelligence } from "./step-price-intelligence";
import { StepReview } from "./step-review";
import { StepVehicleDetails } from "./step-vehicle-details";

function StepVehicleAndPrice({ googleMapsApiKey }: { googleMapsApiKey: string }) {
  const { draft } = useWizard();
  return (
    <div className="space-y-6">
      <StepCategory />
      {draft.category ? (
        <>
          <StepVehicleDetails />
          <StepBasicInfo googleMapsApiKey={googleMapsApiKey} />
          {Number(draft.priceKes.replace(/,/g, "")) > 0 ? <StepPriceIntelligence /> : null}
        </>
      ) : null}
    </div>
  );
}

function StepFeaturesAndDescription() {
  return (
    <div className="space-y-6">
      <StepFeatures />
      <StepDescription />
    </div>
  );
}

type ListingWizardMode = "seller" | "admin";

function WizardContent({
  googleMapsApiKey,
  mode,
}: {
  googleMapsApiKey: string;
  mode: ListingWizardMode;
}) {
  const {
    isEditing,
    isUnfinished,
    draftSaved,
    isSavingDraft,
    draftSaveFailed,
    galleryFiles,
    isDealerSeller,
    savedDraft,
    draftReady,
    resumeSavedDraft,
    editingListingId,
    activeStep,
    submitted,
    autoApproved,
    isSubmitting,
    submissionStatus,
    submitError,
    submitIssues,
    stepCompletion,
    draft,
    videoFile,
    packageAccess,
    isLoadingPackageAccess,
    packageAccessError,
    resetDraft,
    handleContinue,
    handleSaveDraft,
    handleBack,
    goToStep,
    validationAttempt,
  } = useWizard();

  const isLastStep = activeStep === LISTING_WIZARD_STEPS.length - 1;
  const conflict = submitError ? submitIssues[0]?.conflict : undefined;
  const isAdminMode = mode === "admin";

  const errorRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const successRef = useRef<HTMLElement>(null);
  const previousStepRef = useRef(activeStep);
  useEffect(() => {
    if (previousStepRef.current !== activeStep) {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      previousStepRef.current = activeStep;
    }
  }, [activeStep]);

  useEffect(() => {
    if (submitError) {
      errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [submitError]);

  useEffect(() => {
    if (submitted) {
      successRef.current?.scrollIntoView({ behavior: "instant", block: "start" });
      successRef.current?.focus({ preventScroll: true });
    }
  }, [submitted]);

  useEffect(() => {
    if (!validationAttempt) return;
    const frame = window.requestAnimationFrame(() => {
      const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-validation-error="true"]');
      if (!invalid) return;
      const control = invalid.matches("input, select, textarea, button") ? invalid :
        Array.from(invalid.querySelectorAll<HTMLElement>("input, select, textarea, button"))
          .find((element) => !element.matches(":disabled") && element.getClientRects().length > 0);
      const target = control ?? invalid;
      target.focus({ preventScroll: true });
      target.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "center",
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [validationAttempt]);

  const footerMeta =
      activeStep === WIZARD_STEP.features
      ? `${draft.selectedFeatureIds.length} features selected`
      : activeStep === WIZARD_STEP.media
        ? `${(draft.coverImageName ? 1 : 0) + draft.galleryImageNames.length + draft.documentNames.length + (videoFile || draft.videoUrl ? 1 : 0)} media files added`
        : `Step ${activeStep + 1} of ${LISTING_WIZARD_STEPS.length}`;

  const packageBanner = isAdminMode
    ? null
    : isEditing
    ? null
    : isLoadingPackageAccess
      ? {
          title: "Checking your dealer plan",
          description:
            "Loading membership and listing-usage details. Dealer plans do not block listing submission during the pilot.",
          buttonLabel: "Checking...",
          buttonHref: "/dashboard/membership",
          buttonDisabled: true,
          wrapperClass: "border border-brand-muted-border bg-brand-soft-surface",
          iconTone: "primary" as const,
          buttonClass: "bg-primary text-white",
        }
      : packageAccessError
        ? {
            title: "Package access unavailable",
            description: packageAccessError,
            buttonLabel: "Open Membership",
            buttonHref: "/dashboard/membership",
            buttonDisabled: false,
            wrapperClass: "border border-[#ffe2b8] bg-[#fff7ed]",
            iconTone: "warning" as const,
            buttonClass: "bg-[#ea580c] text-white hover:bg-[#c2410c]",
          }
        : !packageAccess?.hasActivePlan
          ? {
              title: "No active dealer plan",
              description:
                "You can still finish and submit this listing during the dealer pilot. View the available plans when you are ready to manage membership and billing.",
              buttonLabel: "View Plans",
              buttonHref: "/dashboard/membership",
              buttonDisabled: false,
              wrapperClass: "border border-brand-muted-border bg-brand-soft-surface",
              iconTone: "primary" as const,
              buttonClass: "bg-primary text-white hover:bg-brand-hover",
            }
          : !packageAccess.canCreateListing
            ? {
                title: `${packageAccess.currentPlan?.name || "Current"} plan allowance used`,
                description:
                  packageAccess.listingLimit === null
                    ? "Review your membership details. Listing submission remains open during the dealer pilot."
                    : `${packageAccess.usedListings} of ${packageAccess.listingLimit} listing slots are currently recorded. Pilot submissions remain open; review the plan before limits are enforced.`,
                buttonLabel: "Review Plans",
                buttonHref: "/dashboard/membership",
                buttonDisabled: false,
                wrapperClass: "border border-[#ffe2b8] bg-[#fff7ed]",
                iconTone: "warning" as const,
                buttonClass: "bg-[#ea580c] text-white hover:bg-[#c2410c]",
              }
            : {
                title: `${packageAccess.currentPlan?.name || "Seller"} package active`,
                description:
                  packageAccess.remainingListings === null
                    ? "Unlimited listing capacity is recorded on this account. Finish the steps below and submit when ready."
                    : `${packageAccess.remainingListings} listing slot${packageAccess.remainingListings === 1 ? "" : "s"} remaining on this plan. Pilot submissions remain open while you finish the steps below.`,
                buttonLabel: "Manage Package",
                buttonHref: "/dashboard/membership",
                buttonDisabled: false,
                wrapperClass: "border border-brand-muted-border bg-brand-soft-surface",
                iconTone: "primary" as const,
                buttonClass: "bg-primary text-white hover:bg-brand-hover",
              };

  if (!draftReady) {
    return <p role="status" className="p-6 text-sm text-gray-600">Loading listing form...</p>;
  }

  if (savedDraft) {
    return (
      <section className="rounded-[20px] border border-gray-200 bg-white p-6 sm:p-8">
        <h2 className="text-2xl font-semibold text-gray-950">You have an unfinished listing</h2>
        <p className="mt-3 text-sm leading-6 text-gray-600">
          {savedDraft.title || "Your saved vehicle details"}. Continue this draft or start a new listing.
          Photos selected before closing the page may need to be selected again.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={resumeSavedDraft}>Continue draft</Button>
          <Button variant="outline" onClick={resetDraft}>Start a new listing</Button>
        </div>
        <p className="mt-3 text-xs text-gray-500">Starting a new listing clears this browser form. Any vehicle draft already saved to your account remains in My Listings.</p>
      </section>
    );
  }

  if (submitted) {
    const secondaryLinkClassName = "inline-flex h-12 items-center justify-center rounded-[14px] border border-[#d9d9d9] bg-white px-5 text-[14px] font-semibold text-[#202224] transition hover:border-primary hover:text-primary";
    return (
      <section ref={successRef} tabIndex={-1} aria-label="Listing confirmation" className="space-y-6">
        <div className="rounded-[28px] border border-brand-muted-border bg-white p-8 text-center shadow-[0_14px_44px_rgba(15,23,42,0.05)]">
          <Illustration3D
            asset="success-check"
            fallbackIcon={CheckCircle2}
            size="xl"
            className="mx-auto flex h-16 w-16"
          />
          <h2 className="mt-5 font-heading text-[34px] font-semibold text-[#202224]">
            {draftSaved ? "Draft saved" : !isUnfinished ? "Listing updated" : autoApproved ? "Your listing is live" : "Listing submitted"}
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-[14px] leading-6 text-[#6e6e6e]">
            {draftSaved
              ? galleryFiles.length > 0 && galleryFiles.length < MIN_TOTAL_IMAGES
                ? `Your details are saved, but your photos were not. A draft keeps photos once you add at least ${MIN_TOTAL_IMAGES}. Open it from My Listings to continue.`
                : "Buyers cannot see this draft. Open it from My Listings to finish and submit it."
              : !isUnfinished
              ? isAdminMode
                ? "The admin update has been saved. The seller will see the refreshed listing data and the notification in their workspace."
                : "Your changes have been saved. Public listing pages and seller dashboard views will refresh with the updated data."
              : autoApproved
              ? "The seller dashboard has published your listing immediately and buyers can view it now."
              : "Your listing has been sent for review. It will appear publicly as soon as the moderation team approves it."}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              href={isAdminMode ? "/admin/listings" : "/dashboard/listings"}
              className="inline-flex h-12 items-center justify-center rounded-[14px] bg-primary px-5 text-[14px] font-semibold text-white transition hover:bg-brand-hover"
            >
              {isAdminMode ? "Back to Admin Listings" : "View My Listings"}
            </Link>
            {!isAdminMode && !isEditing ? (
              <button type="button" onClick={resetDraft} className={secondaryLinkClassName}>
                Add another listing
              </button>
            ) : (
              <Link href={isAdminMode && editingListingId ? `/vehicle/${editingListingId}` : "/dashboard"} className={secondaryLinkClassName}>
                {isAdminMode ? "View Listing" : "Back to Dashboard"}
              </Link>
            )}
            {!isAdminMode && !isEditing ? (
              <Link href="/" className={secondaryLinkClassName}>
                Go to homepage
              </Link>
            ) : null}
          </div>
        </div>
      </section>
    );
  }

  return (
    <div ref={formRef} className="space-y-4">
      {packageBanner ? (
        <div className={`rounded-[14px] p-4 ${packageBanner.wrapperClass}`}>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3">
              <Illustration3D
                asset="package-open"
                fallbackIcon={PackageOpen}
                size="md"
                tone={packageBanner.iconTone}
              />
              <div>
                <h2 className="font-heading text-[20px] font-semibold text-[#202224]">
                  {packageBanner.title}
                </h2>
                <p className="mt-1 text-[13px] leading-5 text-[#706c6a]">
                  {packageBanner.description}
                </p>
              </div>
            </div>

            <Link
              href={packageBanner.buttonHref}
              aria-disabled={packageBanner.buttonDisabled}
              className={[
                "inline-flex h-10 items-center gap-2 rounded-[10px] px-4 text-[13px] font-semibold transition",
                packageBanner.buttonClass,
                packageBanner.buttonDisabled ? "pointer-events-none opacity-60" : "",
              ].join(" ")}
            >
              {packageBanner.buttonLabel}
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      ) : null}

      <WizardShell
        title={isEditing ? (isAdminMode ? "Admin Listing Edit" : "Edit Listing") : "Add Listing"}
        description={isEditing ? (isAdminMode ? "Update the listing details, media, and seller-facing status from the admin workspace." : "Update the saved listing details and publish the latest changes.") : "Unified listing form for all vehicle categories."}
        headerAction={
          !isEditing && !isAdminMode ? (
            <div className="flex flex-wrap items-center gap-3">
              {isDealerSeller ? (
                <Link href="/dashboard/listings/import" className="text-[13px] font-semibold text-primary hover:underline">
                  Import your cars
                </Link>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="h-9 rounded-[10px] border-[#d9d9d9] px-3 text-[13px] text-[#202224] hover:border-primary hover:bg-white hover:text-primary"
                onClick={() => {
                  if (window.confirm("Clear the saved draft and start this listing from scratch?")) {
                    resetDraft();
                  }
                }}
              >
                Start Fresh
              </Button>
            </div>
          ) : null
        }
        steps={LISTING_WIZARD_STEPS}
        activeStep={activeStep}
        stepMeta={stepCompletion.map((complete) => ({ complete }))}
        compact
        onStepSelect={
          isSubmitting
            ? undefined
            : (stepIndex) => goToStep(stepIndex, { showValidationErrors: false })
        }
        footerMeta={footerMeta}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              className="h-10 rounded-[10px] border-[#d9d9d9] px-4 text-[13px] text-[#202224] hover:border-primary hover:bg-white hover:text-primary"
              disabled={activeStep === 0 || isSubmitting}
              onClick={handleBack}
            >
              Back
            </Button>
            {isUnfinished && !isAdminMode ? (
              <Button
                type="button"
                variant="outline"
                className="h-10 rounded-[10px] border-[#d9d9d9] px-4 text-[13px] text-[#202224] hover:border-primary hover:bg-white hover:text-primary"
                disabled={!draft.category || isSubmitting}
                onClick={() => void handleSaveDraft()}
              >
                Save as draft
              </Button>
            ) : null}
            <Button
              type="button"
              className="h-10 rounded-[10px] bg-primary px-4 text-[13px] text-white hover:bg-brand-hover"
              onClick={() => handleContinue()}
              disabled={isSubmitting}
            >
              {isSubmitting ? (isSavingDraft || !isUnfinished ? "Saving..." : "Submitting...") : isLastStep ? (!isUnfinished ? "Save Changes" : "Submit Listing") : "Next Step"}
            </Button>
          </>
        }
      >
        {submitError ? (
          <div ref={errorRef} className="mb-5 rounded-[18px] border border-[#ffd9d6] bg-[#fff3f2] px-4 py-4 text-[14px] text-[#d92d20]">
            <p className="font-semibold text-[#d92d20]">{conflict ? "Similar listings found" : draftSaveFailed ? "Draft not saved" : "Submission Error"}</p>
            <p className="mt-1">{submitError}</p>
            {conflict ? (
              <div className="mt-3 space-y-3">
                {conflict.matches.map((match) => (
                  <Link
                    key={match.id}
                    href={`/dashboard/listings/${match.id}/edit`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block text-sm underline underline-offset-2"
                  >
                    Edit {draft.details.year} {draft.details.make} {draft.details.model} {match.trim} · {formatKES(String(match.price))} ({LISTING_STATUS_META[match.status].label})
                  </Link>
                ))}
                {conflict.canConfirm && isLastStep ? (
                  <Button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleContinue(conflict.matches.map((match) => match.id))}
                  >
                    Submit as a different vehicle
                  </Button>
                ) : null}
              </div>
            ) : submitIssues.length > 0 ? (
              <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] leading-6 text-[#b42318]">
                {submitIssues.map((issue) => (
                  <li key={`${issue.stepIndex ?? "none"}-${issue.message}`}>
                    {issue.stepIndex === null ? (
                      issue.message
                    ) : (
                      <button
                        type="button"
                        onClick={() => goToStep(issue.stepIndex!, { showValidationErrors: true })}
                        className="text-left underline decoration-[#f04438]/45 underline-offset-2 hover:text-[#9f1239]"
                      >
                        {issue.message}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {activeStep === WIZARD_STEP.vehicle ? (
          <StepVehicleAndPrice googleMapsApiKey={googleMapsApiKey} />
        ) : activeStep === WIZARD_STEP.features ? (
          <StepFeaturesAndDescription />
        ) : activeStep === WIZARD_STEP.media ? (
          <StepMedia />
        ) : (
          <StepReview />
        )}
        {isSubmitting && submissionStatus ? (
          <div
            role="status"
            aria-live="polite"
            className="mt-5 flex items-center gap-3 rounded-[18px] border border-brand-muted-border bg-brand-soft-surface px-4 py-4 text-[14px] text-primary"
          >
            <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden />
            <div>
              <p className="font-semibold">{isSavingDraft ? "Saving your draft" : "Submitting your listing"}</p>
              <p className="mt-1 text-[13px] text-[#5f6b66]">{submissionStatus}</p>
            </div>
          </div>
        ) : null}

      </WizardShell>
    </div>
  );
}

export function ListingWizardV2({
  initialListing,
  googleMapsApiKey = "",
  mode = "seller",
  salesReps = [],
}: {
  initialListing?: Listing | null;
  googleMapsApiKey?: string;
  mode?: ListingWizardMode;
  salesReps?: AssignableSalesRep[];
}) {
  return (
    <WizardProvider initialListing={initialListing} salesReps={salesReps} canSubmitDraft={mode === "seller"}>
      <WizardContent googleMapsApiKey={googleMapsApiKey} mode={mode} />
    </WizardProvider>
  );
}
