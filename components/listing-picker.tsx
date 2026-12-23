"use client";

interface ListingPickerItem {
  id: string;
  title: string;
}

interface ListingPickerProps {
  listings: ListingPickerItem[];
  onSelect: (id: string) => void;
  onClose: () => void;
  className?: string;
}

/**
 * Disambiguation card shown when several listings share the same map point.
 * Lists only event titles; choosing one opens its full detail card.
 *
 * @param props Candidate listings, selection and close handlers.
 * @returns The picker card.
 */
export function ListingPicker({
  listings,
  onSelect,
  onClose,
  className = "max-h-full",
}: ListingPickerProps) {
  return (
    <article
      className={`flex flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-[0_18px_50px_-12px_rgba(28,25,23,0.35)] ${className}`}
    >
      <div className="flex items-start gap-3 border-b border-stone-100 p-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-base leading-snug font-semibold text-stone-900">
            Choose a listing
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close listing choice"
          className="-mt-1 -mr-1 rounded-full p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
        >
          <svg viewBox="0 0 20 20" aria-hidden="true" className="size-4">
            <path
              d="M5 5l10 10M15 5L5 15"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>

      <ul className="min-h-0 flex-1 divide-y divide-stone-100 overflow-y-auto">
        {listings.map((listing) => (
          <li key={listing.id}>
            <button
              type="button"
              onClick={() => onSelect(listing.id)}
              className="block w-full px-4 py-3 text-left text-sm font-medium text-stone-800 transition-colors hover:bg-stone-50"
            >
              {listing.title}
            </button>
          </li>
        ))}
      </ul>
    </article>
  );
}
