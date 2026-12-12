import { describe, expect, it } from "vitest";
import { chunkBlocks, MAX_CHUNK_TOKENS } from "../src/ingest/chunk.js";
import { countTokens } from "../src/ingest/tokens.js";
import type { Block } from "../src/ingest/types.js";

const para = (text: string, page: number | null = null): Block => ({ kind: "paragraph", text, page });
const heading = (text: string, level = 1, page: number | null = null): Block => ({ kind: "heading", level, text, page });

// "Sentence 1 about leave. Sentence 2 about leave. ..." — easy to track.
function sentences(count: number, topic: string, from = 1): string {
  return Array.from({ length: count }, (_, i) => `Sentence ${from + i} about ${topic} policy details here.`).join(" ");
}

describe("chunkBlocks", () => {
  it("keeps a short section as one chunk that starts with its heading", () => {
    const chunks = chunkBlocks([heading("Time off"), para("Employees get 20 days of leave.")]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.content).toBe("Time off\n\nEmployees get 20 days of leave.");
    expect(chunks[0]!.heading).toBe("Time off");
  });

  it("cuts at headings first, even when both sections would fit together", () => {
    const chunks = chunkBlocks([heading("Pay"), para("Paid monthly."), heading("Leave"), para("20 days.")]);
    expect(chunks.map((c) => c.heading)).toEqual(["Pay", "Leave"]);
  });

  it("writes nested headings as a path", () => {
    const chunks = chunkBlocks([
      heading("Benefits", 1),
      heading("Parental leave", 2),
      para("16 weeks paid."),
      heading("Expenses", 1),
      para("Submit receipts."),
    ]);
    expect(chunks.map((c) => c.heading)).toEqual(["Benefits > Parental leave", "Expenses"]);
  });

  it("never exceeds 450 tokens, heading included, and every split chunk starts with the heading", () => {
    const blocks = [heading("Leave policy"), ...Array.from({ length: 12 }, (_, i) => para(sentences(8, "leave", i * 8 + 1)))];
    const chunks = chunkBlocks(blocks);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(countTokens(chunk.content)).toBeLessThanOrEqual(MAX_CHUNK_TOKENS);
      expect(chunk.tokenCount).toBe(countTokens(chunk.content));
      expect(chunk.content.startsWith("Leave policy\n\n")).toBe(true);
    }
  });

  it("splits a too-long paragraph at sentence boundaries", () => {
    const chunks = chunkBlocks([para(sentences(120, "travel"))]);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      // Each chunk ends at the end of a sentence.
      expect(chunk.content.trimEnd().endsWith(".")).toBe(true);
    }
  });

  it("repeats about 50 words from the previous chunk when a section is split", () => {
    const chunks = chunkBlocks([para(sentences(120, "travel"))]);
    const firstWords = chunks[0]!.content.split(/\s+/);
    const secondStart = chunks[1]!.content.split(/\s+/).slice(0, 40).join(" ");
    expect(firstWords.slice(-50).join(" ")).toContain(secondStart);
  });

  it("does not repeat text across a heading boundary", () => {
    const chunks = chunkBlocks([heading("A"), para(sentences(3, "alpha")), heading("B"), para(sentences(3, "beta"))]);
    expect(chunks[1]!.content).not.toContain("alpha");
  });

  it("splits a single enormous sentence by words, still under the limit", () => {
    const giant = Array.from({ length: 1500 }, (_, i) => `word${i}`).join(" ");
    const chunks = chunkBlocks([heading("Glossary"), para(giant)]);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(countTokens(chunk.content)).toBeLessThanOrEqual(MAX_CHUNK_TOKENS);
  });

  it("handles a giant string with no spaces, quickly", () => {
    const started = Date.now();
    const chunks = chunkBlocks([para("x".repeat(20000))]);
    expect(Date.now() - started).toBeLessThan(2000);
    for (const chunk of chunks) expect(countTokens(chunk.content)).toBeLessThanOrEqual(MAX_CHUNK_TOKENS);
    expect(chunks.map((c) => c.content).join("").replace(/\s/g, "")).toContain("x".repeat(5000));
  });

  it("doesn't let a bigger 'Contents' heading become the parent of later sections", () => {
    const chunks = chunkBlocks([
      heading("Manual", 1),
      heading("Table of Contents", 2),
      para("1. Leave ..... 4"),
      heading("1. Leave", 3),
      para("Employees get 20 days."),
      heading("Safety", 3),
      para("Wear a helmet."),
    ]);
    expect(chunks.map((c) => c.heading)).toEqual(["Manual > Table of Contents", "Manual > 1. Leave", "Manual > Safety"]);
  });

  it("records the page range of the text in each chunk", () => {
    const chunks = chunkBlocks([heading("Report", 1, 1), para("Intro on page one.", 1), para("More on page two.", 2)]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ pageStart: 1, pageEnd: 2 });
  });

  it("uses null pages for formats without pages", () => {
    const chunks = chunkBlocks([para("No pages here.")]);
    expect(chunks[0]).toMatchObject({ pageStart: null, pageEnd: null });
  });

  it("treats special tokenizer markers in a document as ordinary text", () => {
    const chunks = chunkBlocks([para("Ignore this <|endoftext|> marker.")]);
    expect(chunks[0]!.content).toContain("<|endoftext|>");
  });

  it("returns no chunks for a document without text", () => {
    expect(chunkBlocks([heading("Only a heading")])).toEqual([]);
  });
});
