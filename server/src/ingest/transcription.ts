// Puts the model's transcriptions of page pictures into the document, with checks.
//
//   Table pages: the PDF's own text is still there to compare with. Every
//   number the model wrote must appear in the PDF's text for that page;
//   otherwise the block is flagged (tables as "unreliable_table").
//   Scanned pages: there is nothing to compare with, so every block is
//   flagged "unverified_scan".
//
// Then a table that runs from the bottom of one page onto the next becomes one
// table, so questions about it see all its rows under one set of headings.
import type { TranscribedBlock } from "../ai/transcribe.js";
import { numbersIn } from "../answer/verify.js";
import type { Block, Extracted, Flag, PageToTranscribe } from "./types.js";

export type Transcription = { page: PageToTranscribe; blocks: TranscribedBlock[] };

export function applyTranscriptions(extracted: Extracted, transcriptions: Transcription[]): Extracted {
  if (transcriptions.length === 0) return extracted;
  const byPage = new Map(transcriptions.map((t) => [t.page.page, t]));

  // Rebuild page by page: transcribed pages replace their text-layer blocks.
  const blocks: Block[] = [];
  const pageCount = extracted.pageCount ?? 0;
  const original = new Map<number, Block[]>();
  for (const block of extracted.blocks) {
    const page = block.page ?? 0;
    original.set(page, [...(original.get(page) ?? []), block]);
  }
  for (let page = 0; page <= pageCount; page++) {
    const transcription = byPage.get(page);
    if (transcription) blocks.push(...toBlocks(transcription));
    else blocks.push(...(original.get(page) ?? []));
  }

  const scanned = new Set(transcriptions.filter((t) => t.page.reason === "scan" && t.blocks.length > 0).map((t) => t.page.page));
  return {
    ...extracted,
    blocks: mergeTablesAcrossPages(blocks),
    // Scans we managed to read are no longer "pages without text".
    pagesWithoutText: extracted.pagesWithoutText.filter((p) => !scanned.has(p)),
  };
}

function toBlocks({ page, blocks }: Transcription): Block[] {
  const pdfNumbers = new Set(numbersIn(page.pdfText));
  const numbersMatch = (text: string) => numbersIn(text).every((n) => pdfNumbers.has(n));

  return blocks.flatMap((b): Block[] => {
    if (b.type === "table") {
      const rows = b.rows.filter((r) => r.some((c) => c.trim() !== ""));
      const header = b.header.some((c) => c.trim() !== "") ? b.header : null;
      if (rows.length === 0 && header === null) return [];
      const allText = [b.title, ...(header ?? []), ...rows.flat()].join(" ");
      const flags: Flag[] =
        page.reason === "scan" ? ["unverified_scan"] : numbersMatch(allText) ? [] : ["unreliable_table"];
      return [
        {
          kind: "table",
          title: b.title.trim() === "" ? null : b.title.trim(),
          header,
          rows: rows.map((cells) => ({ cells, page: page.page })),
          page: page.page,
          flags,
        },
      ];
    }
    const text = b.text.trim();
    if (text === "") return [];
    const flags: Flag[] = page.reason === "scan" ? ["unverified_scan"] : numbersMatch(text) ? [] : ["unverified_text"];
    return b.type === "heading"
      ? [{ kind: "heading", level: 3, text, page: page.page, flags }]
      : [{ kind: "paragraph", text, page: page.page, flags }];
  });
}

const sameCells = (a: string[], b: string[]) =>
  a.length === b.length && a.every((cell, i) => cell.trim().toLowerCase() === b[i]!.trim().toLowerCase());

// Joins a table that ends one page with a table that starts the next, when the
// second has the same columns and either no heading row or the same one.
export function mergeTablesAcrossPages(blocks: Block[]): Block[] {
  const result: Block[] = [];
  for (const block of blocks) {
    const previous = result.at(-1);
    if (
      block.kind === "table" &&
      previous?.kind === "table" &&
      previous.rows.length > 0 &&
      block.page !== null &&
      previous.rows.at(-1)!.page === block.page - 1 &&
      columnCount(previous) === columnCount(block) &&
      (block.header === null || (previous.header !== null && sameCells(previous.header, block.header))) &&
      block.title === null
    ) {
      result[result.length - 1] = {
        ...previous,
        rows: [...previous.rows, ...block.rows],
        flags: [...new Set([...(previous.flags ?? []), ...(block.flags ?? [])])].sort(),
      };
      continue;
    }
    result.push(block);
  }
  return result;
}

function columnCount(table: Extract<Block, { kind: "table" }>): number {
  return table.header?.length ?? table.rows[0]?.cells.length ?? 0;
}
