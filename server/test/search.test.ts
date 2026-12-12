// Search tests against the real test database. Embeddings are hand-made
// vectors here (no OpenAI), so we control exactly which chunk is "closest".
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS } from "../src/ai/embed.js";
import { createPool, withUser } from "../src/db.js";
import { reciprocalRankFusion, RRF_K } from "../src/search/fuse.js";
import { searchChunks } from "../src/search/search.js";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set to run these tests`);
  return value;
}

const pool = createPool(env("DATABASE_URL"), 2);
const authPool = createPool(env("AUTH_DATABASE_URL"), 1);
const userA = `search-a-${randomUUID()}`;
const userB = `search-b-${randomUUID()}`;

// A vector pointing in direction `axis`. Two different axes are unrelated in meaning.
function direction(axis: number): number[] {
  return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === axis ? 1 : 0));
}

async function addDocument(
  userId: string,
  status: "ready" | "processing" | "failed",
  chunks: { content: string; axis: number }[],
): Promise<string[]> {
  return withUser(pool, userId, async (client) => {
    const doc = await client.query<{ id: string }>(
      `INSERT INTO documents (user_id, filename, file_type, size_bytes, status)
       VALUES ($1, 'doc.txt', 'txt', 10, $2) RETURNING id`,
      [userId, status],
    );
    const ids: string[] = [];
    for (const [i, chunk] of chunks.entries()) {
      const row = await client.query<{ id: string }>(
        `INSERT INTO chunks (document_id, user_id, chunk_index, content, token_count, embedding)
         VALUES ($1, $2, $3, $4, 10, $5::vector) RETURNING id`,
        [doc.rows[0]!.id, userId, i, chunk.content, JSON.stringify(direction(chunk.axis))],
      );
      ids.push(row.rows[0]!.id);
    }
    return ids;
  });
}

let hyphenA: string;
let invoiceA = "";
let leaveA = "";
let leaveB = "";

beforeAll(async () => {
  for (const id of [userA, userB]) {
    await authPool.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'Test', $2, false)`, [
      id,
      `${id}@example.test`,
    ]);
  }
  [invoiceA, leaveA, , hyphenA] = (await addDocument(userA, "ready", [
    { content: "Invoices\n\nInvoice 4471 from Northwind was approved on 3 March.", axis: 1 },
    { content: "Time off\n\nNew parents receive 16 weeks of paid parental leave.", axis: 2 },
    { content: "Expenses\n\nKeep receipts for every purchase.", axis: 3 },
    // A word split across two PDF lines with a hyphen, as the extractor stores it.
    { content: "Contracts\n\nEvery new employ- ment contract needs a signature.", axis: 4 },
  ])) as [string, string, string, string];
  [leaveB] = (await addDocument(userB, "ready", [
    { content: "Holidays\n\nStaff get 25 days of annual leave.", axis: 2 },
  ])) as [string];
  // Not ready: must never be searched.
  await addDocument(userA, "processing", [{ content: "Invoice 4471 draft copy, still processing.", axis: 1 }]);
  await addDocument(userA, "failed", [{ content: "Invoice 4471 broken copy.", axis: 1 }]);
});

afterAll(async () => {
  await authPool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [[userA, userB]]);
  await Promise.all([pool.end(), authPool.end()]);
});

describe("reciprocalRankFusion", () => {
  it("adds 1/(60 + rank) from each list and puts chunks found by both first", () => {
    const fused = reciprocalRankFusion(
      { meaning: [{ chunkId: "a" }, { chunkId: "b" }], words: [{ chunkId: "b" }, { chunkId: "c" }] },
      10,
    );
    expect(fused.map((f) => f.chunkId)).toEqual(["b", "a", "c"]);
    expect(fused[0]!.score).toBeCloseTo(1 / (RRF_K + 2) + 1 / (RRF_K + 1));
    expect(fused[0]!.ranks).toEqual({ meaning: 2, words: 1 });
  });

  it("keeps only the requested number of results", () => {
    const list = Array.from({ length: 50 }, (_, i) => ({ chunkId: `c${i}` }));
    expect(reciprocalRankFusion({ meaning: list }, 30)).toHaveLength(30);
  });
});

describe("searchChunks", () => {
  it("finds an exact invoice number by words, even when other words don't match", async () => {
    const hits = await searchChunks(pool, userA, direction(999), "What is the status of Invoice 4471?");
    expect(hits[0]!.chunkId).toBe(invoiceA);
    expect(hits[0]!.ranks.words).toBe(1);
  });

  it("finds a word that the PDF split across two lines with a hyphen", async () => {
    const hits = await searchChunks(pool, userA, direction(999), "employment");
    expect(hits[0]!.chunkId).toBe(hyphenA);
    expect(hits[0]!.ranks.words).toBe(1);
  });

  it("finds a chunk by meaning when no words match", async () => {
    // "time off for my baby" shares no word with "parental leave"; here the
    // question's vector points the same way as the parental-leave chunk.
    const hits = await searchChunks(pool, userA, direction(2), "time off for my baby");
    expect(hits[0]!.chunkId).toBe(leaveA);
    expect(hits[0]!.ranks.meaning).toBe(1);
  });

  it("never returns another user's chunks, even when they are the best match", async () => {
    // User B asks with exactly A's words and A's vector.
    const hits = await searchChunks(pool, userB, direction(1), "Invoice 4471 from Northwind was approved");
    expect(hits.map((h) => h.chunkId)).toEqual([leaveB]);
  });

  it("ignores documents that are still processing or failed", async () => {
    const hits = await searchChunks(pool, userA, direction(1), "Invoice 4471 draft broken copy");
    const contents = hits.map((h) => h.content);
    expect(contents.some((c) => c.includes("still processing") || c.includes("broken copy"))).toBe(false);
  });

  it("copes with questions made only of common words or odd symbols", async () => {
    await expect(searchChunks(pool, userA, direction(5), "for my the of")).resolves.toBeDefined();
    await expect(searchChunks(pool, userA, direction(5), "4471's & (test) | ! <-> 'quote' :*")).resolves.toBeDefined();
  });

  it("returns at most 30 results", async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ content: `Policy note ${i} about leave.`, axis: 10 + i }));
    await addDocument(userA, "ready", many);
    const hits = await searchChunks(pool, userA, direction(10), "policy note leave");
    expect(hits.length).toBe(30);
  });
});
