"use client";

import { useEffect, useRef, useState } from "react";

interface FreeTextFilterProps {
  value: string;
  onChange: (value: string) => void;
}

const PLACEHOLDER = "Free text filter";
const COLLAPSED_WIDTH = 42;

/**
 * Desktop free-text search that collapses to an icon-only square when empty,
 * expands to the full placeholder on focus, and otherwise fits its value up to
 * the placeholder width.
 *
 * @param props Current query value and change handler.
 * @returns The animated free-text input.
 */
export function FreeTextFilter({ value, onChange }: FreeTextFilterProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [metrics, setMetrics] = useState({ placeholder: 180, value: 0 });

  useEffect(() => {
    let cancelled = false;
    const frame = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const input = inputRef.current;
      if (!input) return;

      const style = window.getComputedStyle(input);
      const border =
        Number.parseFloat(style.borderLeftWidth) +
        Number.parseFloat(style.borderRightWidth);
      const paddingLeft = Number.parseFloat(style.paddingLeft);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      const measure = (text: string) => {
        if (!context || !text) return 0;
        context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        return context.measureText(text).width;
      };

      const placeholderChrome = paddingLeft + 12 + border;
      const valueChrome = paddingLeft + 28 + border;
      setMetrics({
        placeholder: Math.ceil(measure(PLACEHOLDER) + placeholderChrome) + 2,
        value: value ? Math.ceil(measure(value) + valueChrome) + 4 : 0,
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [value]);

  const maxWidth = metrics.placeholder;
  const collapsed = !focused && !value;
  const width = focused
    ? maxWidth
    : value
      ? Math.min(maxWidth, Math.max(COLLAPSED_WIDTH, metrics.value))
      : COLLAPSED_WIDTH;

  return (
    <label
      className="relative block shrink-0 transition-[width] duration-200 ease-out"
      style={{ width }}
    >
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
        ref={inputRef}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={focused || value ? PLACEHOLDER : ""}
        aria-label={PLACEHOLDER}
        className={`w-full rounded-xl border border-stone-200 bg-stone-50 py-2.5 pl-9 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:ring-2 focus:ring-teal-600/20 ${
          collapsed ? "pr-0" : value ? "pr-7" : "pr-3"
        }`}
      />
      {value ? (
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChange("")}
          aria-label="Clear free text filter"
          title="Clear free text filter"
          className="absolute top-1/2 right-2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-sm leading-none text-stone-400 hover:bg-stone-200 hover:text-stone-700"
        >
          ×
        </button>
      ) : null}
    </label>
  );
}
