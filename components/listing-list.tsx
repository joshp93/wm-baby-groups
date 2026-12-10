"use client";

import { useMemo } from "react";
import { formatDayHeading, type ListingSummary } from "@/lib/listings";
import type { Listing } from "@/lib/types";
import { ListingCard } from "./listing-card";

interface ListingListProps {
  summaries: ListingSummary[];
  undated: Listing[];
  today: Date | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

interface DayGroup {
  key: string;
  heading: string;
  items: ListingSummary[];
}

/**
 * Renders one row per listing, grouped under the day of its next session, with
 * undated listings collected at the end.
 *
 * @param props Listing summaries, undated listings, the reference date,
 *   selection and handler.
 * @returns The grouped list.
 */
export function ListingList({
  summaries,
  undated,
  today,
  selectedId,
  onSelect,
}: ListingListProps) {
  const groups = useMemo<DayGroup[]>(() => {
    const result: DayGroup[] = [];

    for (const summary of summaries) {
      const key = summary.next.start.toISOString().slice(0, 10);
      const current = result.at(-1);

      if (current?.key === key) {
        current.items.push(summary);
        continue;
      }

      result.push({
        key,
        heading: today ? formatDayHeading(summary.next.start, today) : key,
        items: [summary],
      });
    }

    return result;
  }, [summaries, today]);

  if (summaries.length === 0 && undated.length === 0) {
    return (
      <div className="px-6 py-12 text-center">
        <p className="text-sm font-medium text-stone-700">Nothing matches</p>
        <p className="mt-1 text-xs text-stone-500">
          Try clearing a filter or searching for a different area.
        </p>
      </div>
    );
  }

  return (
    <div>
      {groups.map((group) => (
        <section key={group.key}>
          <h2 className="sticky top-0 z-10 border-b border-stone-100 bg-stone-50/95 px-4 py-2 text-[11px] font-semibold tracking-wide text-stone-500 uppercase backdrop-blur">
            {group.heading}
          </h2>
          <ul>
            {group.items.map((summary) => (
              <ListingCard
                key={summary.listing.id}
                listing={summary.listing}
                sessionCount={summary.occurrences.length}
                selected={selectedId === summary.listing.id}
                onSelect={onSelect}
              />
            ))}
          </ul>
        </section>
      ))}

      {undated.length > 0 ? (
        <section>
          <h2 className="sticky top-0 z-10 border-b border-stone-100 bg-stone-50/95 px-4 py-2 text-[11px] font-semibold tracking-wide text-stone-500 uppercase backdrop-blur">
            No date or time listed
          </h2>
          <ul>
            {undated.map((listing) => (
              <ListingCard
                key={listing.id}
                listing={listing}
                sessionCount={0}
                selected={selectedId === listing.id}
                onSelect={onSelect}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
