"use client";

import { describeSchedule } from "@/lib/schedule";
import type { Listing } from "@/lib/types";

interface ListingCardProps {
  listing: Listing;
  sessionCount: number;
  selected: boolean;
  onSelect: (id: string) => void;
}

/**
 * Renders one listing as a row, with its schedule rather than a single session.
 *
 * @param props The listing, how many sessions fall in the window, selection
 *   state and the select handler.
 * @returns A selectable list item.
 */
export function ListingCard({
  listing,
  sessionCount,
  selected,
  onSelect,
}: ListingCardProps) {
  const showVenue = listing.venue.name !== listing.title;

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
        <span className="flex items-start gap-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-stone-900">
              {listing.title}
            </span>

            <span className="block truncate text-xs text-stone-500">
              {showVenue ? `${listing.venue.name} · ` : ""}
              {listing.venue.borough}
            </span>

            {listing.schedule ? (
              <span className="mt-0.5 block truncate text-xs text-stone-500">
                {describeSchedule(listing.schedule)}
              </span>
            ) : (
              <span className="mt-0.5 block truncate text-xs font-medium text-amber-700">
                No date or time listed
              </span>
            )}

            {listing.tags.length > 0 ? (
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
            ) : null}
          </span>

          {sessionCount > 1 ? (
            <span className="shrink-0 rounded-md bg-teal-50 px-1.5 py-0.5 text-[11px] font-semibold text-teal-800">
              {sessionCount} sessions
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}
