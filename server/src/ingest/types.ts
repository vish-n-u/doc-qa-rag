// Shared shapes for turning a file into chunks.

export type FileType = "pdf" | "docx" | "txt" | "md";

// Warnings stored on chunks and shown next to answers that cite them.
//   unverified_scan   text read from a picture of a scanned page; there is no
//                     PDF text to check it against
//   unreliable_table  a table read from a page picture contains a number that
//                     does not appear in the PDF's own text
//   unverified_text   the same, for ordinary text read from a page picture
export type Flag = "unverified_scan" | "unreliable_table" | "unverified_text";

export type TableRow = { cells: string[]; page: number | null };

// A piece of a document's text, in reading order. `page` is the PDF page
// number (starting at 1), or null for formats without pages.
export type Block =
  | { kind: "heading"; level: number; text: string; page: number | null; flags?: Flag[] }
  | { kind: "paragraph"; text: string; page: number | null; flags?: Flag[] }
  // A table is kept whole when chunking. `page` is where it starts; each row
  // knows its own page, because a table can run onto the next page.
  | {
      kind: "table";
      title: string | null;
      header: string[] | null;
      rows: TableRow[];
      page: number | null;
      flags?: Flag[];
    };

// A PDF page that should be read from a picture instead of (or as well as) its text.
export type PageToTranscribe = {
  page: number;
  reason: "scan" | "table";
  // PNG picture of the page.
  image: Uint8Array;
  // The PDF's own text on that page, used to check the numbers in the transcription.
  pdfText: string;
};

export type Extracted = {
  blocks: Block[];
  // Number of pages for PDFs, null for other formats.
  pageCount: number | null;
  // PDF pages where no text could be read (often scanned pages).
  pagesWithoutText: number[];
  pagesToTranscribe: PageToTranscribe[];
};

// Reasons processing can fail. Each maps to a message we can safely show the user.
export type FailureReason =
  | "too_many_pages"
  | "encrypted"
  | "no_text"
  | "unreadable"
  | "timeout"
  | "embedding_failed"
  | "transcription_failed"
  | "daily_limit"
  | "gave_up";

export class ProcessingError extends Error {
  constructor(readonly reason: FailureReason) {
    super(reason);
    this.name = "ProcessingError";
  }
}

export const failureMessages: Record<FailureReason, string> = {
  too_many_pages: "This PDF has more than 300 pages. Please split it into smaller files.",
  encrypted: "This PDF is password-protected. Please upload a copy without a password.",
  no_text: "We couldn't find any text in this file.",
  unreadable: "We couldn't read this file. It may be damaged.",
  timeout: "This file took too long to process. It may be damaged or too complex.",
  embedding_failed: "We couldn't finish processing this file right now. Please try again later.",
  transcription_failed: "We couldn't read the scanned or table pages in this file right now. Please try again later.",
  daily_limit: "The app has reached its daily usage limit, so this file wasn't processed. Please try again tomorrow.",
  gave_up: "Processing kept failing for this file, so we stopped trying.",
};
