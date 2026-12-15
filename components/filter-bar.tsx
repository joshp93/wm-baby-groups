"use client";

import { useState } from "react";
import { AGE_BANDS, DAY_LABELS } from "@/lib/listings";
import { activityTags } from "@/lib/tags";
import type { Filters } from "@/lib/types";
import { LocationSearch } from "./location-search";

interface FilterBarProps {
  filters: Filters;
  resultCount: number;
  onChange: (patch: Partial<Filters>) => void;
  onReset: () => void;
  showLocation?: boolean;
  resultSuffix?: string;
}

const CHIP_BASE =
  "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors";
const CHIP_OFF =
  "border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-900";
const CHIP_ON = "border-teal-700 bg-teal-700 text-white";

/**
 * Renders the search box, optional address/radius filter, day and age
 * selectors, activity chips and the free toggle.
 *
 * @param props Current filters, result count and change handlers.
 * @returns The filter panel.
 */
export function FilterBar({
  filters,
  resultCount,
  onChange,
  onReset,
  showLocation = true,
  resultSuffix = "in the next two weeks",
}: FilterBarProps) {
  const [resetToken, setResetToken] = useState(0);
  const hasFilters =
    filters.query !== "" ||
    filters.day !== null ||
    filters.ageBand !== null ||
    filters.freeOnly ||
    filters.tags.length > 0 ||
    filters.location !== null;

  const toggleTag = (tag: string) => {
    onChange({
      tags: filters.tags.includes(tag)
        ? filters.tags.filter((candidate) => candidate !== tag)
        : [...filters.tags, tag],
    });
  };

  const reset = () => {
    setResetToken((token) => token + 1);
    onReset();
  };

  return (
    <div className="space-y-3 border-b border-stone-200 bg-white p-4 lg:max-h-[65dvh] lg:overflow-y-auto">
      {showLocation ? (
        <LocationSearch
          key={resetToken}
          location={filters.location}
          radiusMiles={filters.radiusMiles}
          onLocationChange={(location) => onChange({ location })}
          onRadiusChange={(radiusMiles) => onChange({ radiusMiles })}
        />
      ) : null}

      <label className="relative block">
        <span className="sr-only">Free text filter</span>
        <svg
          viewBox="0 0 20 20"
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-stone-400"
        >
          <path
            d="m14.5 14.5 3 3M9 15A6 6 0 1 0 9 3a6 6 0 0 0 0 12Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
        <input
          type="search"
          value={filters.query}
          onChange={(event) => onChange({ query: event.target.value })}
          placeholder="Free text filter"
          className="w-full rounded-xl border border-stone-200 bg-stone-50 py-2.5 pr-3 pl-9 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:ring-2 focus:ring-teal-600/20"
        />
      </label>

      <div className="flex items-center gap-2">
        <label className="flex-1">
          <span className="sr-only">Day of the week</span>
          <select
            value={filters.day ?? ""}
            onChange={(event) =>
              onChange({
                day: event.target.value === "" ? null : Number(event.target.value),
              })
            }
            className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 outline-none focus:border-teal-600"
          >
            <option value="">Any day</option>
            {DAY_LABELS.map((label, index) => (
              <option key={label} value={index}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={() => onChange({ freeOnly: !filters.freeOnly })}
          aria-pressed={filters.freeOnly}
          className={`${CHIP_BASE} shrink-0 ${filters.freeOnly ? CHIP_ON : CHIP_OFF}`}
        >
          Free only
        </button>

        {hasFilters ? (
          <button
            type="button"
            onClick={reset}
            className="shrink-0 text-xs font-medium text-teal-700 underline-offset-2 hover:underline"
          >
            Clear
          </button>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {AGE_BANDS.map((band) => (
          <button
            key={band.id}
            type="button"
            onClick={() =>
              onChange({ ageBand: filters.ageBand === band.id ? null : band.id })
            }
            aria-pressed={filters.ageBand === band.id}
            className={`${CHIP_BASE} shrink-0 ${
              filters.ageBand === band.id ? CHIP_ON : CHIP_OFF
            }`}
          >
            {band.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {activityTags().map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() => toggleTag(tag)}
            aria-pressed={filters.tags.includes(tag)}
            className={`${CHIP_BASE} shrink-0 ${
              filters.tags.includes(tag) ? CHIP_ON : CHIP_OFF
            }`}
          >
            {tag}
          </button>
        ))}
      </div>

      <p className="text-xs text-stone-500">
        <span className="font-semibold text-stone-800">{resultCount}</span>{" "}
        {resultCount === 1 ? "listing" : "listings"}
        {resultSuffix ? ` ${resultSuffix}` : ""}
      </p>
    </div>
  );
}
