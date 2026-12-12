// Processes one job from the queue: file -> text -> chunks -> embeddings -> database.
//
// The document only becomes "ready" in the same transaction that saves its
// chunks, so nobody ever sees a half-processed document as ready.
import type pg from "pg";
import { withUser } from "../db.js";
import { chunkBlocks } from "../ingest/chunk.js";
import { fixInvisible } from "../ingest/characters.js";
import { ProcessingError, failureMessages, type Block, type Extracted, type FailureReason, type FileType } from "../ingest/types.js";
import type { Embedder } from "../ai/embed.js";
import type { Transcriber } from "../ai/transcribe.js";
import { applyTranscriptions, type Transcription } from "../ingest/transcription.js";

const MAX_ATTEMPTS = 3;
// Page pictures are read a few at a time, to be quick without flooding the API.
const TRANSCRIBE_AT_ONCE = 4;

export type Deps = {
  pool: pg.Pool;
  extract: (fileType: FileType, bytes: Uint8Array) => Promise<Extracted>;
  embed: Embedder;
  transcribe: Transcriber;
  // True once the app has spent its daily OpenAI budget.
  spendCapReached: () => Promise<boolean>;
};

type ClaimedJob = { job_id: string; user_id: string; document_id: string; attempts: number };

// Returns false when the queue is empty.
export async function processNextJob(deps: Deps): Promise<boolean> {
  const claimed = await deps.pool.query<ClaimedJob>("SELECT * FROM claim_next_job()");
  const job = claimed.rows[0];
  if (!job) return false;

  const started = Date.now();
  // Logs contain ids, counts and timings only.
  const ids = { jobId: job.job_id, documentId: job.document_id };

  try {
    if (job.attempts > MAX_ATTEMPTS) throw new ProcessingError("gave_up");

    const file = await withUser(deps.pool, job.user_id, async (client) => {
      const result = await client.query<{ file_type: FileType; content: Buffer }>(
        `SELECT d.file_type, f.content
         FROM documents d JOIN document_files f ON f.document_id = d.id
         WHERE d.id = $1 AND d.user_id = $2 AND d.status = 'processing'`,
        [job.document_id, job.user_id],
      );
      return result.rows[0];
    });
    if (!file) {
      // Deleted (or no longer waiting) since the job was queued. Nothing to do.
      await finishJob(deps.pool, job, "done");
      console.log("job skipped: document not waiting", ids);
      return true;
    }

    const raw = await deps.extract(file.file_type, file.content);
    const extracted = applyTranscriptions(raw, await transcribePages(deps, raw.pagesToTranscribe));
    // Invisible character differences ("ﬁ" stored as one character, soft
    // hyphens) are removed so word search works; visible text is unchanged.
    const drafts = chunkBlocks(extracted.blocks.map(fixBlockText));
    if (drafts.length === 0) throw new ProcessingError("no_text");
    const embeddings = await deps.embed(drafts.map((d) => d.content));

    await withUser(deps.pool, job.user_id, async (client) => {
      // Clears chunks from an earlier attempt that crashed part-way.
      await client.query("DELETE FROM chunks WHERE document_id = $1 AND user_id = $2", [job.document_id, job.user_id]);
      for (const [i, draft] of drafts.entries()) {
        // If the document was deleted meanwhile, the foreign key rejects this
        // insert and the whole transaction rolls back. Nothing comes back to life.
        await client.query(
          `INSERT INTO chunks (document_id, user_id, chunk_index, page_start, page_end, heading, content, token_count, embedding, flags)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector, $10)`,
          [
            job.document_id,
            job.user_id,
            draft.index,
            draft.pageStart,
            draft.pageEnd,
            draft.heading,
            draft.content,
            draft.tokenCount,
            JSON.stringify(embeddings[i]),
            draft.flags,
          ],
        );
      }
      await client.query(
        `UPDATE documents
         SET status = 'ready', page_count = $3, pages_without_text = $4, error_message = NULL, updated_at = now()
         WHERE id = $1 AND user_id = $2 AND status = 'processing'`,
        [job.document_id, job.user_id, extracted.pageCount, extracted.pagesWithoutText],
      );
      await client.query(
        "UPDATE jobs SET status = 'done', locked_until = NULL, updated_at = now() WHERE id = $1",
        [job.job_id],
      );
    });
    console.log("document ready", {
      ...ids,
      chunks: drafts.length,
      pagesTranscribed: raw.pagesToTranscribe.length,
      flaggedChunks: drafts.filter((d) => d.flags.length > 0).length,
      ms: Date.now() - started,
    });
  } catch (err) {
    const pgCode = (err as { code?: string }).code;
    if (pgCode === "23503") {
      // Foreign key violation: the document was deleted while we worked on it.
      console.log("document deleted during processing", { ...ids, ms: Date.now() - started });
      return true;
    }
    const reason: FailureReason = err instanceof ProcessingError ? err.reason : "unreadable";
    if (!(err instanceof ProcessingError)) {
      console.error("unexpected processing error", { ...ids, name: (err as Error).name, code: pgCode ?? "none" });
    }
    await markFailed(deps.pool, job, reason);
    console.log("document failed", { ...ids, reason, ms: Date.now() - started });
  }
  return true;
}

// Reads scanned and table pages from their pictures. Any failure fails the
// whole document: a half-read document must never show as ready.
async function transcribePages(deps: Deps, pages: Extracted["pagesToTranscribe"]): Promise<Transcription[]> {
  if (pages.length === 0) return [];
  if (await deps.spendCapReached()) throw new ProcessingError("daily_limit");

  const results: Transcription[] = [];
  for (let start = 0; start < pages.length; start += TRANSCRIBE_AT_ONCE) {
    const batch = pages.slice(start, start + TRANSCRIBE_AT_ONCE);
    try {
      const blocks = await Promise.all(batch.map((page) => deps.transcribe(page.image)));
      batch.forEach((page, i) => results.push({ page, blocks: blocks[i]! }));
    } catch {
      throw new ProcessingError("transcription_failed");
    }
  }
  return results;
}

async function markFailed(pool: pg.Pool, job: ClaimedJob, reason: FailureReason) {
  await withUser(pool, job.user_id, async (client) => {
    await client.query(
      `UPDATE documents SET status = 'failed', error_message = $3, updated_at = now()
       WHERE id = $1 AND user_id = $2 AND status = 'processing'`,
      [job.document_id, job.user_id, failureMessages[reason]],
    );
    await client.query("UPDATE jobs SET status = 'failed', locked_until = NULL, updated_at = now() WHERE id = $1", [
      job.job_id,
    ]);
  });
}

async function finishJob(pool: pg.Pool, job: ClaimedJob, status: "done" | "failed") {
  await withUser(pool, job.user_id, (client) =>
    client.query("UPDATE jobs SET status = $2, locked_until = NULL, updated_at = now() WHERE id = $1", [
      job.job_id,
      status,
    ]),
  );
}

// Applies fixInvisible to every piece of text in a block.
function fixBlockText(block: Block): Block {
  if (block.kind !== "table") return { ...block, text: fixInvisible(block.text) };
  return {
    ...block,
    title: block.title === null ? null : fixInvisible(block.title),
    header: block.header?.map(fixInvisible) ?? null,
    rows: block.rows.map((row) => ({ ...row, cells: row.cells.map(fixInvisible) })),
  };
}
