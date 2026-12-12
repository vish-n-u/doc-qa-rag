// Step 5: headings in body-size text, tables, scans, and tables that run
// across two pages.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS, type Embedder } from "../src/ai/embed.js";
import type { TranscribedBlock, Transcriber } from "../src/ai/transcribe.js";
import { createPool, withUser } from "../src/db.js";
import { chunkBlocks } from "../src/ingest/chunk.js";
import { extractDocument } from "../src/ingest/extract.js";
import { extractPdf } from "../src/ingest/extract-pdf.js";
import { countTokens } from "../src/ingest/tokens.js";
import { applyTranscriptions } from "../src/ingest/transcription.js";
import type { Block, Extracted, PageToTranscribe } from "../src/ingest/types.js";
import { processNextJob, type Deps } from "../src/worker/process-job.js";
import { makePdf } from "./helpers/make-pdf.js";

const headingsOf = (blocks: Block[]) => blocks.flatMap((b) => (b.kind === "heading" ? [b.text] : []));

describe("headings in body-size text", () => {
  it("finds ALL CAPS and bold section titles, and nests bold under ALL CAPS", async () => {
    const pdf = makePdf([
      [
        { text: "Jane Doe", size: 20 },
        { text: "SUMMARY", newParagraph: true },
        { text: "Developer with three years of experience building web apps." },
        { text: "EXPERIENCE", newParagraph: true },
        { text: "Senior Developer at Acme", bold: true, newParagraph: true },
        { text: "Built the billing system and led a team of four people." },
      ],
    ]);
    const { blocks } = await extractPdf(pdf);
    expect(headingsOf(blocks)).toEqual(["Jane Doe", "SUMMARY", "EXPERIENCE", "Senior Developer at Acme"]);
    const chunks = chunkBlocks(blocks);
    expect(chunks.map((c) => c.heading)).toEqual([
      "Jane Doe > SUMMARY",
      "Jane Doe > EXPERIENCE > Senior Developer at Acme",
    ]);
  });

  it("doesn't mistake ordinary lines for headings", async () => {
    const pdf = makePdf([
      [
        { text: "Body text that is long enough to set the usual font size for this page." },
        { text: "PLEASE READ THE TERMS BELOW CAREFULLY.", newParagraph: true },
        { text: "Note: bold sentences that end with punctuation are not headings.", bold: true, newParagraph: true },
        { text: "OK", newParagraph: true },
        { text: "More ordinary body text follows here to keep the size steady.", newParagraph: true },
      ],
    ]);
    const { blocks } = await extractPdf(pdf);
    expect(headingsOf(blocks)).toEqual([]);
  });
});

describe("table and scan pages", () => {
  const tableRows = [
    { cells: ["Item", "Quarter", "Amount"], bold: true },
    { cells: ["Laptops", "Q1", "12,480"] },
    { cells: ["Phones", "Q2", "3,150"] },
    { cells: ["Desks", "Q3", "990"] },
  ];

  it("sends pages that look like tables to be read from a picture, with the PDF's own text", async () => {
    const { blocks, pagesToTranscribe } = await extractPdf(
      makePdf([[{ text: "Spending report" }, ...tableRows], [{ text: "Plain page with only ordinary text on it." }]]),
    );
    expect(pagesToTranscribe.map((p) => [p.page, p.reason])).toEqual([[1, "table"]]);
    const page = pagesToTranscribe[0]!;
    expect(Buffer.from(page.image.subarray(0, 4)).toString("latin1")).toBe("\x89PNG");
    expect(page.pdfText).toContain("Laptops | Q1 | 12,480");
    // A bold heading row of a table is not mistaken for a section heading.
    expect(headingsOf(blocks)).toEqual([]);
  });

  it("sends pages with no text as scans", async () => {
    const { pagesToTranscribe, pagesWithoutText } = await extractPdf(
      makePdf([[{ text: "A normal first page with enough text." }], [{ shape: true }]]),
    );
    expect(pagesToTranscribe.map((p) => [p.page, p.reason])).toEqual([[2, "scan"]]);
    expect(pagesWithoutText).toEqual([2]);
  });
});

function page(n: number, reason: "scan" | "table", pdfText: string): PageToTranscribe {
  return { page: n, reason, image: new Uint8Array(), pdfText };
}
const table = (header: string[], rows: string[][], title = ""): TranscribedBlock => ({
  type: "table",
  text: "",
  title,
  header,
  rows,
});
const para = (text: string): TranscribedBlock => ({ type: "paragraph", text, title: "", header: [], rows: [] });

describe("applyTranscriptions", () => {
  const base: Extracted = {
    blocks: [
      { kind: "paragraph", text: "Laptops Q1 12,480 Phones Q2 3,150", page: 1 },
      { kind: "paragraph", text: "Desks Q3 990", page: 2 },
      { kind: "paragraph", text: "Closing notes.", page: 3 },
    ],
    pageCount: 3,
    pagesWithoutText: [],
    pagesToTranscribe: [],
  };

  it("joins a table that runs onto the next page into one table", () => {
    const result = applyTranscriptions(base, [
      { page: page(1, "table", "Item | Quarter | Amount\nLaptops | Q1 | 12,480\nPhones | Q2 | 3,150"), blocks: [table(["Item", "Quarter", "Amount"], [["Laptops", "Q1", "12,480"], ["Phones", "Q2", "3,150"]])] },
      { page: page(2, "table", "Desks | Q3 | 990"), blocks: [table([], [["Desks", "Q3", "990"]])] },
    ]);
    expect(result.blocks).toHaveLength(2);
    const merged = result.blocks[0]!;
    expect(merged.kind).toBe("table");
    if (merged.kind !== "table") return;
    expect(merged.header).toEqual(["Item", "Quarter", "Amount"]);
    expect(merged.rows.map((r) => [r.cells[0], r.page])).toEqual([["Laptops", 1], ["Phones", 1], ["Desks", 2]]);
    expect(merged.flags).toEqual([]);
    expect(result.blocks[1]).toMatchObject({ kind: "paragraph", text: "Closing notes.", page: 3 });
  });

  it("keeps two different tables apart", () => {
    const result = applyTranscriptions(base, [
      { page: page(1, "table", "A | B 1 2"), blocks: [table(["A", "B"], [["1", "2"]])] },
      { page: page(2, "table", "C | D 3 4"), blocks: [table(["C", "D"], [["3", "4"]])] },
    ]);
    expect(result.blocks.filter((b) => b.kind === "table")).toHaveLength(2);
  });

  it("flags a table with a number that isn't in the PDF's own text", () => {
    const result = applyTranscriptions(base, [
      // The model "read" 12,430 where the PDF says 12,480.
      { page: page(1, "table", "Laptops | Q1 | 12,480"), blocks: [table(["Item", "Amount"], [["Laptops", "12,430"]]), para("Total 12,480")] },
    ]);
    expect(result.blocks[0]).toMatchObject({ kind: "table", flags: ["unreliable_table"] });
    expect(result.blocks[1]).toMatchObject({ kind: "paragraph", flags: [] });
  });

  it("flags text read from a scan as unverified, and no longer counts the page as empty", () => {
    const scanned: Extracted = { ...base, pagesWithoutText: [2] };
    const result = applyTranscriptions(scanned, [{ page: page(2, "scan", ""), blocks: [para("Signed on 4 May 2025.")] }]);
    expect(result.blocks[1]).toMatchObject({ kind: "paragraph", text: "Signed on 4 May 2025.", flags: ["unverified_scan"] });
    expect(result.pagesWithoutText).toEqual([]);
  });
});

describe("chunking tables", () => {
  const rows = (count: number, page = 1) =>
    Array.from({ length: count }, (_, i) => ({ cells: [`Item ${i}`, `Note number ${i} about this item`, `${i * 10}`], page }));

  it("leaves rows as plain cells when a table has no heading row", () => {
    const chunks = chunkBlocks([{ kind: "table", title: null, header: null, rows: [{ cells: ["a", "1"], page: 1 }], page: 1 }]);
    expect(chunks[0]!.content).toBe("a | 1");
  });

  it("keeps a small table whole, in a chunk of its own", () => {
    const blocks: Block[] = [
      { kind: "heading", level: 1, text: "Budget", page: 1 },
      { kind: "paragraph", text: "Intro text.", page: 1 },
      { kind: "table", title: "Spending", header: ["Item", "Note", "Amount"], rows: rows(3), page: 1 },
      { kind: "paragraph", text: "After the table.", page: 1 },
    ];
    const chunks = chunkBlocks(blocks);
    expect(chunks.map((c) => c.content)).toEqual([
      "Budget\n\nIntro text.",
      "Budget\n\nSpending\nItem | Note | Amount\nItem: Item 0 | Note: Note number 0 about this item | Amount: 0\nItem: Item 1 | Note: Note number 1 about this item | Amount: 10\nItem: Item 2 | Note: Note number 2 about this item | Amount: 20",
      "Budget\n\nAfter the table.",
    ]);
  });

  it("splits a big table between rows, repeating title and headings, with correct pages", () => {
    const big = [...rows(60, 1), ...rows(60, 2)];
    const chunks = chunkBlocks([
      { kind: "table", title: "Spending", header: ["Item", "Note", "Amount"], rows: big, page: 1, flags: ["unreliable_table"] },
    ]);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(chunk.content.startsWith("Spending\nItem | Note | Amount\nItem: Item ")).toBe(true);
      expect(countTokens(chunk.content)).toBeLessThanOrEqual(450);
      expect(chunk.flags).toEqual(["unreliable_table"]);
    }
    // Every row appears exactly once, whole.
    const allRows = chunks.flatMap((c) => c.content.split("\n").slice(2));
    expect(allRows).toHaveLength(120);
    expect(chunks[0]!.pageStart).toBe(1);
    expect(chunks.at(-1)!.pageEnd).toBe(2);
  });
});

describe("worker: a table spanning two pages", () => {
  const pool = createPool(process.env.DATABASE_URL!, 2);
  const authPool = createPool(process.env.AUTH_DATABASE_URL!, 1);
  const user = `tables-${randomUUID()}`;
  const fakeEmbed: Embedder = async (texts) => texts.map(() => Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0.1));

  // Two pages: the table starts on page 1 and continues on page 2 without headings.
  const pdf = makePdf([
    [
      { text: "Quarterly spending", size: 18 },
      { cells: ["Item", "Quarter", "Amount"], bold: true },
      { cells: ["Laptops", "Q1", "12,480"] },
      { cells: ["Phones", "Q2", "3,150"] },
      { cells: ["Chairs", "Q2", "1,200"] },
    ],
    [
      { cells: ["Desks", "Q3", "990"] },
      { cells: ["Monitors", "Q4", "4,400"] },
      { cells: ["Cables", "Q4", "75"] },
    ],
  ]);
  const goodTranscriber: Transcriber = async () => {
    // The fake can't see which page it's given, so it answers in call order.
    calls++;
    return calls === 1
      ? [table(["Item", "Quarter", "Amount"], [["Laptops", "Q1", "12,480"], ["Phones", "Q2", "3,150"], ["Chairs", "Q2", "1,200"]])]
      : [table([], [["Desks", "Q3", "990"], ["Monitors", "Q4", "4,400"], ["Cables", "Q4", "75"]])];
  };
  let calls = 0;

  async function upload(): Promise<string> {
    return withUser(pool, user, async (c) => {
      const doc = await c.query<{ id: string }>(
        "INSERT INTO documents (user_id, filename, file_type, size_bytes) VALUES ($1, 'spend.pdf', 'pdf', $2) RETURNING id",
        [user, pdf.length],
      );
      const id = doc.rows[0]!.id;
      await c.query("INSERT INTO document_files (document_id, user_id, content) VALUES ($1, $2, $3)", [id, user, Buffer.from(pdf)]);
      await c.query("INSERT INTO jobs (document_id, user_id) VALUES ($1, $2)", [id, user]);
      return id;
    });
  }
  const docState = (id: string) =>
    withUser(pool, user, async (c) => ({
      doc: (await c.query("SELECT status, error_message FROM documents WHERE id = $1", [id])).rows[0],
      chunks: (
        await c.query("SELECT content, page_start, page_end, flags FROM chunks WHERE document_id = $1 ORDER BY chunk_index", [id])
      ).rows,
    }));
  const deps = (over: Partial<Deps>): Deps => ({
    pool,
    extract: extractDocument,
    embed: fakeEmbed,
    transcribe: goodTranscriber,
    spendCapReached: async () => false,
    ...over,
  });

  beforeAll(async () => {
    await authPool.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'T', $2, false)`, [user, `${user}@example.test`]);
  });
  afterAll(async () => {
    await authPool.query(`DELETE FROM "user" WHERE id = $1`, [user]);
    await Promise.all([pool.end(), authPool.end()]);
  });

  it("stores the whole table as one chunk with its headings, citing both pages", async () => {
    calls = 0;
    const id = await upload();
    while (await processNextJob(deps({}))) {
      /* run until the queue is empty */
    }
    const { doc, chunks } = await docState(id);
    expect(doc).toMatchObject({ status: "ready" });
    const tableChunk = chunks.find((c) => c.content.includes("Monitors"));
    expect(tableChunk).toMatchObject({ page_start: 1, page_end: 2, flags: [] });
    // A row from page 2 sits under the headings from page 1.
    expect(tableChunk!.content).toContain("Item | Quarter | Amount\nItem: Laptops | Quarter: Q1 | Amount: 12,480");
    expect(tableChunk!.content).toContain("Item: Monitors | Quarter: Q4 | Amount: 4,400");
  });

  it("fails the document, rather than half-reading it, when a page can't be read", async () => {
    const id = await upload();
    const broken: Transcriber = async () => {
      throw new Error("API down");
    };
    while (await processNextJob(deps({ transcribe: broken }))) {
      /* run until the queue is empty */
    }
    const { doc, chunks } = await docState(id);
    expect(doc).toMatchObject({ status: "failed" });
    expect(doc.error_message).toMatch(/couldn't read the scanned or table pages/);
    expect(chunks).toEqual([]);
  });

  it("doesn't spend money on pictures once the daily cap is reached", async () => {
    const id = await upload();
    let used = false;
    const spy: Transcriber = async () => {
      used = true;
      return [];
    };
    while (await processNextJob(deps({ transcribe: spy, spendCapReached: async () => true }))) {
      /* run until the queue is empty */
    }
    const { doc } = await docState(id);
    expect(used).toBe(false);
    expect(doc).toMatchObject({ status: "failed" });
    expect(doc.error_message).toMatch(/daily usage limit/);
  });
});
