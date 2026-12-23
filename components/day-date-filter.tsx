"use client";

import { useMemo, useRef, useState } from "react";
import {
  matchWeekdays,
  parseDateInput,
  WEEKDAY_LABELS,
  type ParsedDate,
} from "@/lib/day-date-parse";
import type { Filters } from "@/lib/types";

interface DayDateFilterProps {
  date: string | null;
  days: number[];
  onChange: (patch: Partial<Filters>) => void;
}

type Suggestion =
  | { kind: "date"; parsed: ParsedDate; key: string; label: string }
  | { kind: "day"; day: number; key: string; label: string };

/**
 * Combined day/date filter: active weekday or exact-date chips plus a free-text
 * input that recognises day names and several date formats.
 *
 * @param props Current date/days filters and change handler.
 * @returns The day/date filter box.
 */
export function DayDateFilter({ date, days, onChange }: DayDateFilterProps) {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const pickerRef = useRef<HTMLInputElement>(null);

  const suggestions = useMemo<Suggestion[]>(() => {
    const trimmed = text.trim();
    if (trimmed.length < 2) return [];

    const result: Suggestion[] = [];
    const parsed = parseDateInput(trimmed);
    if (parsed) {
      result.push({
        kind: "date",
        parsed,
        key: `date:${parsed.dateKey}`,
        label: parsed.label,
      });
    }
    for (const day of matchWeekdays(trimmed)) {
      result.push({
        kind: "day",
        day,
        key: `day:${day}`,
        label: WEEKDAY_LABELS[day],
      });
    }
    return result;
  }, [text]);

  const dateChip = useMemo(() => {
    if (!date) return null;
    return parseDateInput(date)?.chip ?? date;
  }, [date]);

  const applySuggestion = (suggestion: Suggestion) => {
    if (suggestion.kind === "date") {
      onChange({ date: suggestion.parsed.dateKey, days: [] });
    } else {
      onChange({
        date: null,
        days: [...new Set([...days, suggestion.day])].sort((a, b) => a - b),
      });
    }
    setText("");
    setHighlight(0);
  };

  const removeDay = (day: number) => {
    onChange({ days: days.filter((candidate) => candidate !== day) });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((current) =>
        Math.min(suggestions.length - 1, Math.max(0, current + 1)),
      );
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((current) => Math.max(0, current - 1));
      return;
    }
    if (event.key === "Enter") {
      if (suggestions.length > 0) {
        event.preventDefault();
        applySuggestion(
          suggestions[Math.min(highlight, suggestions.length - 1)] ?? suggestions[0],
        );
      }
      return;
    }
    if (event.key === "Escape") {
      setText("");
      setFocused(false);
      return;
    }
    if (event.key === "Backspace" && text === "") {
      if (days.length > 0) {
        onChange({ days: days.slice(0, -1) });
      } else if (date) {
        onChange({ date: null });
      }
    }
  };

  const openPicker = () => {
    const picker = pickerRef.current;
    if (!picker) return;
    try {
      picker.showPicker();
    } catch {
      picker.focus();
      picker.click();
    }
  };

  const open = focused && text.trim().length >= 2;

  return (
    <div className="relative min-w-0">
      <div className="flex min-h-[42px] w-full flex-wrap items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-sm focus-within:border-teal-600 focus-within:bg-white focus-within:ring-2 focus-within:ring-teal-600/20">
        {days.map((day) => (
          <span
            key={day}
            className="inline-flex items-center gap-1 rounded-full bg-teal-700 px-2 py-0.5 text-[11px] font-semibold text-white"
          >
            {WEEKDAY_LABELS[day]}
            <button
              type="button"
              onClick={() => removeDay(day)}
              aria-label={`Remove ${WEEKDAY_LABELS[day]} filter`}
              className="leading-none text-white/80 hover:text-white"
            >
              ×
            </button>
          </span>
        ))}

        {date && dateChip ? (
          <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-teal-700 px-2 py-0.5 text-[11px] font-semibold text-white">
            <span className="truncate">{dateChip}</span>
            <button
              type="button"
              onClick={() => onChange({ date: null })}
              aria-label="Remove date filter"
              className="leading-none text-white/80 hover:text-white"
            >
              ×
            </button>
          </span>
        ) : null}

        <input
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setHighlight(0);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            window.setTimeout(() => setFocused(false), 120);
          }}
          onKeyDown={handleKeyDown}
          placeholder={
            date
              ? "Type a day to replace the date…"
              : days.length > 0
                ? "Add another day or a date…"
                : "Day or date, e.g. Wed or 22/12/2026"
          }
          aria-label="Filter by day or date"
          autoComplete="off"
          className="min-w-[7.5rem] flex-1 bg-transparent py-0.5 text-sm text-stone-900 outline-none placeholder:text-stone-400"
        />

        <button
          type="button"
          onClick={openPicker}
          aria-label="Pick an exact date"
          title="Pick an exact date"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-200 hover:text-stone-900"
        >
          <svg viewBox="0 0 20 20" aria-hidden="true" className="size-4">
            <rect
              x="3"
              y="4.5"
              width="14"
              height="12.5"
              rx="2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
            <path
              d="M3 8h14M7 2.5v4M13 2.5v4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <input
          ref={pickerRef}
          type="date"
          value={date ?? ""}
          onChange={(event) => {
            const value = event.target.value || null;
            onChange(value ? { date: value, days: [] } : { date: null });
            setText("");
          }}
          tabIndex={-1}
          aria-hidden="true"
          className="pointer-events-none absolute right-3 bottom-1.5 h-px w-px opacity-0"
        />
      </div>

      {open ? (
        <ul
          role="listbox"
          className="absolute inset-x-0 top-full z-40 mt-1 max-h-48 overflow-y-auto rounded-xl border border-stone-200 bg-white py-1 shadow-xl"
        >
          {suggestions.length > 0 ? (
            suggestions.map((suggestion, index) => (
              <li
                key={suggestion.key}
                role="option"
                aria-selected={index === highlight}
              >
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => applySuggestion(suggestion)}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs leading-snug ${
                    index === highlight
                      ? "bg-teal-50 text-teal-900"
                      : "text-stone-700"
                  }`}
                >
                  <span>{suggestion.label}</span>
                  {suggestion.kind === "day" && days.includes(suggestion.day) ? (
                    <span className="text-[11px] text-stone-400">already applied</span>
                  ) : null}
                </button>
              </li>
            ))
          ) : (
            <li className="px-3 py-2 text-xs text-stone-500">
              No matching day or date — try &ldquo;Wed&rdquo; or 22/12/2026.
            </li>
          )}
        </ul>
      ) : null}
    </div>
  );
}
