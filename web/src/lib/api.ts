// Shapes returned by our API, shared by the pages.

export type DocumentSummary = {
  id: string;
  filename: string;
  fileType: "pdf" | "docx" | "txt" | "md";
  sizeBytes: number;
  pageCount: number | null;
  status: "processing" | "ready" | "failed";
  errorMessage: string | null;
  pagesWithoutText: number[];
  createdAt: string;
  chunkCount: number;
  version: number;
  // True when an earlier version exists that "Restore old version" can bring back.
  hasOlderVersion: boolean;
};

export type Chunk = {
  id: string;
  index: number;
  pageStart: number | null;
  pageEnd: number | null;
  heading: string | null;
  content: string;
  tokenCount: number;
  flags: string[];
};

export type DocumentDetail = Omit<DocumentSummary, "sizeBytes" | "chunkCount" | "status" | "hasOlderVersion"> & {
  // "replaced" means an older version, kept only so old answers can show their source.
  status: DocumentSummary["status"] | "replaced";
  chunks: Chunk[];
};

// Reads the API's error message, or falls back to a generic one.
export async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === "string") return body.error;
  } catch {
    // not JSON
  }
  return "Something went wrong. Please try again.";
}

// The quote a "Show source" link points at, so the document page can highlight
// exactly that sentence. It's kept in this browser tab's own storage, not in
// the address: addresses reach the server's logs, and logs must never contain
// document text.
const quoteKey = (chunkId: string) => `verbatim:quote:${chunkId}`;
export function rememberQuote(chunkId: string, quote: string): void {
  try {
    sessionStorage.setItem(quoteKey(chunkId), quote);
  } catch {
    // Storage can be off (private browsing); then the whole passage is highlighted.
  }
}
export function recallQuote(chunkId: string): string | null {
  try {
    return sessionStorage.getItem(quoteKey(chunkId));
  } catch {
    return null;
  }
}

// One character as the server's quote check compares it (see sameLooking in
// server/src/ingest/characters.ts): curly quotes and dashes become plain,
// "ﬁ" becomes "fi", invisible characters disappear.
const LIGATURES: Record<string, string> = { "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st" };
function lookAlike(c: string): string {
  if (/[­​‌‍⁠﻿]/.test(c)) return "";
  if (/[‘’‚‛′ʼ]/.test(c)) return "'";
  if (/[“”„‟″]/.test(c)) return '"';
  if (/[‐-―−]/.test(c)) return "-";
  return LIGATURES[c] ?? c;
}

// Where a quote sits in a text, ignoring differences in spacing, line breaks
// and look-alike characters (the same leeway the quote check gives). Returns
// [start, end) in the text, or null if it isn't there.
export function findQuote(text: string, quote: string): [number, number] | null {
  const positions: number[] = [];
  let squeezed = "";
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i]!)) continue;
    for (const c of lookAlike(text[i]!)) {
      positions.push(i);
      squeezed += c;
    }
  }
  const target = [...quote.replace(/\s+/g, "")].map(lookAlike).join("");
  if (target === "") return null;
  const at = squeezed.indexOf(target);
  if (at === -1) return null;
  return [positions[at]!, positions[at + target.length - 1]! + 1];
}

// "840 KB", "1.2 MB".
export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// "12 Dec 2026".
export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

// The last part of a heading path ("Manual > Leave > Sick leave" -> "Sick leave"),
// for short labels. The full path is still shown on hover.
export function lastHeading(heading: string): string {
  return heading.split(" > ").at(-1) ?? heading;
}

export function pageLabel(start: number | null, end: number | null): string {
  if (start === null) return "No page numbers (cited by section)";
  return start === end ? `Page ${start}` : `Pages ${start}-${end}`;
}

// Warnings stored on chunks by the worker, in words a reader understands.
const flagLabels: Record<string, string> = {
  unverified_scan: "Read from a scanned page. This text couldn't be checked against the file, so please check the original.",
  unreliable_table:
    "This table was read from a picture of the page, and some numbers didn't match the file's own text. Please check the original.",
  unverified_text:
    "This text was read from a picture of the page, and some numbers didn't match the file's own text. Please check the original.",
};

export function flagWarnings(flags: string[]): string[] {
  return flags.map((f) => flagLabels[f] ?? "This passage may not be accurate. Please check the original.");
}
