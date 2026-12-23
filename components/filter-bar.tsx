"use client";

import { useState } from "react";
import { AGE_BANDS } from "@/lib/listings";
import { activityTags } from "@/lib/tags";
import type { Filters } from "@/lib/types";
import { DayDateFilter } from "./day-date-filter";
import { FreeTextFilter } from "./free-text-filter";
import { LocationSearch } from "./location-search";

interface FilterBarProps {
  filters: Filters;
  resultCount: number;
  onChange: (patch: Partial<Filters>) => void;
  onReset: () => void;
  showLocation?: boolean;
  resultSuffix?: string;
  /** `bar` lays controls and chips out horizontally for the desktop top bar. */
  variant?: "stacked" | "bar";
  /** Hide the inline result count when the page renders it under the results. */
  showResultCount?: boolean;
}

const CHIP_BASE =
  "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors";
const CHIP_OFF =
  "border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-900";
const CHIP_ON = "border-teal-700 bg-teal-700 text-white";

/**
 * Renders the address, day/date, free-text and time-range filters, then the
 * free-only, age and activity chips.
 *
 * @param props Current filters, result count, change handlers and layout.
 * @returns The filter panel or top bar.
 */
export function FilterBar({
  filters,
  resultCount,
  onChange,
  onReset,
  showLocation = true,
  resultSuffix = "in the next two weeks",
  variant = "stacked",
  showResultCount = true,
}: FilterBarProps) {
  const isBar = variant === "bar";
  const [resetToken, setResetToken] = useState(0);
  const hasFilters =
    filters.query !== "" ||
    filters.days.length > 0 ||
    filters.date !== null ||
    filters.timeFrom !== null ||
    filters.timeTo !== null ||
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

  const timeClass =
    "rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 text-sm text-stone-900 outline-none focus:border-teal-600 focus:bg-white focus:ring-2 focus:ring-teal-600/20";

  const resultText = (
    <p className={`text-xs text-stone-500 ${isBar ? "shrink-0" : ""}`}>
      <span className="font-semibold text-stone-800">{resultCount}</span>{" "}
      {resultCount === 1 ? "listing" : "listings"}
      {resultSuffix ? ` ${resultSuffix}` : ""}
    </p>
  );

  const chipClass = (active: boolean) =>
    `${CHIP_BASE} shrink-0 ${active ? CHIP_ON : CHIP_OFF}`;

  const freeOnlyChip = (
    <button
      type="button"
      onClick={() => onChange({ freeOnly: !filters.freeOnly })}
      aria-pressed={filters.freeOnly}
      className={chipClass(filters.freeOnly)}
    >
      Free only
    </button>
  );

  const ageChips = AGE_BANDS.map((band) => (
    <button
      key={band.id}
      type="button"
      onClick={() =>
        onChange({
          ageBand: filters.ageBand === band.id ? null : band.id,
        })
      }
      aria-pressed={filters.ageBand === band.id}
      className={chipClass(filters.ageBand === band.id)}
    >
      {band.label}
    </button>
  ));

  const tagChips = activityTags().map((tag) => (
    <button
      key={tag}
      type="button"
      onClick={() => toggleTag(tag)}
      aria-pressed={filters.tags.includes(tag)}
      className={chipClass(filters.tags.includes(tag))}
    >
      {tag}
    </button>
  ));

  const clearButton = hasFilters ? (
    <button
      type="button"
      onClick={reset}
      className={`shrink-0 text-xs font-medium text-teal-700 underline-offset-2 hover:underline ${
        isBar ? "pb-2.5" : ""
      }`}
    >
      Clear
    </button>
  ) : null;

  return (
    <div
      className={
        isBar
          ? "flex flex-col gap-2 border-b border-stone-200 bg-white px-4 py-2.5"
          : "space-y-3 border-b border-stone-200 bg-white p-4 lg:max-h-[65dvh] lg:overflow-y-auto"
      }
    >
      <div className={isBar ? "flex flex-wrap items-end gap-2" : "space-y-3"}>
        {showLocation ? (
          <div className={isBar ? "min-w-[260px] flex-[1.3]" : ""}>
            <LocationSearch
              key={resetToken}
              location={filters.location}
              radiusMiles={filters.radiusMiles}
              onLocationChange={(location) => onChange({ location })}
              onRadiusChange={(radiusMiles) => onChange({ radiusMiles })}
              compact={isBar}
            />
          </div>
        ) : null}

        <div className={isBar ? "min-w-[250px] flex-[1.4]" : ""}>
          <DayDateFilter
            date={filters.date}
            days={filters.days}
            onChange={onChange}
          />
        </div>

        {isBar ? (
          <FreeTextFilter
            value={filters.query}
            onChange={(query) => onChange({ query })}
          />
        ) : (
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
        )}

        <div className={isBar ? "flex shrink-0 items-end gap-2" : "space-y-2"}>
          <div
            className={
              isBar ? "flex items-end gap-1.5" : "grid grid-cols-2 gap-2"
            }
          >
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-stone-600">
              From
              <input
                type="time"
                value={filters.timeFrom ?? ""}
                onChange={(event) =>
                  onChange({ timeFrom: event.target.value || null })
                }
                title="Earliest start time"
                className={timeClass}
              />
            </label>
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-stone-600">
              To
              <input
                type="time"
                value={filters.timeTo ?? ""}
                onChange={(event) =>
                  onChange({ timeTo: event.target.value || null })
                }
                title="Latest start time"
                className={timeClass}
              />
            </label>
          </div>
          {clearButton}
        </div>
      </div>

      {isBar ? (
        <div className="flex items-center gap-3">
          <div className="flex flex-1 flex-wrap items-center gap-1.5">
            {freeOnlyChip}
            {ageChips}
            {tagChips}
          </div>
          {showResultCount ? resultText : null}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {freeOnlyChip}
            {ageChips}
          </div>
          <div className="flex flex-wrap gap-2">{tagChips}</div>
          {showResultCount ? resultText : null}
        </>
      )}
    </div>
  );
}
