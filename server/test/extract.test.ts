import { describe, expect, it } from "vitest";
import { chunkBlocks } from "../src/ingest/chunk.js";
import { dropRepeatedPageEdges, extractPdf, MAX_PAGES, readColumnsInOrder } from "../src/ingest/extract-pdf.js";
import { extractMarkdown, extractPlainText } from "../src/ingest/extract-text.js";
import { cleanFilename, detectFileType } from "../src/ingest/filetype.js";
import { makePdf, type PdfLine } from "./helpers/make-pdf.js";

const encode = (text: string) => new TextEncoder().encode(text);

// Every body line says which page it is on, so we can check page numbers exactly.
function bodyLines(page: number, count: number): PdfLine[] {
  return Array.from({ length: count }, (_, i) => ({
    text: `Line ${i + 1} of this paragraph is printed on page ${page} of the handbook.`,
    newParagraph: i % 5 === 0,
  }));
}

describe("extractPdf", () => {
  const pdf = makePdf([
    [
      { text: "Employee Handbook", size: 22 },
      { text: "Time off", size: 16, newParagraph: true },
      ...bodyLines(1, 30),
    ],
    [...bodyLines(2, 30), { text: "Invoice 4471 was paid in full on page 2.", newParagraph: true }],
    [], // a page with no text, like a scan
    [{ text: "Expenses", size: 16 }, ...bodyLines(4, 10)],
  ]);

  it("keeps page numbers, finds headings and reports pages without text", async () => {
    const result = await extractPdf(pdf);
    expect(result.pageCount).toBe(4);
    expect(result.pagesWithoutText).toEqual([3]);
    const headings = result.blocks.filter((b) => b.kind === "heading");
    expect(headings.map((h) => [h.text, h.level, h.page])).toEqual([
      ["Employee Handbook", 1, 1],
      ["Time off", 2, 1],
      ["Expenses", 2, 4],
    ]);
    for (const block of result.blocks.filter((b) => b.kind === "paragraph")) {
      const pages = [...block.text.matchAll(/page (\d)/g)].map((m) => Number(m[1]));
      expect(new Set(pages)).toEqual(new Set([block.page]));
    }
  });

  it("gives every chunk the page range of the text inside it", async () => {
    const chunks = chunkBlocks((await extractPdf(pdf)).blocks);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      for (const match of chunk.content.matchAll(/page (\d)/g)) {
        const page = Number(match[1]);
        expect(page).toBeGreaterThanOrEqual(chunk.pageStart!);
        expect(page).toBeLessThanOrEqual(chunk.pageEnd!);
      }
    }
    const invoice = chunks.find((c) => c.content.includes("Invoice 4471"))!;
    expect(invoice.pageEnd).toBe(2);
    expect(invoice.content.startsWith("Employee Handbook > Time off\n\n")).toBe(true);
    const expenses = chunks.find((c) => c.heading === "Employee Handbook > Expenses")!;
    expect(expenses).toMatchObject({ pageStart: 4, pageEnd: 4 });
  });

  it("refuses PDFs over the page limit", async () => {
    const big = makePdf(Array.from({ length: MAX_PAGES + 1 }, () => [{ text: "x" }]));
    await expect(extractPdf(big)).rejects.toMatchObject({ reason: "too_many_pages" });
  });

  it("drops a running header repeated at the top of every page", async () => {
    const pages = [1, 2, 3, 4].map((n): PdfLine[] => [
      { text: "Acme Handbook - Internal", size: 8 },
      { text: `Section ${n}`, size: 16, newParagraph: true },
      ...bodyLines(n, 3),
    ]);
    const { blocks } = await extractPdf(makePdf(pages));
    const allText = blocks.map((b) => (b.kind === "table" ? b.title : b.text)).join("\n");
    expect(allText).not.toContain("Acme Handbook");
    expect(allText).toContain("Section 3");
    expect(allText).toContain("printed on page 4");
  });

  it("reports a damaged PDF as unreadable", async () => {
    await expect(extractPdf(encode("%PDF-1.4\nthis is not really a pdf"))).rejects.toMatchObject({
      reason: "unreadable",
    });
  });
});

describe("two-column pages", () => {
  // Short enough (about 190 points at 11 pt) that the left column ends well before x=320.
  const leftText = (i: number) => `Left column sentence ${i} about leave rules.`;
  const rightText = (i: number) => `Right column sentence ${i} about expenses.`;
  const prose = (b: { kind: string }) => b.kind === "paragraph";
  const allText = (blocks: { kind: string; text?: string }[]) =>
    blocks.filter(prose).map((b) => b.text ?? "").join(" ");

  it("reads the left column top to bottom, then the right, under a full-width title", async () => {
    const pdf = makePdf([
      [
        { text: "Staff Newsletter for the whole company, spring edition", size: 16 },
        ...Array.from({ length: 12 }, (_, i) => ({ columns: [leftText(i + 1), rightText(i + 1)] as [string, string] })),
      ],
    ]);
    const result = await extractPdf(pdf);
    expect(result.blocks[0]).toMatchObject({ kind: "heading", text: "Staff Newsletter for the whole company, spring edition" });
    const text = allText(result.blocks);
    // Every left sentence comes before every right sentence, each in order, and no line mixes the two.
    const lefts = Array.from({ length: 12 }, (_, i) => text.indexOf(leftText(i + 1)));
    const rights = Array.from({ length: 12 }, (_, i) => text.indexOf(rightText(i + 1)));
    expect([...lefts, ...rights].every((p) => p >= 0)).toBe(true);
    expect(lefts).toEqual([...lefts].sort((a, b) => a - b));
    expect(rights).toEqual([...rights].sort((a, b) => a - b));
    expect(Math.max(...lefts)).toBeLessThan(Math.min(...rights));
    expect(text).not.toContain(" | ");
  });

  it("leaves an ordinary one-column page as it is", async () => {
    const pdf = makePdf([bodyLines(1, 15)]);
    const result = await extractPdf(pdf);
    expect(allText(result.blocks)).toContain(
      "Line 1 of this paragraph is printed on page 1 of the handbook. Line 2 of this paragraph",
    );
  });

  it("leaves a two-column table of short cells as rows", async () => {
    const items = Array.from({ length: 8 }, (_, i) => [
      { str: `Item ${i}`, transform: [11, 0, 0, 11, 72, 700 - i * 20], width: 40 },
      { str: `${i * 10} EUR`, transform: [11, 0, 0, 11, 320, 700 - i * 20], width: 40 },
    ]).flat();
    expect(readColumnsInOrder(items, 612, 792)).toEqual(items);
  });

  it("leaves a four-column table with long cells as rows", () => {
    // Like an invoice list: the widest gap (between supplier and amount) must not be taken for a gutter.
    const at = (str: string, x: number, y: number) => ({ str, transform: [10, 0, 0, 10, x, y], width: str.length * 5 });
    const items = Array.from({ length: 10 }, (_, i) => [
      at(`44${i}0`, 72, 700 - i * 14),
      at("Veldman Office Supplies", 150, 700 - i * 14),
      at("12,480.00", 345, 700 - i * 14),
      at("15 March 2026", 455, 700 - i * 14),
    ]).flat();
    expect(readColumnsInOrder(items, 612, 792)).toEqual(items);
  });

  it("keeps running headers and footers in their place", () => {
    const at = (str: string, x: number, y: number) => ({ str, transform: [11, 0, 0, 11, x, y], width: 190 });
    const items = [
      at("Acme Newsletter", 72, 760),
      ...Array.from({ length: 8 }, (_, i) => [at(leftText(i), 72, 650 - i * 15), at(rightText(i), 320, 650 - i * 15)]).flat(),
      at("Page 3", 320, 30),
    ];
    const ordered = readColumnsInOrder(items, 612, 792).map((i) => i.str);
    expect(ordered[0]).toBe("Acme Newsletter");
    expect(ordered.at(-1)).toBe("Page 3");
    expect(ordered.slice(1, 9)).toEqual(Array.from({ length: 8 }, (_, i) => leftText(i)));
  });
});

describe("text formats", () => {
  it("reads Markdown headings and paragraphs, ignoring # inside code blocks", () => {
    const md = "# Guide\n\nIntro text.\n\n## Setup\n\n```\n# not a heading\n```\n\nRun it.";
    const { blocks } = extractMarkdown(encode(md));
    expect(blocks.filter((b) => b.kind === "heading").map((b) => b.text)).toEqual(["Guide", "Setup"]);
    expect(blocks.every((b) => b.page === null)).toBe(true);
  });

  it("splits plain text into paragraphs at blank lines", () => {
    const { blocks } = extractPlainText(encode("\uFEFFFirst paragraph.\n\nSecond\nparagraph."));
    expect(blocks.map((b) => (b.kind === "paragraph" ? b.text : b.kind))).toEqual(["First paragraph.", "Second\nparagraph."]);
  });
});

describe("detectFileType", () => {
  const pdf = makePdf([[{ text: "hello" }]]);

  it("accepts files whose contents match their extension", async () => {
    expect(await detectFileType(pdf, "report.PDF")).toBe("pdf");
    expect(await detectFileType(encode("# Title"), "notes.md")).toBe("md");
    expect(await detectFileType(encode("plain"), "notes.txt")).toBe("txt");
  });

  it("rejects a file whose contents don't match its name", async () => {
    expect(await detectFileType(encode("just text"), "fake.pdf")).toBeNull();
    expect(await detectFileType(pdf, "sneaky.txt")).toBeNull();
    expect(await detectFileType(pdf, "report.docx")).toBeNull();
  });

  it("rejects binary data and unsupported extensions", async () => {
    expect(await detectFileType(new Uint8Array([0x4d, 0x5a, 0x00, 0x01]), "notes.txt")).toBeNull();
    expect(await detectFileType(encode("hello"), "script.exe")).toBeNull();
  });
});

describe("cleanFilename", () => {
  it("keeps only the file name, without folders or control characters", () => {
    expect(cleanFilename("C:\\Users\\me\\Hand\u0000book.pdf")).toBe("Handbook.pdf");
    expect(cleanFilename("../../etc/passwd")).toBe("passwd");
    expect(cleanFilename("   ")).toBe("document");
  });
});

describe("dropRepeatedPageEdges", () => {
  const line = (text: string, y: number, cells = 1) => ({ text, y, cells });
  const page = (n: number, extra: ReturnType<typeof line>[] = []) => ({
    height: 800,
    lines: [
      line("Acme Handbook - Internal", 780),
      line(`Body text that is different on page ${n} ${"x".repeat(n)}`, 400),
      line(`Page ${n} of 5`, 30),
      ...extra,
    ],
  });

  it("drops headers and page-number footers that repeat on most pages", () => {
    const kept = dropRepeatedPageEdges([1, 2, 3, 4, 5].map((n) => page(n)));
    expect(kept.flat().map((l) => l.text)).toEqual([1, 2, 3, 4, 5].map((n) => `Body text that is different on page ${n} ${"x".repeat(n)}`));
  });

  it("keeps table rows, even when the column headings repeat at the top of every page", () => {
    const pages = [1, 2, 3, 4].map((n) => page(n, [line("Item | Price | Date", 770, 3)]));
    const kept = dropRepeatedPageEdges(pages);
    expect(kept.flat().filter((l) => l.text === "Item | Price | Date")).toHaveLength(4);
  });

  it("keeps a line at the top of only a couple of pages", () => {
    const pages = [1, 2, 3, 4, 5, 6].map((n) => ({
      height: 800,
      lines: [line(n <= 2 ? "Draft" : `Unique heading ${"y".repeat(n)}`, 780), line(`Body ${"z".repeat(n)}`, 400)],
    }));
    expect(dropRepeatedPageEdges(pages).flat().filter((l) => l.text === "Draft")).toHaveLength(2);
  });

  it("drops a footer split into two pieces, like a title on the left and the page number on the right", () => {
    const pages = [1, 2, 3, 4, 5].map((n) => ({
      height: 800,
      lines: [line(`Body ${"b".repeat(n)}`, 400), line(`Acme Ltd - Employee Handbook | Page ${n}`, 30, 2)],
    }));
    expect(dropRepeatedPageEdges(pages).flat().map((l) => l.text)).toEqual([1, 2, 3, 4, 5].map((n) => `Body ${"b".repeat(n)}`));
  });

  it("drops a header whose section name changes, when the rest of it repeats", () => {
    const sections = ["Section 1: Overview", "Section 1: Overview", "Section 2: Leave", "Section 3: Pay", "Section 3: Pay"];
    const pages = sections.map((section, i) => ({
      height: 800,
      lines: [line(`${section} | Acme Logistics Pvt Ltd | Confidential`, 780, 2), line(`Body ${"b".repeat(i + 1)}`, 400)],
    }));
    expect(dropRepeatedPageEdges(pages).flat().map((l) => l.text)).toEqual([1, 2, 3, 4, 5].map((n) => `Body ${"b".repeat(n)}`));
  });

  it("keeps a body sentence near the bottom that only starts with a common label", () => {
    const pages = [1, 2, 3, 4, 5].map((n) => ({
      height: 800,
      lines: [
        line(`Clause 1.${n} | At site ${n} the manager records every visitor in the logbook ${"v".repeat(n)}.`, 70, 2),
        line(`Page ${n}`, 30),
      ],
    }));
    const kept = dropRepeatedPageEdges(pages).flat().map((l) => l.text);
    expect(kept).toHaveLength(5);
    expect(kept.every((t) => t.startsWith("Clause"))).toBe(true);
  });

  it("keeps everything in a short document (fewer than 3 pages)", () => {
    const kept = dropRepeatedPageEdges([page(1), page(2)]);
    expect(kept.flat()).toHaveLength(6);
  });
});
