// Reads a PDF page by page with Mozilla's PDF.js, keeping page numbers.
//
// PDFs store positioned pieces of text, not paragraphs, headings or tables, so
// we rebuild them:
//   - pieces on one line form a line; a wide gap inside a line starts a new
//     table cell, and cells are joined with " | "
//   - lines close together form a paragraph
//   - short lines in a bigger font, or entirely in bold, or in ALL CAPS, are headings
//
// Pages with almost no text (scans) or that look like tables are also drawn
// as pictures, so the worker can have the chat model read them.
import { createRequire } from "node:module";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFPageProxy, TextItem } from "pdfjs-dist/types/src/display/api.js";
import { ProcessingError, type Block, type Extracted, type PageToTranscribe } from "./types.js";

export const MAX_PAGES = 300;
// Each page picture costs a model call, so only this many pages per document are read from pictures.
export const MAX_TRANSCRIBED_PAGES = 30;
// A page with fewer visible characters than this is treated as a scan.
const SCAN_MAX_CHARACTERS = 10;
// A page with at least this many lines of 3+ cells looks like a table.
const TABLE_MIN_ROWS = 3;
// Page pictures are about this many pixels wide: enough to read small print.
const IMAGE_WIDTH = 1600;

// PDF.js's own font and character-map files, for PDFs that use standard fonts
// without embedding them. Read from disk, never fetched from the internet.
const pdfjsDir = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));

type Line = { text: string; fontSize: number; y: number; page: number; bold: boolean; cells: number };

export async function extractPdf(bytes: Uint8Array): Promise<Extracted> {
  const loadingTask = getDocument({
    // A fresh copy: PDF.js takes over the array it is given (leaving the
    // original empty) and does not accept Node's Buffer type.
    data: new Uint8Array(bytes),
    // Draw text as shapes when rendering pictures; don't install fonts.
    disableFontFace: true,
    useSystemFonts: false,
    standardFontDataUrl: path.join(pdfjsDir, "standard_fonts") + path.sep,
    cMapUrl: path.join(pdfjsDir, "cmaps") + path.sep,
    cMapPacked: true,
    // Makes each font's name available (e.g. "ABCDEF+Arial-BoldMT"), which is
    // how we tell bold text apart.
    fontExtraProperties: true,
    verbosity: 0,
  });
  let pdf;
  try {
    pdf = await loadingTask.promise;
  } catch (err) {
    await loadingTask.destroy();
    if (err instanceof Error && err.name === "PasswordException") {
      throw new ProcessingError("encrypted");
    }
    throw new ProcessingError("unreadable");
  }

  try {
    if (pdf.numPages > MAX_PAGES) throw new ProcessingError("too_many_pages");

    // First pass: the text lines of every page.
    const pages: { lines: Line[]; height: number }[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      // Loads the page's fonts, so we can tell which text is bold.
      await page.getOperatorList();
      const content = await page.getTextContent();
      const items = content.items.filter((item): item is TextItem => "str" in item);
      pages.push({
        lines: buildLines(items, pageNumber, (fontName) => isBoldFont(page, fontName)),
        height: page.getViewport({ scale: 1 }).height,
      });
      page.cleanup();
    }
    const kept = dropRepeatedPageEdges(pages);

    // Second pass: spot scanned and table-like pages, judged without the
    // running headers, and draw them for transcription.
    const pagesWithoutText: number[] = [];
    const pagesToTranscribe: PageToTranscribe[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const pageLines = kept[pageNumber - 1]!;
      const textLength = pageLines.reduce((sum, line) => sum + line.text.replace(/\s/g, "").length, 0);
      const isScan = textLength < SCAN_MAX_CHARACTERS;
      const looksLikeTable = pageLines.filter((l) => l.cells >= 3).length >= TABLE_MIN_ROWS;
      if (isScan) pagesWithoutText.push(pageNumber);
      if ((isScan || looksLikeTable) && pagesToTranscribe.length < MAX_TRANSCRIBED_PAGES) {
        const page = await pdf.getPage(pageNumber);
        pagesToTranscribe.push({
          page: pageNumber,
          reason: isScan ? "scan" : "table",
          image: await renderPage(page, pdf.canvasFactory),
          // The full page text, headers included: transcribed numbers are
          // checked against everything printed on the page.
          pdfText: pages[pageNumber - 1]!.lines.map((l) => l.text).join("\n"),
        });
        page.cleanup();
      }
    }
    const lines = kept.flat();

    return { blocks: linesToBlocks(lines), pageCount: pdf.numPages, pagesWithoutText, pagesToTranscribe };
  } catch (err) {
    // A page that can't be parsed or drawn means the file is damaged.
    throw err instanceof ProcessingError ? err : new ProcessingError("unreadable");
  } finally {
    await loadingTask.destroy();
  }
}

// Running headers and footers ("Acme Handbook - Internal", "Page 3 of 25")
// repeat at the top or bottom of most pages. They would add noise to every
// chunk, so they are dropped. Numbers are ignored when comparing, so page
// numbers count as repeats. Table rows are kept: a table's column headings
// repeated on each page are real content.
export const EDGE_SHARE = 0.1;
export function dropRepeatedPageEdges<L extends { text: string; y: number; cells: number }>(
  pages: { lines: L[]; height: number }[],
): L[][] {
  const keyOf = (line: L) => line.text.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
  const isEdge = (line: L, height: number) =>
    line.cells === 1 && (line.y > height * (1 - EDGE_SHARE) || line.y < height * EDGE_SHARE);

  const pagesPerKey = new Map<string, number>();
  for (const { lines, height } of pages) {
    const keys = new Set(lines.filter((l) => isEdge(l, height)).map(keyOf));
    for (const key of keys) pagesPerKey.set(key, (pagesPerKey.get(key) ?? 0) + 1);
  }
  const pagesWithText = pages.filter((p) => p.lines.length > 0).length;
  const minPages = Math.max(3, Math.ceil(pagesWithText / 2));
  const repeated = new Set([...pagesPerKey].filter(([, count]) => count >= minPages).map(([key]) => key));

  return pages.map(({ lines, height }) => lines.filter((l) => !(isEdge(l, height) && repeated.has(keyOf(l)))));
}

// PDF.js only sets its `bold` flag for fonts it has to substitute, so we also
// look at the font's name, where bold fonts almost always say so.
function isBoldFont(page: PDFPageProxy, fontName: string): boolean {
  if (!page.commonObjs.has(fontName)) return false;
  const font = page.commonObjs.get(fontName) as { bold?: boolean; black?: boolean; name?: string };
  return font.bold === true || font.black === true || /bold|black|heavy|semibold|demibold/i.test(font.name ?? "");
}

type CanvasFactory = { create(width: number, height: number): { canvas: { toBuffer(mime: "image/png"): Uint8Array } } };

async function renderPage(page: PDFPageProxy, canvasFactory: object): Promise<Uint8Array> {
  const unscaled = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(4, IMAGE_WIDTH / unscaled.width) });
  // PDF.js's own Node canvas (from @napi-rs/canvas, which PDF.js installs).
  const { canvas } = (canvasFactory as CanvasFactory).create(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise;
  return new Uint8Array(canvas.toBuffer("image/png"));
}

function buildLines(items: TextItem[], page: number, isBold: (fontName: string) => boolean): Line[] {
  const lines: Line[] = [];
  let text = "";
  let fontSize = 0;
  let y: number | null = null;
  let allBold = true;
  let cells = 1;
  // Where the previous piece of text on this line ended, to spot wide gaps.
  let lastEnd: number | null = null;

  const finishLine = () => {
    const cleaned = text.replace(/[ \t\r\n]+/g, " ").replace(/ ?\u0000 ?/g, " | ").trim();
    if (cleaned !== "" && y !== null) lines.push({ text: cleaned, fontSize, y, page, bold: allBold, cells });
    text = "";
    fontSize = 0;
    y = null;
    allBold = true;
    cells = 1;
    lastEnd = null;
  };

  for (const item of items) {
    // transform is [scaleX, skewY, skewX, scaleY, x, y]; the vertical scale is the font size.
    const itemSize = Math.hypot(Number(item.transform[2]), Number(item.transform[3]));
    const itemX = Number(item.transform[4]);
    const itemY = Number(item.transform[5]);
    const visible = item.str.trim() !== "";
    // A big jump in height means a new line even if PDF.js didn't mark one.
    if (y !== null && visible && Math.abs(itemY - y) > Math.max(itemSize, fontSize) * 0.5) {
      finishLine();
    }
    if (visible) {
      if (y === null) y = itemY;
      fontSize = Math.max(fontSize, itemSize);
      if (!isBold(item.fontName)) allBold = false;
      // A gap wider than about one and a half letters' height separates table cells.
      // \u0000 marks the cell boundary until the line is cleaned up.
      if (lastEnd !== null && itemX - lastEnd > Math.max(itemSize * 1.5, 8)) {
        text += "\u0000";
        cells++;
      }
      lastEnd = itemX + item.width;
    }
    text += item.str.replace(/\u0000/g, "");
    if (item.hasEOL) finishLine();
  }
  finishLine();
  return lines;
}

function linesToBlocks(lines: Line[]): Block[] {
  if (lines.length === 0) return [];

  // The most common font size (weighted by characters) is the body text size.
  const sizeCounts = new Map<number, number>();
  for (const line of lines) {
    const size = Math.round(line.fontSize * 2) / 2;
    sizeCounts.set(size, (sizeCounts.get(size) ?? 0) + line.text.length);
  }
  const bodySize = [...sizeCounts.entries()].sort((a, b) => b[1] - a[1])[0]![0];

  const hasLetters = (text: string) => /\p{L}/u.test(text);
  const isBigHeading = (line: Line) =>
    line.fontSize >= bodySize * 1.15 && line.text.length <= 150 && /[\p{L}\p{N}]/u.test(line.text);
  // Section titles in body-size text: short, on their own line, not a sentence,
  // not a table row, and either ALL CAPS ("EXPERIENCE") or all bold.
  const bodyHeadingKind = (line: Line): "caps" | "bold" | null => {
    if (line.cells > 1 || line.text.length > 80 || /[.,;:]$/.test(line.text) || !hasLetters(line.text)) return null;
    const letters = line.text.replace(/[^\p{L}]/gu, "");
    if (letters.length >= 3 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return "caps";
    return line.bold ? "bold" : null;
  };
  const isHeading = (line: Line) => isBigHeading(line) || bodyHeadingKind(line) !== null;

  // Bigger fonts get smaller level numbers (level 1 is the biggest heading).
  // Body-size headings come below them: ALL CAPS first, then bold, so a bold
  // line nests under an ALL CAPS section ("EXPERIENCE > Senior Developer").
  const headingSizes = [...new Set(lines.filter(isBigHeading).map((l) => Math.round(l.fontSize)))].sort(
    (a, b) => b - a,
  );
  const levelOf = (line: Line) => {
    if (isBigHeading(line)) return Math.min(headingSizes.indexOf(Math.round(line.fontSize)) + 1, 6);
    return Math.min(headingSizes.length + (bodyHeadingKind(line) === "caps" ? 1 : 2), 6);
  };

  const blocks: Block[] = [];
  let paragraph: Line[] = [];

  const finishParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({
        kind: "paragraph",
        // Table-like rows keep their line breaks; ordinary lines are joined into prose.
        text: paragraph.map((l) => l.text).join(paragraph.some((l) => l.cells > 1) ? "\n" : " "),
        page: paragraph[0]!.page,
      });
    }
    paragraph = [];
  };

  for (const line of lines) {
    if (isHeading(line)) {
      finishParagraph();
      const previous = blocks.at(-1);
      // A big heading that wraps onto two lines becomes one heading. (Body-size
      // headings are short, so two in a row are two separate headings.)
      if (
        isBigHeading(line) &&
        previous?.kind === "heading" &&
        previous.page === line.page &&
        previous.level === levelOf(line)
      ) {
        previous.text = `${previous.text} ${line.text}`;
      } else {
        blocks.push({ kind: "heading", level: levelOf(line), text: line.text, page: line.page });
      }
      continue;
    }

    const last = paragraph.at(-1);
    const startsNewParagraph =
      last !== undefined &&
      (last.page !== line.page || // paragraphs never cross pages, so page numbers stay exact
        Math.abs(last.y - line.y) > Math.max(last.fontSize, line.fontSize) * 1.8 ||
        Math.abs(last.fontSize - line.fontSize) > 1);
    if (startsNewParagraph) finishParagraph();
    paragraph.push(line);
  }
  finishParagraph();
  return blocks;
}
