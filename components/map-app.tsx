"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { buildFeatures } from "@/lib/geojson";
import {
  countByStatus,
  dateFromKey,
  filterOccurrences,
  filterUndated,
  formatDateKey,
  summariseListings,
  WINDOW_DAYS,
} from "@/lib/listings";
import { buildOccurrences } from "@/lib/schedule";
import { parseSnapshot, snapshotUrl } from "@/lib/snapshot-format";
import type { Filters, Listing } from "@/lib/types";
import { useMounted } from "@/lib/use-mounted";
import { FilterBar } from "./filter-bar";
import { ListingDetail } from "./listing-detail";
import { ListingPicker } from "./listing-picker";
import { ListingList } from "./listing-list";
import { MapCanvas } from "./map-canvas";

const EMPTY_FILTERS: Filters = {
  query: "",
  days: [],
  date: null,
  timeFrom: null,
  timeTo: null,
  ageBand: null,
  freeOnly: false,
  tags: [],
  location: null,
  radiusMiles: 5,
};

/**
 * Composes the map, filters, results list and detail card, and owns the
 * selection and filter state shared between them.
 *
 * @param props The validated listings to render.
 * @returns The interactive map application.
 */
export function MapApp() {
  const mounted = useMounted();
  const today = useMemo(() => (mounted ? new Date() : null), [mounted]);
  const [listings, setListings] = useState<Listing[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;

    fetch(snapshotUrl(), { cache: "no-cache" })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json() as Promise<unknown>;
      })
      .then((payload) => {
        if (!cancelled) setListings(parseSnapshot(payload));
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(
            error instanceof Error ? error.message : "could not load listings",
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [reloadKey]);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [candidateIds, setCandidateIds] = useState<string[]>([]);
  const [sheetOpen, setSheetOpen] = useState(false);

  const all = useMemo(() => listings ?? [], [listings]);
  const statusCounts = useMemo(() => countByStatus(all), [all]);
  const published = useMemo(
    () => all.filter((listing) => listing.status === "published"),
    [all],
  );

  const occurrences = useMemo(() => {
    if (!today) return [];
    if (filters.date) {
      const selectedDate = dateFromKey(filters.date);
      return selectedDate ? buildOccurrences(published, selectedDate, 1) : [];
    }
    return buildOccurrences(published, today, WINDOW_DAYS);
  }, [published, today, filters.date]);

  const visible = useMemo(
    () => filterOccurrences(occurrences, filters),
    [occurrences, filters],
  );

  const summaries = useMemo(() => summariseListings(visible), [visible]);
  const undated = useMemo(
    () => (today ? filterUndated(published, filters) : []),
    [published, filters, today],
  );
  const features = useMemo(() => buildFeatures(visible, undated), [visible, undated]);

  const selectedListing = selectedId
    ? (all.find((listing) => listing.id === selectedId) ?? null)
    : null;

  const candidateListings = useMemo(() => {
    if (candidateIds.length === 0) return [];
    const byId = new Map(published.map((listing) => [listing.id, listing]));
    return candidateIds
      .map((id) => byId.get(id))
      .filter((listing): listing is Listing => Boolean(listing))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [candidateIds, published]);

  const selectedSessions = useMemo(
    () =>
      selectedId
        ? occurrences.filter((occurrence) => occurrence.listing.id === selectedId)
        : [],
    [occurrences, selectedId],
  );

  const handleSelect = useCallback((id: string | null) => {
    setSelectedId(id);
    setCandidateIds([]);
    if (id) setSheetOpen(false);
  }, []);

  const handleAmbiguous = useCallback((ids: string[]) => {
    setSelectedId(null);
    setCandidateIds(ids);
    setSheetOpen(false);
  }, []);

  const handleFilterChange = useCallback((patch: Partial<Filters>) => {
    setSelectedId(null);
    setCandidateIds([]);
    setFilters((current) => ({ ...current, ...patch }));
  }, []);

  const handleReset = useCallback(() => {
    setSelectedId(null);
    setCandidateIds([]);
    setFilters(EMPTY_FILTERS);
  }, []);

  const resultSuffix = filters.date
    ? `on ${formatDateKey(filters.date)}`
    : filters.timeFrom || filters.timeTo
      ? "matching your time filter"
      : "in the next two weeks";
  const resultCount = summaries.length + undated.length;
  const resultSummary = `${resultCount} ${resultCount === 1 ? "listing" : "listings"}${
    resultSuffix ? ` ${resultSuffix}` : ""
  }`;
  const reviewCount = statusCounts.needs_review ?? 0;

  const results = loadError ? (
    <div className="px-6 py-10 text-center">
      <p className="text-sm font-medium text-red-700">Couldn&apos;t load listings</p>
      <p className="mt-1 text-xs text-stone-500">{loadError}</p>
      <button
        type="button"
        onClick={() => {
          setLoadError(null);
          setReloadKey((key) => key + 1);
        }}
        className="mt-3 text-xs font-semibold text-teal-700 underline"
      >
        Try again
      </button>
    </div>
  ) : listings === null ? (
    <p className="px-6 py-10 text-center text-sm text-stone-500">
      Loading listings…
    </p>
  ) : (
    <ListingList
      summaries={summaries}
      undated={undated}
      today={today}
      selectedId={selectedId}
      onSelect={handleSelect}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="hidden shrink-0 lg:block">
        <FilterBar
          filters={filters}
          resultCount={resultCount}
          onChange={handleFilterChange}
          onReset={handleReset}
          resultSuffix={resultSuffix}
          variant="bar"
          showResultCount={false}
        />
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-[400px] shrink-0 flex-col border-r border-stone-200 bg-white lg:flex xl:w-[440px]">
          <div className="min-h-0 flex-1 overflow-y-auto">{results}</div>
          <footer className="border-t border-stone-200 bg-stone-50 px-4 py-2 text-[11px] text-stone-500">
            {resultSummary} · {reviewCount} records withheld pending review
          </footer>
        </aside>

        <div className="relative flex min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <MapCanvas
            features={features}
            selectedId={selectedId}
            location={filters.location}
            radiusMiles={filters.radiusMiles}
            onSelect={handleSelect}
            onAmbiguous={handleAmbiguous}
          />

          {selectedListing && today ? (
            <div className="pointer-events-none absolute bottom-4 left-4 z-30 hidden w-[380px] lg:block">
              <div className="pointer-events-auto">
                <ListingDetail
                  listing={selectedListing}
                  sessions={selectedSessions}
                  today={today}
                  onClose={() => handleSelect(null)}
                  className="max-h-[calc(100dvh-6rem)]"
                />
              </div>
            </div>
          ) : null}

          {selectedListing && today ? (
            <div className="absolute inset-x-0 bottom-0 z-30 h-[58dvh] p-3 lg:hidden">
              <ListingDetail
                listing={selectedListing}
                sessions={selectedSessions}
                today={today}
                onClose={() => handleSelect(null)}
              />
            </div>
          ) : null}

          {candidateListings.length > 0 ? (
            <div className="pointer-events-none absolute bottom-4 left-4 z-30 hidden w-[380px] lg:block">
              <div className="pointer-events-auto">
                <ListingPicker
                  listings={candidateListings}
                  onSelect={handleSelect}
                  onClose={() => handleSelect(null)}
                  className="max-h-[calc(100dvh-6rem)]"
                />
              </div>
            </div>
          ) : null}

          {candidateListings.length > 0 ? (
            <div className="absolute inset-x-0 bottom-0 z-30 p-3 lg:hidden">
              <ListingPicker
                listings={candidateListings}
                onSelect={handleSelect}
                onClose={() => handleSelect(null)}
                className="max-h-[58dvh]"
              />
            </div>
          ) : null}
        </div>

        {selectedListing || candidateListings.length > 0 ? null : (
          <div className="z-20 shrink-0 lg:hidden">
            <div className="rounded-t-2xl border-t border-stone-200 bg-white shadow-[0_-8px_30px_-12px_rgba(28,25,23,0.35)]">
              <button
                type="button"
                onClick={() => setSheetOpen((open) => !open)}
                aria-expanded={sheetOpen}
                className="flex w-full items-center justify-between gap-3 px-4 py-3"
              >
                <span className="flex items-center gap-2">
                  <span className="h-1 w-8 rounded-full bg-stone-300" />
                  <span className="text-sm font-semibold text-stone-900">
                    {summaries.length + undated.length} {summaries.length + undated.length === 1 ? "listing" : "listings"}
                  </span>
                </span>
                <span className="text-xs font-medium text-teal-700">
                  {sheetOpen ? "Hide list" : "Show list"}
                </span>
              </button>

              {sheetOpen ? (
                <div className="max-h-[52dvh] overflow-y-auto border-t border-stone-200">
                  <FilterBar
                    filters={filters}
                    resultCount={resultCount}
                    onChange={handleFilterChange}
                    onReset={handleReset}
                    resultSuffix={resultSuffix}
                    showResultCount={false}
                  />
                  {results}
                  <p className="border-t border-stone-200 bg-stone-50 px-4 py-2 text-[11px] text-stone-500">
                    {resultSummary} · {reviewCount} records withheld pending review
                  </p>
                </div>
              ) : null}
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}





