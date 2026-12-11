/** What a listing costs, as the source words it. */
export interface Price {
  label: string;
  isFree: boolean;
}

export const UNSTATED_PRICE: Price = { label: "Not stated", isFree: false };

/**
 * Falls back to "Not stated" when a source says nothing about cost.
 *
 * @param price Price read from the source, if any.
 * @returns A price safe to publish.
 */
export function priceFor(price: Price | null | undefined): Price {
  if (!price || !price.label.trim()) return UNSTATED_PRICE;
  return price;
}
