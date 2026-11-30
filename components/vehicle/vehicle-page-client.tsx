"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeftRight,
  Check,
  ExternalLink,
  FileText,
  Flag,
  GitCompare,
  Handshake,
  Heart,
  Loader2,
  MapPin,
  ShieldCheck,
  Video,
} from "lucide-react";
import { setListingWishlistState } from "@/lib/actions/favorites";
import { Listing } from "@/lib/types/listing";
import type { PricePositioningResult } from "@/lib/types/market-insights";
import type { VehicleListingReviewsData } from "@/lib/types/listing-review";
import { Button } from "@/components/ui/button";
import { Icon3D } from "@/components/ui/icon-3d";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { ImageGallery } from "./image-gallery";
import { recordListingInteraction } from "@/lib/actions/listing-interactions";
import { SellerCard } from "./seller-card";
import { getPrivateListingContact } from "@/lib/utils/listing-contact";
import { normalizeWhatsAppPhone } from "@/lib/utils/phone";
import { CarOverview } from "./car-overview";
import { FeaturesList } from "./features-list";
import { RecommendedCars } from "./recommended-cars";
import { VehicleLoanCalculator } from "./vehicle-loan-calculator";
import { ReviewsSection } from "./reviews-section";
import { ReplyForm } from "./reply-form";
import { getImageUrl, getStorageObjectUrl } from "@/lib/utils/listings";
import { useCompare } from "@/lib/hooks/use-compare";
import {
  PriceAdviserPanel,
  PriceAdviserSummary,
} from "./price-adviser-panel";
import { FinancingRequestDialog } from "./financing-request-dialog";
import { ReportAdDialog } from "./report-ad-dialog";
import { QuickContactQr } from "./quick-contact-qr";
import { ShareListingButton } from "./share-listing-button";
import {
  getListingTrim,
  getListingVariant,
} from "@/lib/utils/vehicle-display";
import {
  getListingMetadataBoolean,
  getListingMetadataString,
} from "@/lib/utils/listing-details";
import { getImportTaxLabel, getListingImportDetails } from "@/lib/utils/listing-import";
import { GoogleMapEmbed } from "@/components/maps/google-map-embed";
import { buildGoogleMapsQuery, getGoogleMapsDirectionsUrl } from "@/lib/google-maps";
import { useListingEnquiry } from "@/lib/hooks/use-listing-enquiry";

interface VehiclePageClientProps {
  listing: Listing;
  similarListings: Listing[];
  pricePositioning: PricePositioningResult;
  listingReviewsData: VehicleListingReviewsData;
  viewer: {
    id: string | null;
    email: string | null;
    fullName: string | null;
    role?: string | null;
  } | null;
  initialIsFavorited: boolean;
  favoriteListingIds: string[];
  title: string;
  location: string;
  googleMapsApiKey: string;
}

type SectionKey =
  | "description"
  | "features"
  | "location"
  | "buySafely"
  | "loan"
  | "insurance"
  | "reviews";

type PageStatePreset =
  | "base"
  | "expanded"
  | "most-open"
  | "price-adviser";

const PRESET_STATES: Record<PageStatePreset, Record<SectionKey, boolean>> = {
  base: {
    description: true,
    features: false,
    location: false,
    buySafely: false,
    loan: false,
    insurance: false,
    reviews: false,
  },
  expanded: {
    description: false,
    features: true,
    location: true,
    buySafely: true,
    loan: true,
    insurance: true,
    reviews: true,
  },
  "most-open": {
    description: false,
    features: true,
    location: true,
    buySafely: true,
    loan: true,
    insurance: true,
    reviews: true,
  },
  "price-adviser": {
    description: false,
    features: true,
    location: true,
    buySafely: true,
    loan: true,
    insurance: true,
    reviews: true,
  },
};

function getConfiguredBaseUrl() {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ||
    (process.env.NEXT_PUBLIC_VERCEL_URL
      ? `https://${process.env.NEXT_PUBLIC_VERCEL_URL.replace(/\/$/, "")}`
      : "https://autolist.africa")
  );
}

function getBrowserOrigin() {
  return window.location.origin;
}

function subscribeToOrigin() {
  return () => {};
}

function getPresetFromQuery(value: string | null): PageStatePreset {
  if (value === "expanded") return "expanded";
  if (value === "most-open") return "most-open";
  if (value === "price-adviser") return "price-adviser";
  return "base";
}

function AccordionSection({
  title,
  children,
  open,
  onOpenChange,
}: {
  title: string;
  children: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger className="flex w-full items-center justify-between border-b border-gray-200 py-4 text-left group">
        <h3 className="text-sm font-semibold text-gray-900 sm:text-base">{title}</h3>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="py-5">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function MapBlock({
  googleMapsApiKey,
  locationLabel,
  mapQuery,
}: {
  googleMapsApiKey: string;
  locationLabel: string;
  mapQuery: string | null;
}) {
  const directionsUrl = getGoogleMapsDirectionsUrl(mapQuery);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm text-gray-600">
        <Icon3D icon={MapPin} tone="neutral" variant="glyph" />
        <span>{locationLabel}</span>
      </div>
      <div className="relative h-[260px] overflow-hidden rounded-xl border border-gray-200 bg-gradient-to-br from-sky-100 to-gray-100">
        <GoogleMapEmbed
          apiKey={googleMapsApiKey}
          query={mapQuery}
          title={`Map for ${locationLabel}`}
          fallback={
            <>
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_30%,rgba(59,130,246,0.2),transparent_35%),radial-gradient(circle_at_70%_70%,rgba(34,197,94,0.18),transparent_35%)]" />
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="rounded-full bg-red-500 px-3 py-1 text-xs font-semibold text-white shadow-sm">
                  {locationLabel}
                </div>
              </div>
            </>
          }
        />
      </div>
      <Button asChild className="w-full bg-primary text-white hover:bg-primary/90">
        <a href={directionsUrl} target="_blank" rel="noreferrer">
          Get Direction
        </a>
      </Button>
    </div>
  );
}

type ListingDocument = {
  name: string;
  url: string | null;
};

function getMetadataRecord(metadata: Listing["metadata"]) {
  return metadata && typeof metadata === "object"
    ? (metadata as Record<string, unknown>)
    : {};
}

function getVideoUrl(metadata: Listing["metadata"]) {
  const value = getListingMetadataString({ metadata }, "videoUrl");
  return value?.startsWith("http") ? value : null;
}

function getYouTubeVideoId(url: string) {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.replace(/^www\./, "");

    if (hostname === "youtu.be") {
      return parsed.pathname.split("/").filter(Boolean)[0] || null;
    }

    if (
      hostname === "youtube.com" ||
      hostname === "m.youtube.com" ||
      hostname === "youtube-nocookie.com"
    ) {
      const queryId = parsed.searchParams.get("v");
      if (queryId) return queryId;

      const segments = parsed.pathname.split("/").filter(Boolean);
      if (segments[0] === "embed" || segments[0] === "shorts" || segments[0] === "live") {
        return segments[1] || null;
      }
    }
  } catch {
    return null;
  }

  return null;
}

function getYouTubeEmbedUrl(url: string) {
  const id = getYouTubeVideoId(url);
  return id ? `https://www.youtube.com/embed/${id}` : null;
}

function getDocumentUrl(candidate: Record<string, unknown>) {
  const directUrl =
    typeof candidate.url === "string"
      ? candidate.url
      : typeof candidate.publicUrl === "string"
        ? candidate.publicUrl
        : "";

  if (directUrl.startsWith("http")) {
    return directUrl;
  }

  const storageKey =
    typeof candidate.key === "string"
      ? candidate.key
      : typeof candidate.r2_key === "string"
        ? candidate.r2_key
        : "";
  const storageUrl = getStorageObjectUrl(storageKey);
  return storageUrl.startsWith("http") ? storageUrl : null;
}

function getListingDocuments(metadata: Listing["metadata"]): ListingDocument[] {
  const record = getMetadataRecord(metadata);
  const documents = Array.isArray(record.documents) ? record.documents : [];
  const normalizedDocuments = documents
    .map((document) => {
      if (!document || typeof document !== "object") return null;
      const candidate = document as Record<string, unknown>;
      const name =
        typeof candidate.name === "string"
          ? candidate.name.trim()
          : typeof candidate.fileName === "string"
            ? candidate.fileName.trim()
            : typeof candidate.displayName === "string"
              ? candidate.displayName.trim()
              : "";
      const url = getDocumentUrl(candidate);
      return name ? { name, url } : null;
    })
    .filter((document): document is ListingDocument => Boolean(document));

  const namedDocuments = Array.isArray(record.documentNames)
    ? record.documentNames
        .map((name) => (typeof name === "string" ? name.trim() : ""))
        .filter(Boolean)
        .filter((name) => !normalizedDocuments.some((document) => document.name === name))
        .map((name) => ({ name, url: null }))
    : [];

  return [...normalizedDocuments, ...namedDocuments].filter(
    (document, index, allDocuments) =>
      allDocuments.findIndex(
        (candidate) => candidate.name === document.name && candidate.url === document.url
      ) === index
  );
}

export function VehiclePageClient({
  listing,
  similarListings,
  pricePositioning,
  listingReviewsData,
  viewer,
  initialIsFavorited,
  favoriteListingIds,
  title,
  location,
  googleMapsApiKey,
}: VehiclePageClientProps) {
  const canFavorite = !viewer || viewer.role === "buyer";
  const router = useRouter();
  const searchParams = useSearchParams();
  const preset = useMemo(
    () => getPresetFromQuery(searchParams.get("state")),
    [searchParams]
  );

  const {
    ids,
    isLoaded,
    isInCompare,
    toggleCompare,
    maxItems,
  } = useCompare();

  const [isPriceAdviserOpen, setIsPriceAdviserOpen] = useState(
    preset === "price-adviser"
  );
  const [isFinancingDialogOpen, setIsFinancingDialogOpen] = useState(
    preset === "most-open"
  );
  const [isReportDialogOpen, setIsReportDialogOpen] = useState(false);
  const [accordionState, setAccordionState] = useState<Record<SectionKey, boolean>>(
    PRESET_STATES[preset]
  );
  const [isLiked, setIsLiked] = useState(initialIsFavorited);
  const [isWishlistPending, setIsWishlistPending] = useState(false);
  const messageSellerRef = useRef<HTMLDivElement>(null);
  const {
    feedback: enquiryFeedback,
    isSubmitting: isEnquirySubmitting,
    message: enquiryMessage,
    contactName: enquiryContactName,
    contactEmail: enquiryContactEmail,
    contactPhone: enquiryContactPhone,
    setMessage: setEnquiryMessage,
    setContactName: setEnquiryContactName,
    setContactEmail: setEnquiryContactEmail,
    setContactPhone: setEnquiryContactPhone,
    submitEnquiry,
  } = useListingEnquiry({
    listingId: listing.id,
    initialMessage: "Hi, I'm interested in this vehicle. Please contact me with more details.",
  });

  useEffect(() => {
    const messageForm = messageSellerRef.current;
    if (messageForm && window.location.hash === `#${messageForm.id}`) {
      messageForm.focus({ preventScroll: true });
      messageForm.scrollIntoView({ block: "start" });
      return;
    }

    // Streaming swaps the tall loading/Suspense placeholder for the real
    // content after Next has already applied its navigation scroll, which can
    // leave the viewport stranded mid-page. Land on the hero gallery instead.
    window.scrollTo(0, 0);
  }, [listing.id]);

  useEffect(() => {
    setAccordionState(PRESET_STATES[preset]);
    setIsPriceAdviserOpen(preset === "price-adviser");
    setIsFinancingDialogOpen(preset === "most-open");
  }, [preset]);

  useEffect(() => {
    setIsLiked(initialIsFavorited);
  }, [initialIsFavorited]);

  const formattedPrice = new Intl.NumberFormat("en-KE").format(listing.price);
  const importDetails = getListingImportDetails(listing);
  const negotiable = getListingMetadataBoolean(listing, "negotiable");
  const tradeInAccepted = getListingMetadataBoolean(listing, "tradeInAccepted");
  const inCompare = isInCompare(listing.id);
  const compareLimitReached = !inCompare && ids.length >= maxItems;
  const locationLabel = importDetails?.country || buildGoogleMapsQuery([location, "Kenya"]) || "Kenya";
  const mapQuery = importDetails?.country || buildGoogleMapsQuery([listing.dealer?.address, location, "Kenya"]);
  const videoUrl = getVideoUrl(listing.metadata);
  const youtubeEmbedUrl = videoUrl ? getYouTubeEmbedUrl(videoUrl) : null;
  const listingDocuments = getListingDocuments(listing.metadata);
  const hasSupportingMedia = Boolean(videoUrl) || listingDocuments.length > 0;
  const privateContact = listing.dealer ? undefined : getPrivateListingContact(listing);
  const quickContactPhone = normalizeWhatsAppPhone(
    listing.sales_rep?.whatsapp || listing.dealer?.whatsapp || listing.dealer?.mobile || privateContact?.whatsappNumber
  );
  const currentOrigin = useSyncExternalStore(
    subscribeToOrigin,
    getBrowserOrigin,
    getConfiguredBaseUrl
  );
  const listingUrl = `${currentOrigin}/vehicle/${listing.id}`;

  const quickContactUrl = useMemo(() => {
    if (!quickContactPhone) {
      return listingUrl;
    }

    const message = `Hi, I'm interested in ${title} listed on Autolist: ${listingUrl}`;
    return `https://wa.me/${quickContactPhone}?text=${encodeURIComponent(message)}`;
  }, [listingUrl, quickContactPhone, title]);
  const quickContactCopy = quickContactPhone
    ? "Scan to start a WhatsApp message about this vehicle."
    : "Scan to open this listing on your phone.";

  const sortedImages = (listing.images || [])
    .sort((a, b) => a.image_order - b.image_order)
    .map((img) => getImageUrl(img.r2_key, "hero"));

  const setSectionOpen = (key: SectionKey, open: boolean) => {
    setAccordionState((prev) => ({ ...prev, [key]: open }));
  };

  const handleWishlistToggle = async () => {
    if (!canFavorite) return;
    const nextValue = !isLiked;
    setIsLiked(nextValue);
    setIsWishlistPending(true);

    const result = await setListingWishlistState(listing.id, nextValue);

    if (result.error) {
      setIsLiked(!nextValue);
      setIsWishlistPending(false);

      if (result.error === "AUTH_REQUIRED") {
        router.push(`/login?next=${encodeURIComponent(`/vehicle/${listing.id}`)}`);
        return;
      }

      console.error("Unable to update favorites:", result.error);
      return;
    }

    setIsWishlistPending(false);
  };

  return (
    <>
      <div className="animate-in fade-in duration-500">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">{title}</h1>
                {importDetails ? (
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-600">
                    <span className="rounded-full bg-primary px-2.5 py-1 text-xs font-bold text-primary-foreground">
                      FOR IMPORT
                    </span>
                    <span>{importDetails.country}</span>
                  </div>
                ) : null}
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <p className="text-xl font-bold text-primary">
                    {/^(kes|ksh)$/i.test(listing.currency.trim()) ? "KES" : listing.currency}{" "}{formattedPrice}
                  </p>
                  {importDetails ? (
                    <span className="text-sm text-gray-600">{getImportTaxLabel(importDetails.priceIncludesTax)}</span>
                  ) : null}
                  {listing.status === "reserved" && (
                    <span className="rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-green-700">
                      Reserved
                    </span>
                  )}
                  {negotiable !== null || tradeInAccepted !== null ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {negotiable !== null ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                            negotiable ? "bg-brand-tint text-primary" : "bg-gray-100 text-gray-600"
                          }`}
                        >
                          <Handshake className="h-3.5 w-3.5" />
                          {negotiable ? "Negotiable" : "Fixed price"}
                        </span>
                      ) : null}
                      {tradeInAccepted !== null ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                            tradeInAccepted ? "bg-brand-tint text-primary" : "bg-gray-100 text-gray-600"
                          }`}
                        >
                          <ArrowLeftRight className="h-3.5 w-3.5" />
                          {tradeInAccepted ? "Trade-in accepted" : "No trade-ins"}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {getListingTrim(listing) || getListingVariant(listing) ? (
                  <p className="mt-2 text-sm font-medium text-gray-600">
                    {[getListingTrim(listing), getListingVariant(listing)]
                      .filter(Boolean)
                      .join(" • ")}
                  </p>
                ) : null}
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant={inCompare ? "default" : "outline"}
                  size="icon"
                  aria-label={inCompare ? "Remove from comparison" : "Add to comparison"}
                  aria-pressed={inCompare}
                  data-track={inCompare ? undefined : "compare_add"}
                  data-track-target={listing.id}
                  onClick={() => toggleCompare(listing.id)}
                  disabled={!isLoaded || compareLimitReached}
                  title={
                    compareLimitReached
                      ? `You can compare up to ${maxItems} vehicles`
                      : undefined
                  }
                  className={`h-8 w-8 rounded-full shadow-sm ${
                    inCompare
                      ? ""
                      : "border-white/40 bg-white/70 backdrop-blur-sm hover:bg-white/90"
                  }`}
                >
                  {inCompare ? <Check className="h-3.5 w-3.5" /> : <GitCompare className="h-3.5 w-3.5" />}
                </Button>
                <ShareListingButton listingId={listing.id} title={title} />
                {canFavorite && <Button
                  variant="outline"
                  size="icon"
                  aria-label={isLiked ? "Remove from favorites" : "Save to favorites"}
                  data-track={isLiked ? undefined : "save_listing"}
                  data-track-target={listing.id}
                  className="h-8 w-8 rounded-full border-white/40 bg-white/70 shadow-sm backdrop-blur-sm hover:bg-white/90"
                  onClick={() => void handleWishlistToggle()}
                  disabled={isWishlistPending}
                >
                  <Heart
                    className={`h-3.5 w-3.5 ${isLiked ? "fill-red-500 text-red-500" : "text-gray-600"}`}
                  />
                </Button>}
              </div>
            </div>

            {ids.length > 1 && (
              <div className="mt-2">
                <Link href="/compare" className="text-sm font-medium text-primary hover:underline">
                  Go to compare ({ids.length})
                </Link>
              </div>
            )}

            <div className="mt-5">
              <PriceAdviserPanel
        open={isPriceAdviserOpen}
        onOpenChange={setIsPriceAdviserOpen}
        title={title}
        price={Number(listing.price)}
        currency={listing.currency}
        pricePositioning={pricePositioning}
      />
              <ImageGallery images={sortedImages} title={title} videoUrl={videoUrl} />
            </div>

            <Tabs defaultValue="overview" className="mt-6 w-full">
              <TabsList className="grid h-auto w-full grid-cols-2 rounded-xl bg-gray-100 p-1 sm:grid-cols-4">
                <TabsTrigger
                  value="overview"
                  className="rounded-lg data-[state=active]:bg-primary data-[state=active]:text-white"
                >
                  Overview
                </TabsTrigger>
                <TabsTrigger
                  value="features"
                  className="rounded-lg data-[state=active]:bg-primary data-[state=active]:text-white"
                >
                  Features
                </TabsTrigger>
                <TabsTrigger
                  value="location"
                  className="rounded-lg data-[state=active]:bg-primary data-[state=active]:text-white"
                >
                  Location
                </TabsTrigger>
                <TabsTrigger
                  value="loan"
                  className="rounded-lg data-[state=active]:bg-primary data-[state=active]:text-white"
                >
                  Loan calculator
                </TabsTrigger>
              </TabsList>

              <TabsContent value="overview" className="mt-5">
                <CarOverview listing={listing} location={location} />
              </TabsContent>
              <TabsContent value="features" className="mt-5 rounded-xl border border-gray-200 bg-white p-5">
                <FeaturesList features={listing.features} />
              </TabsContent>
              <TabsContent value="location" className="mt-5 rounded-xl border border-gray-200 bg-white p-5">
                <MapBlock
                  googleMapsApiKey={googleMapsApiKey}
                  locationLabel={locationLabel}
                  mapQuery={mapQuery}
                />
              </TabsContent>
              <TabsContent value="loan" className="mt-5">
                <VehicleLoanCalculator
                  price={Number(listing.price)}
                  currency={listing.currency}
                  onApplyForFinancing={() => {
                    setIsFinancingDialogOpen(true);
                    void recordListingInteraction({ listingId: listing.id, interaction: "financing" }).catch(() => {});
                  }}
                />
              </TabsContent>
            </Tabs>

            <PriceAdviserSummary
              price={Number(listing.price)}
              currency={listing.currency}
              pricePositioning={pricePositioning}
              onOpenDetails={() => setIsPriceAdviserOpen(true)}
            />

            {hasSupportingMedia ? (
              <div id="listing-video" className="mt-5 rounded-xl border border-gray-200 bg-white p-5">
                <div className="mb-4 flex items-center gap-2">
                  <Icon3D icon={Video} variant="glyph" />
                  <h2 className="text-base font-semibold text-gray-900">Video & Documents</h2>
                </div>
                {videoUrl ? (
                  <div className="space-y-3">
                    <div className="overflow-hidden rounded-xl border border-gray-100 bg-gray-950">
                      {youtubeEmbedUrl ? (
                        <iframe
                          src={youtubeEmbedUrl}
                          title={`${title} video`}
                          className="aspect-video w-full"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                        />
                      ) : (
                        <video
                          controls
                          preload="metadata"
                          src={videoUrl}
                          className="aspect-video w-full bg-black"
                        />
                      )}
                    </div>
                    <Button asChild variant="outline" size="sm" className="w-full justify-center sm:w-auto">
                      <a href={videoUrl} target="_blank" rel="noreferrer">
                        <ExternalLink className="h-4 w-4" />
                        {youtubeEmbedUrl ? "Open on YouTube" : "Open video"}
                      </a>
                    </Button>
                  </div>
                ) : null}
                {listingDocuments.length > 0 ? (
                  <div className={videoUrl ? "mt-4" : ""}>
                    <p className="mb-2 text-sm font-semibold text-gray-900">Documents</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {listingDocuments.map((document) =>
                        document.url ? (
                          <a
                            key={`${document.name}-${document.url}`}
                            href={document.url}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700 transition hover:border-primary hover:text-primary"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Icon3D icon={FileText} tone="neutral" variant="glyph" />
                              <span className="truncate">{document.name}</span>
                            </span>
                            <ExternalLink className="h-4 w-4 shrink-0" />
                          </a>
                        ) : (
                          <div
                            key={document.name}
                            className="flex min-w-0 items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700"
                          >
                            <Icon3D icon={FileText} tone="neutral" variant="glyph" />
                            <span className="truncate">{document.name}</span>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="mt-5">
              <AccordionSection
                title="Description"
                open={accordionState.description}
                onOpenChange={(open) => setSectionOpen("description", open)}
              >
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-600">
                  {listing.description ||
                    `This ${listing.year} ${listing.make} ${listing.model} is available for purchase. Contact the seller for more details.`}
                </p>
                {listing.mileage && (
                  <p className="mt-3 text-sm font-medium text-primary">
                    Mileage/Odometer: {listing.mileage.toLocaleString()} kms
                  </p>
                )}
              </AccordionSection>

              <AccordionSection
                title="Features"
                open={accordionState.features}
                onOpenChange={(open) => setSectionOpen("features", open)}
              >
                <FeaturesList features={listing.features} />
              </AccordionSection>

              <AccordionSection
                title="Location"
                open={accordionState.location}
                onOpenChange={(open) => setSectionOpen("location", open)}
              >
                <MapBlock
                  googleMapsApiKey={googleMapsApiKey}
                  locationLabel={locationLabel}
                  mapQuery={mapQuery}
                />
              </AccordionSection>

              <AccordionSection
                title="Buy Safely"
                open={accordionState.buySafely}
                onOpenChange={(open) => setSectionOpen("buySafely", open)}
              >
                <div className="space-y-4 text-sm text-gray-600">
                  <p>
                    Tips for a secure purchase: verify the vehicle documents, inspect the vehicle in
                    daylight, and use traceable payment channels.
                  </p>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-center gap-2">
                      <Icon3D icon={ShieldCheck} tone="success" variant="glyph" />
                      Meet the seller in a public place
                    </li>
                    <li className="flex items-center gap-2">
                      <Icon3D icon={ShieldCheck} tone="success" variant="glyph" />
                      Confirm ownership and service history
                    </li>
                    <li className="flex items-center gap-2">
                      <Icon3D icon={ShieldCheck} tone="success" variant="glyph" />
                      Arrange an independent inspection
                    </li>
                    <li className="flex items-center gap-2">
                      <Icon3D icon={ShieldCheck} tone="success" variant="glyph" />
                      Avoid cash-only settlement
                    </li>
                  </ul>
                  <Link
                    href="/security-advice"
                    className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4 hover:text-primary/80"
                  >
                    Read more from our security advice
                  </Link>
                </div>
              </AccordionSection>

              <AccordionSection
                title="Insurance"
                open={accordionState.insurance}
                onOpenChange={(open) => setSectionOpen("insurance", open)}
              >
                <div className="space-y-3 text-sm text-gray-600">
                  <p>
                    Protect your vehicle with comprehensive insurance coverage.
                    Compare quotes from leading insurers and find the best deal.
                  </p>
                  <Link href="/insurance">
                    <Button variant="outline" className="border-primary text-primary hover:bg-primary hover:text-white">
                      Get Insurance Quote
                    </Button>
                  </Link>
                </div>
              </AccordionSection>

              <AccordionSection
                title="Loan Calculator"
                open={accordionState.loan}
                onOpenChange={(open) => setSectionOpen("loan", open)}
              >
                <VehicleLoanCalculator
                  price={Number(listing.price)}
                  currency={listing.currency}
                  onApplyForFinancing={() => {
                    setIsFinancingDialogOpen(true);
                    void recordListingInteraction({ listingId: listing.id, interaction: "financing" }).catch(() => {});
                  }}
                />
              </AccordionSection>

              <AccordionSection
                title="Reviews & Ratings"
                open={accordionState.reviews}
                onOpenChange={(open) => setSectionOpen("reviews", open)}
              >
                <div className="space-y-7">
                  <ReviewsSection
                    summary={listingReviewsData.summary}
                    reviews={listingReviewsData.reviews}
                  />
                  <ReplyForm
                    listingId={listing.id}
                    sellerId={listing.seller_id}
                    viewer={viewer}
                    existingReview={listingReviewsData.viewerReview}
                  />
                </div>
              </AccordionSection>
            </div>
          </div>

          <div className="lg:col-span-1">
            <div className="sticky top-24 space-y-5">
              <SellerCard
                listingId={listing.id}
                listingTitle={title}
                listingUrl={listingUrl}
                dealer={listing.dealer}
                seller={listing.seller}
                salesRep={listing.sales_rep ?? null}
                stats={listing.seller_stats ?? null}
                listingLocation={location}
                privateContact={privateContact}
              />

              <div
                id="message-seller"
                ref={messageSellerRef}
                tabIndex={-1}
                className="scroll-mt-24 rounded-xl border border-gray-200 bg-white p-5"
              >
                <h3 className="text-base font-semibold text-gray-900">Message the Seller</h3>
                <div className="mt-3 grid gap-2">
                  <input
                    value={enquiryContactName}
                    onChange={(event) => setEnquiryContactName(event.target.value)}
                    className="h-10 rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-primary focus:outline-none"
                    placeholder="Your name"
                  />
                  <input
                    value={enquiryContactPhone}
                    onChange={(event) => setEnquiryContactPhone(event.target.value)}
                    className="h-10 rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-primary focus:outline-none"
                    placeholder="Phone number"
                  />
                  <input
                    value={enquiryContactEmail}
                    onChange={(event) => setEnquiryContactEmail(event.target.value)}
                    className="h-10 rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-primary focus:outline-none"
                    placeholder="Email address"
                  />
                </div>
                <textarea
                  value={enquiryMessage}
                  onChange={(event) => setEnquiryMessage(event.target.value)}
                  className="mt-3 min-h-[96px] w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700 focus:border-primary focus:outline-none"
                  placeholder="Hi, I'm interested in this vehicle. Please contact me with more details."
                />
                {enquiryFeedback ? (
                  <div className="mt-3 rounded-[12px] border border-[#d0d5dd] bg-[#f8fafc] px-4 py-3 text-[13px] text-[#475467]">
                    {enquiryFeedback}
                  </div>
                ) : null}
                <Button
                  type="button"
                  className="mt-3 w-full bg-primary text-white hover:bg-primary/90"
                  data-track="enquiry_send"
                  data-track-target={listing.id}
                  onClick={() => void submitEnquiry()}
                  disabled={isEnquirySubmitting}
                >
                  {isEnquirySubmitting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Sending
                    </>
                  ) : (
                    "Send Message"
                  )}
                </Button>
              </div>

              <Button
                variant="outline"
                className="w-full border-gray-300 text-sm text-gray-700 hover:bg-gray-50"
                onClick={() => setIsReportDialogOpen(true)}
              >
                <Flag className="h-4 w-4" />
                Report Listing/Dealer
              </Button>

              <div className="rounded-xl border border-gray-200 bg-white p-5 text-center">
                <div className="mb-3 text-left">
                  <h3 className="text-base font-semibold text-gray-900">Quick Contact</h3>
                  <p className="mt-1 text-xs text-gray-500">{quickContactCopy}</p>
                </div>
                <QuickContactQr value={quickContactUrl} label={quickContactCopy} />
                <Button
                  asChild
                  variant="outline"
                  className="mt-3 w-full border-gray-300 text-sm text-gray-700 hover:bg-gray-50"
                >
                  <a href={quickContactUrl} target="_blank" rel="noreferrer" data-track="whatsapp_click" data-track-target={listing.id}>
                    Open contact link
                  </a>
                </Button>
              </div>

              <div className="rounded-xl border border-gray-200 bg-white p-5">
                <h3 className="mb-1 text-base font-semibold text-gray-900">Recommended Listings</h3>
                <p className="mb-3 text-xs text-gray-500">
                  Similar listings you might like
                </p>
                <RecommendedCars
                  listings={similarListings}
                  sidebarMode
                  favoriteListingIds={favoriteListingIds}
                />
              </div>
            </div>
          </div>
        </div>
      </div>


      <FinancingRequestDialog
        listingId={listing.id}
        recipientName={listing.dealer?.name || listing.seller?.full_name || "the seller"}
        open={isFinancingDialogOpen}
        onOpenChange={setIsFinancingDialogOpen}
        title={title}
      />
      <ReportAdDialog
        open={isReportDialogOpen}
        onOpenChange={setIsReportDialogOpen}
        targetType="listing"
        listingId={listing.id}
        dealerId={listing.dealer_id}
        targetLabel={title}
        dealerLabel={listing.dealer?.name || null}
        viewer={viewer}
      />
    </>
  );
}
