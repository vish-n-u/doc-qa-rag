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
