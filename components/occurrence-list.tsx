"use client";

import { useMemo } from "react";
import { formatDayHeading } from "@/lib/listings";
import type { Occurrence } from "@/lib/types";
import { ListingCard } from "./listing-card";

interface OccurrenceListProps {
  occurrences: Occurrence[];
  today: Date | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

interface DayGroup {
  key: string;
  heading: string;
  items: Occurrence[];
}

/**
 * Renders sessions grouped under day headings.
 *
 * @param props Sessions, the reference date, selection state and the handler.
 * @returns The grouped results list.
 */
export function OccurrenceList({
  occurrences,
  today,
  selectedId,
  onSelect,
}: OccurrenceListProps) {
  const groups = useMemo<DayGroup[]>(() => {
    const result: DayGroup[] = [];

    for (const occurrence of occurrences) {
      const key = occurrence.start.toISOString().slice(0, 10);
      const current = result.at(-1);

      if (current?.key === key) {
        current.items.push(occurrence);
        continue;
      }

      result.push({
        key,
        heading: today ? formatDayHeading(occurrence.start, today) : key,
        items: [occurrence],
      });
    }

    return result;
  }, [occurrences, today]);

  if (occurrences.length === 0) {
    return (
      <div className="px-6 py-12 text-center">
        <p className="text-sm font-medium text-stone-700">No sessions match</p>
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
            {group.items.map((occurrence) => (
              <ListingCard
                key={`${occurrence.listing.id}-${occurrence.start.toISOString()}`}
                occurrence={occurrence}
                selected={selectedId === occurrence.listing.id}
                onSelect={onSelect}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
