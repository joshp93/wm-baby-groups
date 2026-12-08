export interface Table {
  index: number;
  heading: string;
  html: string;
  rows: string[][];
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
  pound: "£",
  times: "×",
};

/**
 * Resolves the HTML entities that appear in council pages.
 *
 * @param input Text containing entities.
 * @returns Text with entities decoded.
 */
export function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&([a-z]+);/gi, (match, name: string) => {
      const replacement = ENTITIES[name.toLowerCase()];
      return replacement ?? match;
    });
}

/**
 * Flattens markup into readable text, keeping block boundaries as newlines so
 * callers can still tell a heading line from an address line.
 *
 * @param html Any fragment of HTML.
 * @returns Text with tags removed, entities decoded and one line per block.
 */
export function toText(html: string): string {
  const withoutScripts = html.replace(
    /<(script|style)[\s\S]*?<\/\1>/gi,
    " ",
  );
  const broken = withoutScripts.replace(
    /<br\b[^>]*>|<\/(?:p|div|li|tr|h[1-6]|table)\b[^>]*>/gi,
    "\n",
  );

  return decodeEntities(broken.replace(/<[^>]+>/g, " "))
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/**
 * Finds the end of the table that starts at the given index, accounting for
 * nested tables.
 *
 * @param html Document to scan.
 * @param start Index of the opening `<table` tag.
 * @returns Index just past the matching `</table>`, or -1 if unbalanced.
 */
function findTableEnd(html: string, start: number): number {
  const tag = /<\/?table\b[^>]*>/gi;
  tag.lastIndex = start;

  let depth = 0;
  let match: RegExpExecArray | null;

  while ((match = tag.exec(html)) !== null) {
    if (match[0].startsWith("</")) {
      depth -= 1;
      if (depth === 0) return match.index + match[0].length;
    } else {
      depth += 1;
    }
  }

  return -1;
}

/**
 * Reads the last piece of text before a table, which is how these CMS pages
 * label their sections.
 *
 * @param html Document to scan.
 * @param start Index of the opening `<table` tag.
 * @returns The nearest preceding text node, trimmed to 120 characters.
 */
function headingBefore(html: string, start: number): string {
  const window = html.slice(Math.max(0, start - 1500), start);
  const nodes = [...window.matchAll(/>([^<>]{2,200})</g)]
    .map((match) => decodeEntities(match[1]).replace(/\s+/g, " ").trim())
    .filter(Boolean);

  return (nodes.at(-1) ?? "").slice(0, 120);
}

/**
 * Extracts the rows and cells of a single table.
 *
 * @param tableHtml Markup for one table.
 * @returns Row-major cell text.
 */
function parseRows(tableHtml: string): string[][] {
  const rows: string[][] = [];
  const rowPattern = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;

  for (const row of tableHtml.matchAll(rowPattern)) {
    const cells: string[] = [];
    const cellPattern = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;

    for (const cell of row[1].matchAll(cellPattern)) {
      cells.push(toText(cell[1]));
    }

    if (cells.length > 0) rows.push(cells);
  }

  return rows;
}

/**
 * Extracts every table in a document, with the heading that precedes it.
 *
 * @param html Page markup.
 * @returns Tables in document order.
 */
export function extractTables(html: string): Table[] {
  const tables: Table[] = [];
  const lower = html.toLowerCase();
  let cursor = 0;

  while (cursor < lower.length) {
    const start = lower.indexOf("<table", cursor);
    if (start === -1) break;

    const end = findTableEnd(html, start);
    if (end === -1) break;

    const raw = html.slice(start, end);
    tables.push({
      index: tables.length,
      heading: headingBefore(html, start),
      html: raw,
      rows: parseRows(raw),
    });

    cursor = end;
  }

  return tables;
}
