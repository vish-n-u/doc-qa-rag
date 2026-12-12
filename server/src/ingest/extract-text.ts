// Reads DOCX, Markdown and plain text files into blocks. None of these formats
// has pages, so every block has page: null and chunks cite their heading instead.
import mammoth from "mammoth";
import { ProcessingError, type Block, type Extracted } from "./types.js";

export async function extractDocx(bytes: Uint8Array): Promise<Extracted> {
  let html: string;
  try {
    const result = await mammoth.convertToHtml(
      { buffer: Buffer.from(bytes) },
      {
        // Never fetch files the document points to, and skip images entirely.
        externalFileAccess: false,
        convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: "" })),
      },
    );
    html = result.value;
  } catch {
    throw new ProcessingError("unreadable");
  }

  // mammoth produces simple, predictable HTML: headings, paragraphs, list
  // items and table rows. We read those tags in order. Rows next to each other
  // form one table, and its first row is taken as the column headings.
  const blocks: Block[] = [];
  let table: string[][] = [];
  const finishTable = () => {
    if (table.length > 0) {
      const [header, ...rows] = table;
      blocks.push({
        kind: "table",
        title: null,
        header: rows.length > 0 ? header! : null,
        rows: (rows.length > 0 ? rows : [header!]).map((cells) => ({ cells, page: null })),
        page: null,
      });
    }
    table = [];
  };

  for (const match of html.matchAll(/<(h[1-6]|p|li|tr)\b[^>]*>([\s\S]*?)<\/\1>|<\/table>/g)) {
    if (match[0] === "</table>") {
      finishTable();
      continue;
    }
    const tag = match[1]!;
    const inner = match[2]!;
    if (tag === "tr") {
      const cells = [...inner.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/g)].map((cell) => htmlToText(cell[1]!));
      if (cells.some((c) => c !== "")) table.push(cells);
      continue;
    }
    // Any other tag after table rows means the table has ended. (Paragraphs
    // inside table cells never get here: they were read as part of their row.)
    finishTable();
    const text = htmlToText(inner);
    if (text === "") continue;
    if (tag.startsWith("h")) {
      blocks.push({ kind: "heading", level: Number(tag[1]), text, page: null });
    } else {
      blocks.push({ kind: "paragraph", text, page: null });
    }
  }
  finishTable();
  return { blocks, pageCount: null, pagesWithoutText: [], pagesToTranscribe: [] };
}

export function extractMarkdown(bytes: Uint8Array): Extracted {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let inCodeFence = false;

  const finishParagraph = () => {
    const text = paragraph.join("\n").trim();
    if (text !== "") blocks.push({ kind: "paragraph", text, page: null });
    paragraph = [];
  };

  for (const line of decodeText(bytes).split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) inCodeFence = !inCodeFence;
    const heading = inCodeFence ? null : /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      finishParagraph();
      blocks.push({ kind: "heading", level: heading[1]!.length, text: heading[2]!, page: null });
    } else if (line.trim() === "" && !inCodeFence) {
      finishParagraph();
    } else {
      paragraph.push(line);
    }
  }
  finishParagraph();
  return { blocks, pageCount: null, pagesWithoutText: [], pagesToTranscribe: [] };
}

export function extractPlainText(bytes: Uint8Array): Extracted {
  // Blank lines separate paragraphs. Plain text has no headings.
  const blocks: Block[] = decodeText(bytes)
    .split(/\r?\n\s*\r?\n/)
    .map((text) => text.trim())
    .filter((text) => text !== "")
    .map((text) => ({ kind: "paragraph", text, page: null }));
  return { blocks, pageCount: null, pagesWithoutText: [], pagesToTranscribe: [] };
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
}

function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}
