import type { Listing } from "./types";
import { isWebUrl } from "./links";
import { describeSchedule } from "./schedule";

const KML_NAMESPACE = "http://www.opengis.net/kml/2.2";

/**
 * Escapes text for use inside an XML element or attribute.
 *
 * @param value Raw text.
 * @returns XML-safe text.
 */
function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Wraps text in CDATA, splitting any nested terminator so the document stays
 * well-formed.
 *
 * @param value Raw text.
 * @returns A CDATA section.
 */
function cdata(value: string): string {
  return `<![CDATA[${value.replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;
}

/**
 * Renders one listing as a KML Placemark.
 *
 * @param listing A published listing.
 * @returns The Placemark XML.
 */
function renderPlacemark(listing: Listing): string {
  const { venue } = listing;
  const address = [...venue.addressLines, venue.postcode, venue.borough]
    .filter(Boolean)
    .join(", ");

  const details = [
    `<b>${escapeXml(venue.name)}</b><br/>${escapeXml(address)}`,
    listing.schedule
      ? `<br/>${escapeXml(describeSchedule(listing.schedule))}`
      : "",
    `<br/>${escapeXml(listing.price.label)} · ${escapeXml(listing.tags.join(", "))}`,
    listing.bookingUrl
      ? isWebUrl(listing.bookingUrl)
        ? `<br/><a href="${escapeXml(listing.bookingUrl)}">Book</a>`
        : `<br/>Booking: ${escapeXml(listing.bookingUrl)}`
      : "",
    `<br/><a href="${escapeXml(listing.sourceUrl)}">Source: ${escapeXml(listing.sourceName)}</a>`,
    `<br/><small>Checked ${escapeXml(listing.lastVerifiedAt)}</small>`,
  ]
    .filter(Boolean)
    .join("");

  return `    <Placemark>
      <name>${escapeXml(listing.title)}</name>
      <address>${escapeXml(address)}</address>
      <description>${cdata(details)}</description>
      <styleUrl>#baby-group</styleUrl>
      <ExtendedData>
        <Data name="id"><value>${escapeXml(listing.id)}</value></Data>
        <Data name="borough"><value>${escapeXml(venue.borough)}</value></Data>
        <Data name="schedule"><value>${escapeXml(
          listing.schedule ? describeSchedule(listing.schedule) : "",
        )}</value></Data>
        <Data name="price"><value>${escapeXml(listing.price.label)}</value></Data>
        <Data name="tags"><value>${escapeXml(listing.tags.join(", "))}</value></Data>
        <Data name="source"><value>${escapeXml(listing.sourceUrl)}</value></Data>
      </ExtendedData>
      <Point>
        <coordinates>${venue.lng},${venue.lat},0</coordinates>
      </Point>
    </Placemark>`;
}

/**
 * Builds a KML document importable into Google My Maps, Google Earth and
 * other mapping tools.
 *
 * @param listings Listings to export; only published records are included.
 * @returns A complete KML document.
 */
export function buildKml(listings: Listing[]): string {
  const published = listings.filter((listing) => listing.status === "published");

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="${KML_NAMESPACE}">
  <Document>
    <name>West Midlands baby groups</name>
    <description>${cdata(
      `${published.length} baby and toddler sessions, last exported ${new Date().toISOString().slice(0, 10)}.`,
    )}</description>
    <Style id="baby-group">
      <IconStyle>
        <color>ff6e760f</color>
        <scale>1.1</scale>
        <Icon>
          <href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href>
        </Icon>
      </IconStyle>
    </Style>
${published.map(renderPlacemark).join("\n")}
  </Document>
</kml>
`;
}
