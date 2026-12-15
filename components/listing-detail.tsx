"use client";

import { describeSchedule } from "@/lib/schedule";
import { formatTimeRange, formatVerified } from "@/lib/listings";
import { isWebUrl } from "@/lib/links";
import type { Listing, Occurrence } from "@/lib/types";

interface ListingDetailProps {
  listing: Listing;
  sessions: Occurrence[];
  today: Date;
  onClose: () => void;
  className?: string;
}

const SESSION_DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
});

/**
 * Renders the detail card for a selected listing.
 *
 * @param props The listing, its upcoming sessions, the reference date and a
 *   close handler.
 * @returns The detail card.
 */
export function ListingDetail({
  listing,
  sessions,
  today,
  onClose,
  className = "max-h-full",
}: ListingDetailProps) {
  const { venue, contact } = listing;
  const address = [...venue.addressLines, venue.postcode].join(", ");
  const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    [venue.name, address].filter(Boolean).join(", "),
  )}`;
  // Directions need a street; a postcode centroid lands on a nearby building.
  const canDirect = venue.addressLines.length > 0;

  return (
    <article
      className={`flex flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-[0_18px_50px_-12px_rgba(28,25,23,0.35)] ${className}`}
    >
      <div className="flex items-start gap-3 border-b border-stone-100 p-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-base leading-snug font-semibold text-stone-900">
            {listing.title}
          </h2>
          <p className="mt-0.5 text-xs text-stone-500">
            {venue.name === listing.title
              ? venue.borough
              : `${venue.name} · ${venue.borough}`}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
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

      <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
        {listing.description ? (
          <p className="text-stone-700">{listing.description}</p>
        ) : null}

        {listing.tags.length > 0 ? (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {listing.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600"
              >
                {tag}
              </span>
            ))}
          </div>
        ) : null}

        {listing.schedule ? null : (
          <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
            Date and time information isn&apos;t available for this listing.
            {contact ? " Contact the organiser to confirm." : ""}
          </p>
        )}

        <dl className="mt-4 space-y-3">
          {listing.schedule ? (
            <div>
              <dt className="text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
                Runs
              </dt>
              <dd className="mt-1 text-stone-700">
                {describeSchedule(listing.schedule)}
              </dd>
            </div>
          ) : null}

          {listing.schedule ? (
            <div>
              <dt className="text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
                Next sessions
              </dt>
              <dd className="mt-1 space-y-0.5 text-stone-700">
                {sessions.slice(0, 6).map((session) => (
                  <p key={session.start.toISOString()} className="tabular-nums">
                    <span className="font-medium text-stone-900">
                      {SESSION_DATE_FORMAT.format(session.start)}
                    </span>{" "}
                    {formatTimeRange(session.start, session.end)}
                  </p>
                ))}
                {sessions.length > 6 ? (
                  <p className="text-xs text-stone-500">
                    and {sessions.length - 6} more in the next two weeks
                  </p>
                ) : null}
              </dd>
            </div>
          ) : null}

          <div>
            <dt className="text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
              Where
            </dt>
            <dd className="mt-1 text-stone-700">
              {venue.name}
              <br />
              {address}
              {canDirect ? (
                <a
                  href={directionsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 block w-fit text-xs font-semibold text-teal-700 hover:underline"
                >
                  Directions
                </a>
              ) : null}
            </dd>
          </div>

          <div>
            <dt className="text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
              Cost
            </dt>
            <dd className="mt-1 text-stone-700">
                {listing.price.isFree ? "Free" : listing.price.label}
              </dd>
          </div>

          {contact && (contact.phone || contact.email) ? (
            <div>
              <dt className="text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
                Contact
              </dt>
              <dd className="mt-1 space-y-0.5 text-stone-700">
                {contact.phone ? (
                  <a
                    href={`tel:${contact.phone.replaceAll(" ", "")}`}
                    className="block font-medium text-teal-700 hover:underline"
                  >
                    {contact.phone}
                  </a>
                ) : null}
                {contact.email ? (
                  <a
                    href={`mailto:${contact.email}`}
                    className="block text-teal-700 hover:underline"
                  >
                    {contact.email}
                  </a>
                ) : null}
              </dd>
            </div>
          ) : null}
        </dl>

        <p className="mt-4 rounded-lg bg-stone-50 px-3 py-2 text-[11px] text-stone-500">
          Taken from{" "}
          <a
            href={listing.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-stone-700 underline decoration-stone-300 underline-offset-2"
          >
            {listing.sourceName}
          </a>
          . {formatVerified(listing.lastVerifiedAt, today)} — always check with
          the organiser before travelling.
        </p>
      </div>

      <div className="flex gap-2 border-t border-stone-100 p-4">
        {listing.bookingUrl && isWebUrl(listing.bookingUrl) ? (
          <a
            href={listing.bookingUrl}
            target="_blank"
            rel="noreferrer"
            className="flex-1 rounded-xl bg-teal-700 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-teal-800"
          >
            Book a place
          </a>
        ) : listing.bookingUrl ? (
          <span className="flex-1 rounded-xl bg-teal-50 px-4 py-2.5 text-center text-sm font-semibold text-teal-900">
            {listing.bookingUrl}
          </span>
        ) : (
          <span className="flex-1 rounded-xl bg-stone-100 px-4 py-2.5 text-center text-sm font-medium text-stone-500">
            No booking link — drop in
          </span>
        )}
        <a
          href={listing.sourceUrl}
          target="_blank"
          rel="noreferrer"
          className="rounded-xl border border-stone-200 px-4 py-2.5 text-sm font-semibold text-stone-700 hover:bg-stone-50"
        >
          Source
        </a>
      </div>
    </article>
  );
}

