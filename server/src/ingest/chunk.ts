// Splits a document's blocks into chunks for search.
//
// The rules (from CLAUDE.md):
//   - At most 450 tokens per chunk, including the heading.
//   - Cut at headings first, then paragraphs, then sentences (then words, as a last resort).
//   - When a long section is split, the next chunk repeats about 50 words from the previous one.
//   - Every chunk starts with its section heading.
//   - Tables are kept whole. A table too big for one chunk is split between
//     rows, and every part repeats the table's title and column headings.
import { countTokens as defaultCountTokens } from "./tokens.js";
import type { Block, Flag } from "./types.js";

export const MAX_CHUNK_TOKENS = 450;
const OVERLAP_WORDS = 50;
const MAX_HEADING_TOKENS = 60;

export type ChunkDraft = {
  index: number;
  heading: string | null;
  content: string; // heading + blank line + body
  tokenCount: number;
  pageStart: number | null;
  pageEnd: number | null;
  // Warnings from the blocks this chunk was made from.
  flags: Flag[];
};

// A piece of text that is never split further when packing chunks.
// `continuesParagraph` means it is a later sentence of the same paragraph,
// so it joins the previous piece with a space instead of a blank line.
type Piece = { text: string; page: number | null; continuesParagraph: boolean; flags: Flag[] };

type TableBlock = Extract<Block, { kind: "table" }>;
type SectionItem = { kind: "text"; text: string; page: number | null; flags: Flag[] } | { kind: "table"; table: TableBlock };
type Section = { heading: string | null; items: SectionItem[] };

export function chunkBlocks(blocks: Block[], countTokens = defaultCountTokens): ChunkDraft[] {
  const drafts: ChunkDraft[] = [];

  for (const section of toSections(blocks)) {
    const heading = section.heading === null ? null : truncateToTokens(section.heading, MAX_HEADING_TOKENS, countTokens);
    const prefix = heading === null ? "" : `${heading}\n\n`;
    // Tokens don't always add up exactly when two texts are joined, so keep a small margin.
    const budget = MAX_CHUNK_TOKENS - countTokens(prefix) - 2;
    const fits = (pieces: Piece[]) => countTokens(prefix + joinPieces(pieces)) <= MAX_CHUNK_TOKENS;

    let current: Piece[] = [];
    const finishChunk = () => {
      if (current.length > 0) drafts.push(makeDraft(drafts.length, heading, prefix, current, countTokens));
      current = [];
    };

    for (const item of section.items) {
      if (item.kind === "table") {
        // A table always gets chunks of its own.
        finishChunk();
        for (const draft of tableDrafts(item.table, prefix, countTokens)) {
          drafts.push({ ...draft, index: drafts.length, heading });
        }
        continue;
      }
      for (const piece of splitParagraph(item.text, item.page, item.flags, budget, countTokens)) {
        if (current.length > 0 && !fits([...current, piece])) {
          drafts.push(makeDraft(drafts.length, heading, prefix, current, countTokens));
          current = overlapFrom(current, piece, fits);
        }
        current.push(piece);
      }
    }
    finishChunk();
  }
  return drafts;
}

// A table of contents labels only its own section. Its title is often bigger
// than the section headings, which would otherwise make every later section
// look like part of the contents ("Contents > 2. Leave").
const CONTENTS_HEADING = /^(table of )?contents$/i;

// Groups blocks under their heading. Nested headings become a path such as
// "Benefits > Parental leave", so each chunk carries its full context.
function toSections(blocks: Block[]): Section[] {
  const sections: Section[] = [];
  const headingPath: { level: number; text: string }[] = [];
  let current: Section = { heading: null, items: [] };

  for (const block of blocks) {
    if (block.kind === "heading") {
      if (current.items.length > 0) sections.push(current);
      if (CONTENTS_HEADING.test(headingPath.at(-1)?.text.trim() ?? "")) headingPath.pop();
      while (headingPath.length > 0 && headingPath.at(-1)!.level >= block.level) headingPath.pop();
      headingPath.push({ level: block.level, text: block.text });
      current = { heading: headingPath.map((h) => h.text).join(" > "), items: [] };
    } else if (block.kind === "table") {
      current.items.push({ kind: "table", table: block });
    } else {
      current.items.push({ kind: "text", text: block.text, page: block.page, flags: block.flags ?? [] });
    }
  }
  if (current.items.length > 0) sections.push(current);
  return sections;
}

// Splits a table into chunks between rows. Each part starts with the table's
// title and column headings, so every chunk can be understood on its own.
function tableDrafts(
  table: TableBlock,
  prefix: string,
  countTokens: (t: string) => number,
): Omit<ChunkDraft, "index" | "heading">[] {
  const flags = table.flags ?? [];
  let top = [table.title, table.header?.join(" | ")].filter((t): t is string => !!t && t.trim() !== "").join("\n");
  // A huge title or heading row would leave no room for rows.
  top = truncateToTokens(top, 150, countTokens);
  const topPrefix = top === "" ? prefix : `${prefix}${top}\n`;
  const rowBudget = MAX_CHUNK_TOKENS - countTokens(topPrefix) - 2;

  // Each row names its columns ("Item: Monitors | Amount: 4,400"), so a single
  // row can be quoted, understood and found by search on its own, even far
  // below the heading row. A row too long for a chunk is cut by words, as a last resort.
  const rows = table.rows.flatMap((row) => {
    const text = rowText(row.cells, table.header);
    const page = row.page ?? table.page;
    return countTokens(text) <= rowBudget
      ? [{ text, page }]
      : splitWords(text, rowBudget, countTokens).map((part) => ({ text: part, page }));
  });

  const parts: { text: string; page: number | null }[][] = [];
  let part: { text: string; page: number | null }[] = [];
  for (const row of rows) {
    const candidate = [...part, row];
    if (part.length > 0 && countTokens(topPrefix + candidate.map((r) => r.text).join("\n")) > MAX_CHUNK_TOKENS) {
      parts.push(part);
      part = [row];
    } else {
      part = candidate;
    }
  }
  if (part.length > 0 || parts.length === 0) parts.push(part);

  return parts.map((rowsInPart, i) => {
    const content = topPrefix + rowsInPart.map((r) => r.text).join("\n");
    // The first part also covers the page the table (and its title) starts on.
    const pages = [...(i === 0 ? [table.page] : []), ...rowsInPart.map((r) => r.page)].filter(
      (p): p is number => p !== null,
    );
    return {
      content: content.trimEnd(),
      tokenCount: countTokens(content.trimEnd()),
      pageStart: pages.length > 0 ? Math.min(...pages) : null,
      pageEnd: pages.length > 0 ? Math.max(...pages) : null,
      flags: [...flags],
    };
  });
}

// A paragraph that fits stays whole. Otherwise it becomes sentences, and any
// sentence that is still too long becomes groups of words.
function splitParagraph(
  text: string,
  page: number | null,
  flags: Flag[],
  budget: number,
  countTokens: (t: string) => number,
): Piece[] {
  if (countTokens(text) <= budget) return [{ text, page, continuesParagraph: false, flags }];

  const parts: string[] = [];
  for (const sentence of splitSentences(text)) {
    if (countTokens(sentence) <= budget) parts.push(sentence);
    else parts.push(...splitWords(sentence, budget, countTokens));
  }
  return parts.map((part, i) => ({ text: part, page, continuesParagraph: i > 0, flags }));
}

function splitSentences(text: string): string[] {
  // A sentence ends with . ! or ? followed by a space and a capital letter,
  // digit or opening quote/bracket. "3.5" and "e.g. the" stay together.
  return text.split(/(?<=[.!?]["”')\]]?)\s+(?=["“'(\[]?[\p{Lu}\p{N}])/u).filter((s) => s.trim() !== "");
}

function splitWords(text: string, budget: number, countTokens: (t: string) => number): string[] {
  const groups: string[] = [];
  let group = "";
  for (const word of text.split(/\s+/)) {
    const candidate = group === "" ? word : `${group} ${word}`;
    if (countTokens(candidate) <= budget) {
      group = candidate;
      continue;
    }
    if (group !== "") groups.push(group);
    // A single "word" longer than the budget (e.g. a giant URL) is cut by characters.
    group = word;
    while (countTokens(group) > budget) {
      let cut = group.length;
      while (cut > 1 && countTokens(group.slice(0, cut)) > budget) cut = Math.floor(cut * 0.8);
      groups.push(group.slice(0, cut));
      group = group.slice(cut);
    }
  }
  if (group !== "") groups.push(group);
  return groups;
}

// The start of the next chunk: the last ~50 words of the previous one, shortened
// if needed so the next piece still fits.
function overlapFrom(previous: Piece[], next: Piece, fits: (pieces: Piece[]) => boolean): Piece[] {
  const words = joinPieces(previous).split(/\s+/);
  const lastPage = previous.at(-1)!.page;
  // The overlap may contain words from any earlier piece, so it keeps all their warnings.
  const flags = unionFlags(previous.map((p) => p.flags));
  for (let count = Math.min(OVERLAP_WORDS, words.length); count > 0; count -= 10) {
    const overlap: Piece = { text: words.slice(-count).join(" "), page: lastPage, continuesParagraph: false, flags };
    if (fits([overlap, next])) return [overlap];
  }
  return [];
}

function joinPieces(pieces: Piece[]): string {
  return pieces.map((p, i) => (i === 0 ? p.text : (p.continuesParagraph ? " " : "\n\n") + p.text)).join("");
}

function makeDraft(
  index: number,
  heading: string | null,
  prefix: string,
  pieces: Piece[],
  countTokens: (t: string) => number,
): ChunkDraft {
  const content = prefix + joinPieces(pieces);
  const pages = pieces.map((p) => p.page).filter((p): p is number => p !== null);
  return {
    index,
    heading,
    content,
    tokenCount: countTokens(content),
    pageStart: pages.length > 0 ? Math.min(...pages) : null,
    pageEnd: pages.length > 0 ? Math.max(...pages) : null,
    flags: unionFlags(pieces.map((p) => p.flags)),
  };
}

function rowText(cells: string[], header: string[] | null): string {
  return cells
    .map((cell, i) => {
      const column = header?.[i]?.trim();
      return column ? `${column}: ${cell}` : cell;
    })
    .join(" | ");
}

function unionFlags(lists: Flag[][]): Flag[] {
  return [...new Set(lists.flat())].sort();
}

function truncateToTokens(text: string, maxTokens: number, countTokens: (t: string) => number): string {
  if (countTokens(text) <= maxTokens) return text;
  const words = text.split(/\s+/);
  while (words.length > 1 && countTokens(`${words.join(" ")}...`) > maxTokens) words.pop();
  let short = words.join(" ");
  // One enormous "word": cut by characters.
  while (short.length > 1 && countTokens(`${short}...`) > maxTokens) short = short.slice(0, Math.floor(short.length * 0.8));
  return `${short}...`;
}
