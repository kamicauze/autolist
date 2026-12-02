"use client";

import { useFavoriteAccess } from "@/lib/hooks/use-favorite-access";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useEmblaCarousel from "embla-carousel-react";
import {
  BadgeCheck,
  BriefcaseBusiness,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GitCompare,
  Heart,
  MapPin,
  UserRound,
} from "lucide-react";
import { setListingWishlistState } from "@/lib/actions/favorites";
import { LISTING_OVERVIEW_ASSET_PATHS } from "@/lib/constants/listing-overview-assets";
import { Icon3D } from "@/components/ui/icon-3d";
import { useCompare } from "@/lib/hooks/use-compare";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { getImportTaxLabel, type ListingImportDetails } from "@/lib/utils/listing-import";
import {
  buildListingCardFacts,
  type ListingCardFact,
} from "@/lib/utils/listing-card-facts";

export interface CarCardProps {
  id: string;
  title: string;
  subtitle?: string;
  bodyType: string;
  year: number;
  mileage?: string;
  equipmentCategory?: string;
  hoursUsed?: string;
  fuelType?: string;
  transmission?: string;
  engineSize?: string;
  location?: string;
  importDetails?: ListingImportDetails | null;
  sellerLabel?: string;
  contactLabel?: string;
  contactKind?: "message" | "call";
  price: number;
  originalPrice?: number;
  currency?: string;
  images: string[];
  isFeatured?: boolean;
  seller: {
    name: string;
    avatarUrl?: string;
  };
  dealer?: {
    name: string;
    isVerified?: boolean;
    href?: string;
    city?: string;
    logoUrl?: string;
  };
  initialIsFavorited?: boolean;
  href?: string;
  density?: "default" | "compact";
}

function CardFact({
  fact,
  compact,
}: {
  fact: ListingCardFact;
  compact: boolean;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Image
        src={LISTING_OVERVIEW_ASSET_PATHS[fact.key]}
        alt=""
        width={24}
        height={24}
        className={cn(
          "shrink-0 object-contain",
          compact ? "h-5 w-5" : "h-6 w-6"
        )}
      />
      <span className="min-w-0 truncate">{fact.value}</span>
    </div>
  );
}

export function CarCard({
  id,
  title,
  bodyType,
  mileage,
  equipmentCategory,
  hoursUsed,
  fuelType,
  transmission,
  engineSize,
  importDetails,
  sellerLabel,
  contactKind = "message",
  price,
  originalPrice,
  currency = "KES",
  images,
  isFeatured = false,
  seller: _seller,
  dealer,
  initialIsFavorited,
  href,
  density = "default",
}: CarCardProps) {
  const canFavorite = useFavoriteAccess();
  const isCompact = density === "compact";
  const router = useRouter();
  const [emblaRef, emblaApi] = useEmblaCarousel({ loop: false });
  const [selectedIndex, setSelectedIndex] = React.useState(0);
  const [isLiked, setIsLiked] = React.useState(Boolean(initialIsFavorited));
  const [isWishlistPending, setIsWishlistPending] = React.useState(false);
  const [isDealerOpen, setIsDealerOpen] = React.useState(false);
  const dealerPanelId = React.useId();
  const dealerDetailsRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!isDealerOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!dealerDetailsRef.current?.contains(event.target as Node)) setIsDealerOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsDealerOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isDealerOpen]);
  const { ids, isLoaded, isInCompare, toggleCompare, maxItems } = useCompare();

  const displayCurrency = /^(ksh|kes)$/i.test(currency.trim()) ? "KES" : currency;
  const formattedPrice = new Intl.NumberFormat("en-KE").format(price);
  const formattedOriginalPrice = originalPrice
    ? new Intl.NumberFormat("en-KE").format(originalPrice)
    : null;

  const imageCount = images.length;
  const displayImages = imageCount > 0 ? images.slice(0, 4) : ["/placeholder-car.jpg"];
  const indicatorCount = Math.min(imageCount, 4);
  const activeIndicatorIndex =
    indicatorCount > 0 ? Math.min(selectedIndex, indicatorCount - 1) : 0;
  const inCompare = isInCompare(id);
  const compareLimitReached = !inCompare && ids.length >= maxItems;
  const displaySellerLabel = (sellerLabel || _seller.name).replace(/\s+Unit$/i, "");
  const facts = buildListingCardFacts({
    fuelType,
    engineSize,
    bodyType,
    transmission,
    mileage,
    equipmentCategory,
    hoursUsed,
  });

  React.useEffect(() => {
    if (typeof initialIsFavorited === "boolean") {
      setIsLiked(initialIsFavorited);
      return;
    }

    let active = true;

    const run = async () => {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!active || !user || !canFavorite) {
        return;
      }

      const { data, error } = await supabase
        .from("wishlists")
        .select("id")
        .eq("user_id", user.id)
        .eq("listing_id", id)
        .maybeSingle();

      if (!active) {
        return;
      }

      if (error) {
        console.error("Unable to load favorite state:", error);
        return;
      }

      setIsLiked(Boolean(data));
    };

    void run();

    return () => {
      active = false;
    };
  }, [canFavorite, id, initialIsFavorited]);

  const scrollPrev = React.useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      emblaApi?.scrollPrev();
    },
    [emblaApi]
  );

  const scrollNext = React.useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      emblaApi?.scrollNext();
    },
    [emblaApi]
  );

  const onSelect = React.useCallback(() => {
    if (!emblaApi) return;
    setSelectedIndex(emblaApi.selectedScrollSnap());
  }, [emblaApi]);

  React.useEffect(() => {
    if (!emblaApi) return;
    onSelect();
    emblaApi.on("select", onSelect);
    emblaApi.on("reInit", onSelect);
    return () => {
      emblaApi.off("select", onSelect);
      emblaApi.off("reInit", onSelect);
    };
  }, [emblaApi, onSelect]);

  const onCompareClick = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      if (!isLoaded || compareLimitReached) {
        return;
      }
      toggleCompare(id);
    },
    [compareLimitReached, id, isLoaded, toggleCompare]
  );

  const onLikeClick = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();

      if (!canFavorite || isWishlistPending) {
        return;
      }

      const nextValue = !isLiked;
      setIsLiked(nextValue);
      setIsWishlistPending(true);

      void (async () => {
        const result = await setListingWishlistState(id, nextValue);

        if (result.error) {
          setIsLiked(!nextValue);
          setIsWishlistPending(false);

          if (result.error === "AUTH_REQUIRED") {
            const nextPath =
              typeof window !== "undefined"
                ? `${window.location.pathname}${window.location.search}`
                : href || "/search";
            router.push(`/login?next=${encodeURIComponent(nextPath)}`);
            return;
          }

          console.error("Unable to update favorites:", result.error);
          return;
        }

        setIsWishlistPending(false);
      })();
    },
    [canFavorite, href, id, isLiked, isWishlistPending, router]
  );

  const onDealerToggle = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      setIsDealerOpen((open) => !open);
    },
    []
  );

  const cardBody = (
    <>
      <div className={cn("relative w-full overflow-hidden bg-muted", isCompact ? "h-60 sm:h-52" : "h-60")}>
        <div className="h-full overflow-hidden" ref={emblaRef}>
          <div className="flex h-full">
            {displayImages.map((imageUrl, index) => (
              <div key={index} className="relative h-full min-w-0 flex-[0_0_100%]">
                <Image
                  src={imageUrl}
                  alt={`${title} - Image ${index + 1}`}
                  fill
                  className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                  sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 300px"
                />
              </div>
            ))}
          </div>
        </div>

        {imageCount > 1 && (
          <>
            {selectedIndex > 0 && <button
              type="button"
              onClick={scrollPrev}
              className="absolute left-2 top-1/2 z-30 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-white/30 bg-card/65 text-card-foreground shadow-sm backdrop-blur-md transition-colors hover:bg-card/85"
              aria-label="Previous image"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>}
            {selectedIndex < displayImages.length - 1 && <button
              type="button"
              onClick={scrollNext}
              className="absolute right-2 top-1/2 z-30 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-white/30 bg-card/65 text-card-foreground shadow-sm backdrop-blur-md transition-colors hover:bg-card/85"
              aria-label="Next image"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>}
          </>
        )}

        <div className="pointer-events-none absolute inset-x-2.5 top-2.5 z-30 flex flex-col items-start gap-1">
          <div className="flex items-center gap-2">
            {importDetails ? (
              <span className="inline-flex h-7 items-center rounded-full bg-primary px-2.5 text-[11px] font-bold text-primary-foreground shadow-sm">
                FOR IMPORT
              </span>
            ) : null}
            {isFeatured ? (
              <span className="inline-flex h-7 items-center rounded-[7px] bg-primary/90 px-2.5 text-[12px] font-semibold leading-none text-primary-foreground shadow-sm backdrop-blur-md">
                Featured
              </span>
            ) : null}
          </div>
          {importDetails ? (
            <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-card px-2 py-1 text-xs text-card-foreground shadow-sm">
              <MapPin aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{importDetails.country}</span>
            </span>
          ) : null}
        </div>

        <div className="absolute right-2.5 top-2.5 z-30 flex items-center gap-2">
          <button
            type="button"
            data-track={inCompare ? undefined : "compare_add"}
            data-track-target={id}
            onClick={onCompareClick}
            disabled={!isLoaded || compareLimitReached}
            aria-label={inCompare ? "Remove from compare" : "Add to compare"}
            title={
              compareLimitReached
                ? `You can compare up to ${maxItems} vehicles`
                : inCompare
                  ? "Remove from compare"
                  : "Add to compare"
            }
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-full border border-white/30 bg-card/65 text-primary shadow-sm backdrop-blur-md transition-colors hover:bg-card/85",
              (!isLoaded || compareLimitReached) && "cursor-not-allowed opacity-60"
            )}
          >
            {inCompare ? <Check className="h-3.5 w-3.5" /> : <GitCompare className="h-3.5 w-3.5" />}
          </button>

          {canFavorite && <button
            type="button"
            data-track={isLiked ? undefined : "save_listing"}
            data-track-target={id}
            onClick={onLikeClick}
            disabled={isWishlistPending}
            aria-label={isLiked ? "Remove from favorites" : "Save to favorites"}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-full border border-white/30 bg-card/65 text-primary shadow-sm backdrop-blur-md transition-colors hover:bg-card/85 hover:text-destructive",
              isLiked && "text-destructive",
              isWishlistPending && "cursor-wait opacity-80"
            )}
          >
            <Heart className={cn("h-3.5 w-3.5", isLiked && "fill-current")} />
          </button>}
        </div>

        {imageCount > 1 && (
          <div className="absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 gap-1.5">
            {Array.from({ length: indicatorCount }).map((_, index) => (
              <button
                type="button"
                key={index}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  emblaApi?.scrollTo(index);
                }}
                className={cn(
                  "h-2 w-2 rounded-full transition-all",
                  activeIndicatorIndex === index ? "w-4 bg-white" : "bg-white/50 hover:bg-white/75"
                )}
                aria-label={`Go to image ${index + 1}`}
              />
            ))}
          </div>
        )}
        {href && imageCount > displayImages.length && selectedIndex === displayImages.length - 1 && (
          <span className="absolute bottom-8 right-2.5 z-30 rounded-md bg-black/70 px-2.5 py-1.5 text-xs font-semibold text-white">
            View all {imageCount} photos
          </span>
        )}
      </div>

      <div className={cn("flex flex-1 flex-col divide-y divide-border/70", isCompact ? "px-3.5 pt-3.5" : "px-4 pt-4")}>
        <div className={cn(isCompact ? "pb-2.5" : "pb-3")}>
          <h3
            className={cn(
              "line-clamp-2 break-words font-medium text-card-foreground",
              isCompact ? "min-h-[40px] text-[14px] leading-[20px]" : "min-h-[50.4px] text-[18px] leading-[25.2px]"
            )}
          >
            {title}
          </h3>
        </div>

        {facts.length > 0 ? (
          <div
            className={cn(
              "grid grid-cols-2 content-start gap-x-3 gap-y-2 font-medium text-muted-foreground",
              isCompact
                ? "min-h-[72px] py-3 text-[11px] leading-[17px]"
                : "min-h-[84px] py-3.5 text-[12px] leading-[19.6px]"
            )}
          >
            {facts.map((fact) => (
              <CardFact key={fact.key} fact={fact} compact={isCompact} />
            ))}
          </div>
        ) : null}
        <div className={cn("min-w-0", isCompact ? "py-3" : "py-3.5")}>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span
              className={cn(
                "block min-w-0 truncate font-bold text-card-foreground",
                isCompact ? "text-[17px] leading-[24px]" : "text-[20px] leading-[28px]"
              )}
            >
              {displayCurrency}{" "}{formattedPrice}
            </span>
            {importDetails ? (
              <span className="text-xs text-muted-foreground">{getImportTaxLabel(importDetails.priceIncludesTax)}</span>
            ) : null}
          </div>
          {formattedOriginalPrice ? (
            <span
              className={cn(
                "block font-medium text-muted-foreground line-through",
                isCompact ? "text-[11px] leading-[16px]" : "text-[13px] leading-[19.6px]"
              )}
            >
              {displayCurrency}{" "}{formattedOriginalPrice}
            </span>
          ) : null}
        </div>
      </div>
    </>
  );

  return (
    <div className="group flex flex-col self-start overflow-hidden rounded-xl border border-border bg-card shadow-sm transition-shadow hover:shadow-md">
      {href ? (
        <Link href={href} scroll className="flex flex-1 flex-col" data-track="listing_card_click" data-track-target={id}>
          {cardBody}
        </Link>
      ) : (
        <div className="flex flex-1 flex-col">{cardBody}</div>
      )}

      <div ref={dealerDetailsRef} className={cn("relative", isCompact ? "px-3.5 pb-3.5" : "px-4 pb-4")}>
        <div
          className={cn(
            "border-t border-border/70 font-medium text-muted-foreground",
            isCompact ? "pt-3 text-[11px] leading-[16px]" : "pt-3.5 text-[12px] leading-[18px]"
          )}
        >
          <div className="flex min-h-6 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-1.5">
              {contactKind === "call" ? (
                <Icon3D
                  icon={BriefcaseBusiness}
                  size="xs"
                  tone="neutral"
                  variant="glyph"
                  className="h-3 w-3 [&>svg]:h-3 [&>svg]:w-3"
                />
              ) : (
                <Icon3D
                  icon={UserRound}
                  size="xs"
                  tone="neutral"
                  variant="glyph"
                  className="h-3 w-3 [&>svg]:h-3 [&>svg]:w-3"
                />
              )}
              <span className="min-w-0 truncate">{displaySellerLabel}</span>
            </div>
            {dealer ? (
              <button
                type="button"
                onClick={onDealerToggle}
                aria-expanded={isDealerOpen}
                aria-controls={dealerPanelId}
                aria-label={isDealerOpen ? "Hide dealer details" : "Show dealer details"}
                className="-mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-muted hover:text-card-foreground"
              >
                <ChevronDown
                  className={cn("h-4 w-4 transition-transform duration-200", isDealerOpen && "rotate-180")}
                />
              </button>
            ) : null}
          </div>

          {dealer ? (
            <div id={dealerPanelId} hidden={!isDealerOpen} role="region" aria-label="Dealer details" className="absolute bottom-full left-3 right-3 z-40 mb-2 max-h-64 space-y-2.5 overflow-y-auto rounded-lg border border-border bg-card p-3 shadow-lg">
              <div className="flex min-w-0 items-center gap-2">
                <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-full bg-card">
                  {dealer.logoUrl ? (
                    <Image src={dealer.logoUrl} alt="" fill sizes="32px" className="object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center font-semibold">
                      {dealer.name.charAt(0)}
                    </div>
                  )}
                </div>
                <span className="min-w-0 truncate font-semibold text-card-foreground">{dealer.name}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {dealer.isVerified ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-brand-tint px-2 py-0.5 text-primary">
                    <Icon3D icon={BadgeCheck} size="xs" variant="glyph" />
                    Verified dealer
                  </span>
                ) : null}
                {dealer.city ? (
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <Image
                      src={LISTING_OVERVIEW_ASSET_PATHS.location}
                      alt=""
                      width={24}
                      height={24}
                      className="h-4 w-4 shrink-0 object-contain"
                    />
                    <span className="truncate">{dealer.city}</span>
                  </span>
                ) : null}
              </div>
              {dealer.href ? (
                <Link
                  href={dealer.href}
                  data-track="dealer_profile_click"
                  className="inline-flex items-center gap-1 font-semibold text-primary hover:text-primary/80"
                >
                  View dealer
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
