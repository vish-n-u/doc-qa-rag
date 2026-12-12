// The whole processing pipeline against the real test database:
// queue -> worker -> chunks. OpenAI is replaced by a fake embedder, so these
// tests cost nothing and run offline.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, withUser } from "../src/db.js";
import { extractDocument } from "../src/ingest/extract.js";
import { ProcessingError, failureMessages, type FileType } from "../src/ingest/types.js";
import { EMBEDDING_DIMENSIONS, type Embedder } from "../src/ai/embed.js";
import { processNextJob, type Deps } from "../src/worker/process-job.js";
import { makePdf } from "./helpers/make-pdf.js";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set to run these tests`);
  return value;
}

const pool = createPool(env("DATABASE_URL"), 2);
const authPool = createPool(env("AUTH_DATABASE_URL"), 1);
const userA = `pipe-a-${randomUUID()}`;
const userB = `pipe-b-${randomUUID()}`;

const fakeEmbed: Embedder = async (texts) =>
  texts.map(() => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0)));
// These tests use PDFs without tables or scans, so nothing should be transcribed.
const noTranscriber = async () => {
  throw new Error("unexpected transcription");
};
const deps: Deps = { pool, extract: extractDocument, embed: fakeEmbed, transcribe: noTranscriber, spendCapReached: async () => false };

// Does what the upload endpoint does: document, file and job in one transaction.
async function upload(userId: string, filename: string, fileType: FileType, bytes: Uint8Array): Promise<string> {
  return withUser(pool, userId, async (client) => {
    const doc = await client.query<{ id: string }>(
      "INSERT INTO documents (user_id, filename, file_type, size_bytes) VALUES ($1, $2, $3, $4) RETURNING id",
      [userId, filename, fileType, bytes.length],
    );
    const id = doc.rows[0]!.id;
    await client.query("INSERT INTO document_files (document_id, user_id, content) VALUES ($1, $2, $3)", [
      id,
      userId,
      Buffer.from(bytes),
    ]);
    await client.query("INSERT INTO jobs (document_id, user_id) VALUES ($1, $2)", [id, userId]);
    return id;
  });
}

async function drainQueue(d: Deps = deps) {
  while (await processNextJob(d)) {
    // keep going until the queue is empty
  }
}

async function readAs(userId: string, sql: string, params: unknown[] = []) {
  return withUser(pool, userId, async (client) => (await client.query(sql, params)).rows);
}

const handbook = makePdf([
  [
    { text: "Employee Handbook", size: 22 },
    { text: "Time off", size: 16, newParagraph: true },
    ...Array.from({ length: 35 }, (_, i) => ({ text: `Leave rule ${i + 1} is written on page 1.`, newParagraph: i % 4 === 0 })),
  ],
  [{ text: "Invoice 4471 was paid in full. This is page 2.", newParagraph: true }],
]);

beforeAll(async () => {
  for (const id of [userA, userB]) {
    await authPool.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'Test', $2, false)`, [
      id,
      `${id}@example.test`,
    ]);
  }
  await drainQueue(); // start from an empty queue
});

afterAll(async () => {
  await authPool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [[userA, userB]]);
  await Promise.all([pool.end(), authPool.end()]);
});

describe("processing an upload", () => {
  it("turns a PDF into chunks with correct page numbers and marks it ready", async () => {
    const id = await upload(userA, "handbook.pdf", "pdf", handbook);
    await drainQueue();

    const [doc] = await readAs(userA, "SELECT status, page_count, error_message FROM documents WHERE id = $1", [id]);
    expect(doc).toEqual({ status: "ready", page_count: 2, error_message: null });

    const chunks = await readAs(
      userA,
      "SELECT content, page_start, page_end, heading FROM chunks WHERE document_id = $1 ORDER BY chunk_index",
      [id],
    );
    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk.content.startsWith("Employee Handbook > Time off\n\n")).toBe(true);
      for (const match of (chunk.content as string).matchAll(/page (\d)/g)) {
        expect(Number(match[1])).toBeGreaterThanOrEqual(chunk.page_start);
        expect(Number(match[1])).toBeLessThanOrEqual(chunk.page_end);
      }
    }
    expect(chunks.find((c) => c.content.includes("Invoice 4471"))?.page_end).toBe(2);

    const [job] = await readAs(userA, "SELECT status FROM jobs WHERE document_id = $1", [id]);
    expect(job).toEqual({ status: "done" });
  });

  it("keeps one user's chunks, files and jobs invisible to another user", async () => {
    const id = await upload(userA, "private.md", "md", new TextEncoder().encode("# Secret\n\nOnly A may read this."));
    await drainQueue();
    expect(await readAs(userA, "SELECT id FROM chunks WHERE document_id = $1", [id])).toHaveLength(1);

    // User B, with queries that "forget" to filter by user:
    expect(await readAs(userB, "SELECT id FROM chunks WHERE document_id = $1", [id])).toEqual([]);
    expect(await readAs(userB, "SELECT document_id FROM document_files WHERE document_id = $1", [id])).toEqual([]);
    expect(await readAs(userB, "SELECT id FROM jobs WHERE document_id = $1", [id])).toEqual([]);
    expect(await readAs(userB, "SELECT id FROM chunks")).toEqual([]);
  });

  it("marks the document failed, with no chunks, when embeddings fail", async () => {
    const id = await upload(userA, "notes.txt", "txt", new TextEncoder().encode("Some notes."));
    await drainQueue({
      ...deps,
      embed: async () => {
        throw new ProcessingError("embedding_failed");
      },
    });
    const [doc] = await readAs(userA, "SELECT status, error_message FROM documents WHERE id = $1", [id]);
    expect(doc).toEqual({ status: "failed", error_message: failureMessages.embedding_failed });
    expect(await readAs(userA, "SELECT id FROM chunks WHERE document_id = $1", [id])).toEqual([]);
  });

  it("marks a damaged file failed with a clear message", async () => {
    const id = await upload(userA, "broken.pdf", "pdf", new TextEncoder().encode("%PDF-1.4 broken"));
    await drainQueue();
    const [doc] = await readAs(userA, "SELECT status, error_message FROM documents WHERE id = $1", [id]);
    expect(doc).toEqual({ status: "failed", error_message: failureMessages.unreadable });
  });

  it("does not bring back a document deleted while it was being processed", async () => {
    const id = await upload(userA, "deleted.txt", "txt", new TextEncoder().encode("Delete me mid-way."));
    await drainQueue({
      ...deps,
      // The user deletes the document after extraction, before chunks are saved.
      extract: async (fileType, bytes) => {
        const result = await extractDocument(fileType, bytes);
        await withUser(pool, userA, (client) => client.query("DELETE FROM documents WHERE id = $1", [id]));
        return result;
      },
    });
    expect(await readAs(userA, "SELECT id FROM documents WHERE id = $1", [id])).toEqual([]);
    expect(await readAs(userA, "SELECT id FROM chunks WHERE document_id = $1", [id])).toEqual([]);
    expect(await readAs(userA, "SELECT id FROM jobs WHERE document_id = $1", [id])).toEqual([]);
    expect(await readAs(userA, "SELECT document_id FROM document_files WHERE document_id = $1", [id])).toEqual([]);
  });

  it("lets the worker claim a job without seeing any document content", async () => {
    await upload(userB, "b.txt", "txt", new TextEncoder().encode("B's text."));
    const result = await pool.query("SELECT * FROM claim_next_job()");
    expect(result.fields.map((f) => f.name).sort()).toEqual(["attempts", "document_id", "job_id", "user_id"]);
    // The claimed job stays locked; deleting the test users afterwards removes it.
  });
});
