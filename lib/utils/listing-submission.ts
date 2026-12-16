import type { ListingStatus } from "@/lib/constants/marketplace";

export type OwnerListingCandidate = {
  id: string;
  price: number;
  status: ListingStatus;
  trim?: string | null;
};

export type ListingSaveResult =
  | { success: boolean; data: { id: string }; error?: undefined; matches?: undefined }
  | { error: unknown; matches?: OwnerListingCandidate[]; canConfirm?: boolean };

export type CompletedListingSubmission = {
  success: true;
  autoApproved: boolean;
  alreadySubmitted: true;
};

export function getCompletedListingSubmission(
  status: ListingStatus
): CompletedListingSubmission | null {
  if (status === "active") {
    return { success: true, autoApproved: true, alreadySubmitted: true };
  }

  if (status === "pending") {
    return { success: true, autoApproved: false, alreadySubmitted: true };
  }

  return null;
}

export function resolveOwnerListingSubmission(
  candidates: OwnerListingCandidate[],
  price: number,
  dealerId: string | null,
  confirmedIds?: string[]
) {
  const matches = candidates.filter((existing) => {
    if (existing.price <= 0) return existing.price === price;
    const priceDiff = Math.abs(existing.price - price);
    return priceDiff / existing.price < 0.01;
  });

  if (!matches.length) return { action: "create" } as const;

  if (matches.every((match) => match.status === "draft") && !confirmedIds) {
    return { action: "resume", draft: matches[0] } as const;
  }

  // Confirm the whole set the dealer reviewed, including any draft we must leave intact.
  if (
    dealerId && Array.isArray(confirmedIds) &&
    confirmedIds.length === matches.length &&
    matches.every((match) => confirmedIds.includes(match.id))
  ) {
    return { action: "create" } as const;
  }

  return { action: "warn", matches, canConfirm: Boolean(dealerId) } as const;
}
