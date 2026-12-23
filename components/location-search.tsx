"use client";

import { useEffect, useRef, useState } from "react";
import {
  resolveLocation,
  suggestLocations,
  type LocationSuggestion,
} from "@/lib/geocoder";
import type { LocationFilter } from "@/lib/types";

interface LocationSearchProps {
  location: LocationFilter | null;
  radiusMiles: number;
  onLocationChange: (location: LocationFilter | null) => void;
  onRadiusChange: (radiusMiles: number) => void;
  /** Renders the input and radius on one line for the top filter bar. */
  compact?: boolean;
}

const RADIUS_OPTIONS = [1, 2, 3, 5, 10, 15, 20];

/**
 * Address/postcode autocomplete with a radius selector.
 *
 * @param props Current location, radius, handlers and compact-layout flag.
 * @returns The location filter controls.
 */
export function LocationSearch({
  location,
  radiusMiles,
  onLocationChange,
  onRadiusChange,
  compact = false,
}: LocationSearchProps) {
  const [query, setQuery] = useState(location?.label ?? "");
  const [suggestions, setSuggestions] = useState<LocationSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [resolving, setResolving] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const lookupRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if ((location && trimmed === location.label) || trimmed.length < 2) {
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      suggestLocations(trimmed, controller.signal)
        .then((results) => {
          if (controller.signal.aborted) return;
          setSuggestions(results);
          setHighlight(results.length > 0 ? 0 : -1);
          setOpen(true);
          setLoading(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setSuggestions([]);
          setOpen(true);
          setLoading(false);
        });
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, location]);

  useEffect(() => {
    return () => lookupRef.current?.abort();
  }, []);

  const choose = async (suggestion: LocationSuggestion) => {
    setOpen(false);
    setSuggestions([]);
    setLoading(false);
    setResolving(true);
    lookupRef.current?.abort();
    const controller = new AbortController();
    lookupRef.current = controller;

    try {
      const resolved = await resolveLocation(suggestion, controller.signal);
      if (!resolved) {
        setQuery(suggestion.label);
        return;
      }
      setQuery(resolved.label);
      onLocationChange(resolved);
    } catch {
      if (!controller.signal.aborted) setQuery(suggestion.label);
    } finally {
      if (!controller.signal.aborted) setResolving(false);
    }
  };

  const clearLocation = () => {
    onLocationChange(null);
    setQuery("");
    setSuggestions([]);
    setOpen(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || suggestions.length === 0) {
      if (event.key === "Escape") setOpen(false);
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((current) =>
        Math.min(suggestions.length - 1, Math.max(-1, current) + 1),
      );
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((current) => Math.max(0, current - 1));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      void choose(suggestions[highlight] ?? suggestions[0]);
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
    }
  };

  const searchArea = (
    <div className="relative min-w-0 flex-1">
      <label className="relative block">
        <span className="sr-only">Filter by address or postcode</span>
        <svg
          viewBox="0 0 20 20"
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-stone-400"
        >
          <path
            d="M10 17s5-4.4 5-8a5 5 0 1 0-10 0c0 3.6 5 8 5 8Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <circle cx="10" cy="9" r="1.6" fill="currentColor" />
        </svg>
        <input
          type="search"
          value={query}
          onChange={(event) => {
            const next = event.target.value;
            setQuery(next);
            setSuggestions([]);
            setOpen(false);
            if (next.trim().length < 2) setLoading(false);
            if (location) onLocationChange(null);
          }}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Filter by address or postcode"
          autoComplete="off"
          className="w-full rounded-xl border border-stone-200 bg-stone-50 py-2.5 pr-3 pl-9 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:ring-2 focus:ring-teal-600/20"
        />
        {loading || resolving ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-3 size-3.5 -translate-y-1/2 animate-spin rounded-full border-2 border-stone-300 border-t-teal-700"
          />
        ) : null}
      </label>

      {open ? (
        <ul
          role="listbox"
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-48 overflow-y-auto rounded-xl border border-stone-200 bg-white py-1 shadow-xl"
        >
          {suggestions.length > 0 ? (
            suggestions.map((suggestion, index) => (
              <li key={suggestion.id} role="option" aria-selected={index === highlight}>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => void choose(suggestion)}
                  className={`block w-full px-3 py-2 text-left text-xs leading-snug ${
                    index === highlight
                      ? "bg-teal-50 text-teal-900"
                      : "text-stone-700"
                  }`}
                >
                  {suggestion.label}
                </button>
              </li>
            ))
          ) : (
            <li className="px-3 py-2 text-xs text-stone-500">
              {loading
                ? "Searching…"
                : "No matching addresses — try including the postcode"}
            </li>
          )}
        </ul>
      ) : null}
    </div>
  );

  const radiusSelect = (
    <label className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-stone-600">
      Within
      <select
        value={radiusMiles}
        onChange={(event) => onRadiusChange(Number(event.target.value))}
        disabled={!location}
        className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 text-sm text-stone-900 outline-none focus:border-teal-600 focus:bg-white focus:ring-2 focus:ring-teal-600/20 disabled:cursor-not-allowed disabled:bg-stone-100 disabled:text-stone-400"
      >
        {RADIUS_OPTIONS.map((miles) => (
          <option key={miles} value={miles}>
            {miles} {miles === 1 ? "mile" : "miles"}
          </option>
        ))}
      </select>
    </label>
  );

  if (compact) {
    return (
      <div ref={containerRef} className="flex min-w-0 items-center gap-2">
        {searchArea}
        {radiusSelect}
        {location ? (
          <button
            type="button"
            onClick={clearLocation}
            aria-label="Clear address"
            title="Clear address"
            className="shrink-0 rounded-lg px-1.5 py-1 text-sm leading-none text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            ×
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="space-y-2">
      {searchArea}
      <div className="flex items-center gap-2">
        {radiusSelect}
        {location ? (
          <button
            type="button"
            onClick={clearLocation}
            className="text-xs font-medium text-teal-700 underline-offset-2 hover:underline"
          >
            Clear address
          </button>
        ) : (
          <span className="text-[11px] text-stone-400">Anywhere</span>
        )}
      </div>
    </div>
  );
}
