/**
 * Checks whether a booking value is an absolute HTTP(S) URL.
 *
 * Listing booking fields may hold free text such as "Pay on arrival".
 *
 * @param value Booking link or note.
 * @returns True when it can be rendered as a link.
 */
export function isWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
