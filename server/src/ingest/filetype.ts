// Decides what kind of file was uploaded from its contents, not just its name.
import { fileTypeFromBuffer } from "file-type";
import type { FileType } from "./types.js";

export async function detectFileType(bytes: Uint8Array, originalName: string): Promise<FileType | null> {
  const extension = originalName.toLowerCase().split(".").pop() ?? "";
  // Reads the file's first bytes ("magic number") to see what it really is.
  const detected = await fileTypeFromBuffer(bytes);

  if (extension === "pdf") return detected?.ext === "pdf" ? "pdf" : null;
  if (extension === "docx") return detected?.ext === "docx" ? "docx" : null;
  // Text files have no magic number, so we check they are readable UTF-8 text instead.
  if (extension === "txt" || extension === "md") {
    return detected === undefined && isUtf8Text(bytes) ? extension : null;
  }
  return null;
}

function isUtf8Text(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false; // binary files usually contain zero bytes
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

// Keeps only a plain file name for display: no folders, no control characters.
export function cleanFilename(originalName: string): string {
  const base = originalName.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 255);
  return cleaned === "" ? "document" : cleaned;
}
