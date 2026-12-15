"use client";

import { httpsCallable } from "firebase/functions";
import Link from "next/link";
import { useState } from "react";
import { AddressSearchField } from "@/components/address-search-field";
import { TAGS } from "@/lib/tags";
import { functions } from "../admin/firebase";

const callSubmit = httpsCallable<
  {
    title: string;
    description: string;
    datesTimes: string;
    webLink: string;
    tags: string[];
    venueName: string;
    addressLines: string[];
    postcode: string;
    website: string;
  },
  { id: string }
>(functions, "submitListing");

const TAG_OPTIONS = Object.keys(TAGS);

/**
 * Public suggestion form. Everything submitted waits for review.
 *
 * @returns The submission page.
 */
export default function SubmitPage() {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [datesTimes, setDatesTimes] = useState("");
  const [venueName, setVenueName] = useState("");
  const [addressLines, setAddressLines] = useState("");
  const [postcode, setPostcode] = useState("");
  const [webLink, setWebLink] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const toggleTag = (tag: string) => {
    setTags((current) =>
      current.includes(tag)
        ? current.filter((value) => value !== tag)
        : current.length >= 6
          ? current
          : [...current, tag],
    );
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      await callSubmit({
        title,
        description,
        datesTimes,
        webLink,
        tags,
        venueName,
        addressLines: addressLines
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
        postcode,
        website,
      });
      setSent(true);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "could not send the suggestion",
      );
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <div className="mx-auto max-w-xl p-6">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
          <h1 className="text-lg font-semibold text-emerald-900">Thank you</h1>
          <p className="mt-2 text-sm text-emerald-800">
            Your suggestion has been sent for review. If it checks out, it will
            appear on the map.
          </p>
          <div className="mt-4 flex gap-3 text-sm">
            <Link href="/" className="rounded-lg bg-stone-900 px-3 py-2 font-semibold text-white">
              Back to the map
            </Link>
            <button
              type="button"
              onClick={() => setSent(false)}
              className="rounded-lg border border-stone-300 px-3 py-2 font-medium text-stone-700"
            >
              Suggest another
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl p-6">
      <header className="mb-4">
        <Link href="/" className="text-xs text-stone-500 underline">
          ← Back to the map
        </Link>
        <h1 className="mt-2 text-lg font-semibold text-stone-900">
          Suggest a baby group
        </h1>
        <p className="mt-1 text-sm text-stone-600">
          Know a session that is missing? Send it in. Every suggestion is checked
          by a person before it goes live, and contact details are only shown if
          the organiser publishes them.
        </p>
      </header>

      <form onSubmit={submit} className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5">
        <label className="block text-xs font-medium text-stone-600">
          Title
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
            required
            maxLength={160}
          />
        </label>

        <label className="block text-xs font-medium text-stone-600">
          Description
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={4}
            className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
            placeholder="What happens at the session, who it is for, and anything a parent should know."
            required
            maxLength={2000}
          />
        </label>

        <label className="block text-xs font-medium text-stone-600">
          Dates &amp; times
          <textarea
            value={datesTimes}
            onChange={(event) => setDatesTimes(event.target.value)}
            rows={3}
            className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
            placeholder="e.g. Mondays 10–11am during term time, or 12 January at 5pm"
            required
            maxLength={500}
          />
        </label>

        <div className="space-y-3 rounded-xl border border-stone-100 bg-stone-50/60 p-3">
          <AddressSearchField
            label="Venue address"
            hint="Search for the venue or postcode to fill the fields below, or just type them in manually."
            onSelect={(location) => {
              if (location.venueName) setVenueName(location.venueName);
              if (location.addressLines.length > 0) {
                setAddressLines(location.addressLines.join("\n"));
              }
              if (location.postcode) setPostcode(location.postcode);
            }}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-stone-600">
              Venue
              <input
                value={venueName}
                onChange={(event) => setVenueName(event.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm"
                placeholder="e.g. Rowley Family Hub"
              />
            </label>
            <label className="block text-xs font-medium text-stone-600">
              Postcode
              <input
                value={postcode}
                onChange={(event) => setPostcode(event.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm"
                placeholder="e.g. B65 8JY"
              />
            </label>
            <label className="block text-xs font-medium text-stone-600 sm:col-span-2">
              Address lines{" "}
              <span className="font-normal text-stone-400">
                (one per line)
              </span>
              <textarea
                value={addressLines}
                onChange={(event) => setAddressLines(event.target.value)}
                rows={2}
                className="mt-1 w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm"
                placeholder="Street, area, town"
              />
            </label>
          </div>
        </div>

        <label className="block text-xs font-medium text-stone-600">
          Web link
          <input
            type="url"
            value={webLink}
            onChange={(event) => setWebLink(event.target.value)}
            className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
            placeholder="https://"
          />
        </label>

        <fieldset>
          <legend className="text-xs font-medium text-stone-600">
            Tags <span className="font-normal text-stone-400">(up to six)</span>
          </legend>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {TAG_OPTIONS.map((tag) => {
              const active = tags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleTag(tag)}
                  aria-pressed={active}
                  className={`rounded-full border px-2.5 py-1 text-xs ${
                    active
                      ? "border-teal-700 bg-teal-700 text-white"
                      : "border-stone-200 bg-white text-stone-700"
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </fieldset>

        <label className="hidden" aria-hidden="true">
          Website
          <input
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
          />
        </label>

        {error ? <p className="text-xs text-red-600">{error}</p> : null}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-stone-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Sending…" : "Send suggestion"}
        </button>
      </form>
    </div>
  );
}
