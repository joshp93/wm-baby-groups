"use client";

import { formatTime } from "@/lib/listings";
import type { Occurrence } from "@/lib/types";

interface ListingCardProps {
  occurrence: Occurrence;
  selected: boolean;
  onSelect: (id: string) => void;
}

/**
 * Renders one session as a row in the results list.
 *
 * @param props The session, its selection state and the select handler.
 * @returns A selectable list item.
 */
export function ListingCard({ occurrence, selected, onSelect }: ListingCardProps) {
  const { listing, start } = occurrence;

  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(listing.id)}
        aria-current={selected ? "true" : undefined}
        className={`w-full border-b border-stone-100 px-4 py-3 text-left transition-colors ${
          selected ? "bg-teal-50/80" : "bg-white hover:bg-stone-50"
        }`}
      >
        <div className="flex items-start gap-3">
          <span className="w-12 shrink-0 pt-0.5 text-sm font-semibold tabular-nums text-stone-900">
            {formatTime(start)}
          </span>

          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-stone-900">
              {listing.title}
            </span>
            <span className="block truncate text-xs text-stone-500">
              {listing.venue.name} · {listing.venue.borough}
            </span>
            <span className="mt-1.5 flex flex-wrap gap-1">
              {listing.tags.slice(0, 3).map((tag, index) => (
                <span
                  key={tag}
                  className={`rounded-md bg-stone-100 px-1.5 py-0.5 text-[11px] font-medium text-stone-600 ${
                    index === 2 ? "hidden sm:inline-block" : ""
                  }`}
                >
                  {tag}
                </span>
              ))}
            </span>
          </span>

          <span
            className={`max-w-[78px] shrink-0 truncate rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
              listing.price.isFree
                ? "bg-emerald-50 text-emerald-700"
                : "bg-stone-100 text-stone-600"
            }`}
          >
            {listing.price.isFree ? "Free" : listing.price.label}
          </span>
        </div>
      </button>
    </li>
  );
}
