/**
 * Extracts textual content from a PDF buffer using pdf.js.
 *
 * Each page is separated by a small heading so the model can tell pages apart.
 *
 * @param data PDF bytes.
 * @returns Extracted text with pages separated and whitespace tidied.
 */
export async function extractPdfText(data: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await pdfjs
    .getDocument({
      data,
      useWorkerFetch: false,
      disableFontFace: true,
    })
    .promise;

  const pages: string[] = [];

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    const lines: string[] = [];
    let current = "";

    for (const item of content.items) {
      if (!("str" in item)) continue;
      current += item.str;
      if (item.hasEOL) {
        const line = current.replace(/\s+/g, " ").trim();
        if (line) lines.push(line);
        current = "";
      } else if (item.str) {
        current += " ";
      }
    }

    const last = current.replace(/\s+/g, " ").trim();
    if (last) lines.push(last);
    if (lines.length > 0) {
      pages.push(`--- page ${pageNumber} ---\n${lines.join("\n")}`);
    }
  }

  return pages.join("\n\n");
}
