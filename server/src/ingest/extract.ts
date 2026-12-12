import { extractPdf } from "./extract-pdf.js";
import { extractDocx, extractMarkdown, extractPlainText } from "./extract-text.js";
import type { Extracted, FileType } from "./types.js";

export async function extractDocument(fileType: FileType, bytes: Uint8Array): Promise<Extracted> {
  switch (fileType) {
    case "pdf":
      return extractPdf(bytes);
    case "docx":
      return extractDocx(bytes);
    case "md":
      return extractMarkdown(bytes);
    case "txt":
      return extractPlainText(bytes);
  }
}
