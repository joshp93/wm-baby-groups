import { MapApp } from "@/components/map-app";
import { kmlUrl } from "@/lib/snapshot-format";
import Link from "next/link";

/**
 * Page shell: a fixed header above the full-height map application.
 *
 * @returns The home page.
 */
export default function Home() {
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="z-40 flex items-center gap-3 border-b border-stone-200 bg-white/95 px-3 py-2.5 backdrop-blur sm:px-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-teal-700 text-white">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5">
            <path
              d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
            />
            <circle
              cx="12"
              cy="10"
              r="2.4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            />
          </svg>
        </span>

        <div className="min-w-0">
          <h1 className="truncate text-sm leading-tight font-semibold text-stone-900 sm:text-base">
            West Midlands Baby Groups
          </h1>
          <p className="hidden truncate text-[11px] text-stone-500 sm:block">
            Baby and toddler sessions across the seven boroughs
          </p>
        </div>

        <span className="hidden rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200/70 ring-inset md:inline">
          Beta
        </span>

        <nav className="ml-auto flex shrink-0 items-center gap-2">
          <Link
            href="/submit"
            className="hidden rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 sm:inline-flex"
          >
            Suggest a group
          </Link>
          <a
            href={kmlUrl()}
            download="west-midlands-baby-groups.kml"
            className="flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true" className="size-3.5 sm:hidden">
              <path
                d="M10 3v8m0 0 3-3m-3 3L7 8M4 14v2h12v-2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="sm:hidden">Google Maps</span>
            <span className="hidden sm:inline">Download for Google Maps</span>
          </a>
        </nav>
      </header>

      <main className="min-h-0 flex-1">
        <MapApp />
      </main>
    </div>
  );
}


