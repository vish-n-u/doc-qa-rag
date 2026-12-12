// Searches one user's chunks two ways and merges the results.
//
//   Meaning search: compares the question's embedding with every chunk's
//   embedding. Finds "parental leave" for "time off for my baby".
//   Word search: Postgres full-text search. Finds exact terms like "Invoice 4471"
//   that meaning search can blur.
//
// Both run inside withUser(), so row-level security applies, and both also
// filter by user_id explicitly.
import type pg from "pg";
import { withUser } from "../db.js";
import { reciprocalRankFusion } from "./fuse.js";

export const RESULTS_PER_SEARCH = 30;
export const RESULTS_KEPT = 30;

export type SearchHit = {
  chunkId: string;
  documentId: string;
  filename: string;
  pageStart: number | null;
  pageEnd: number | null;
  heading: string | null;
  content: string;
  // Warnings such as "unverified_scan" (see ingest/types.ts).
  flags: string[];
  score: number;
  // Rank in each search that found it, e.g. { meaning: 1, words: 4 }.
  ranks: { meaning?: number; words?: number };
};

export async function searchChunks(
  pool: pg.Pool,
  userId: string,
  // The question's embedding, for meaning search.
  questionEmbedding: number[],
  // The words to look for, for word search.
  wordQuery: string,
): Promise<SearchHit[]> {
  return withUser(pool, userId, async (client) => {
    const [meaning, words] = await Promise.all([
      meaningSearch(client, userId, questionEmbedding),
      wordSearch(client, userId, wordQuery),
    ]);
    const fused = reciprocalRankFusion({ meaning, words }, RESULTS_KEPT);
    if (fused.length === 0) return [];

    const details = await client.query<Omit<SearchHit, "score" | "ranks">>(
      `SELECT c.id AS "chunkId", c.document_id AS "documentId", d.filename,
              c.page_start AS "pageStart", c.page_end AS "pageEnd", c.heading, c.content, c.flags
       FROM chunks c JOIN documents d ON d.id = c.document_id
       WHERE c.id = ANY($1) AND c.user_id = $2`,
      [fused.map((f) => f.chunkId), userId],
    );
    const byId = new Map(details.rows.map((row) => [row.chunkId, row]));
    return fused.flatMap((f) => {
      const row = byId.get(f.chunkId);
      return row ? [{ ...row, score: f.score, ranks: f.ranks }] : [];
    });
  });
}

// One pooled connection can only run one query at a time, so the two searches
// are queued on it. "At the same time" here means neither depends on the other.

async function meaningSearch(client: pg.PoolClient, userId: string, embedding: number[]) {
  // `<=>` is pgvector's cosine distance (0 = same meaning). There is no vector
  // index, so Postgres compares every chunk: exact search, nothing silently missed.
  const result = await client.query<{ chunkId: string }>(
    `SELECT c.id AS "chunkId"
     FROM chunks c JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
     WHERE c.user_id = $2 AND d.status = 'ready'
     ORDER BY c.embedding <=> $1::vector, c.id
     LIMIT $3`,
    [JSON.stringify(embedding), userId, RESULTS_PER_SEARCH],
  );
  return result.rows;
}

async function wordSearch(client: pg.PoolClient, userId: string, question: string) {
  // Turns the question into search terms joined with OR ("|"), so a chunk
  // matching *any* word is found. Postgres's own English rules drop common
  // words ("for", "my") and reduce words to their stem ("invoices" -> "invoic").
  // Chunks matching more and rarer terms rank higher.
  const result = await client.query<{ chunkId: string }>(
    `WITH terms AS (
       SELECT string_agg(quote_literal(lexeme), ' | ') AS query_text
       FROM unnest(tsvector_to_array(to_tsvector('english', $1))) AS lexeme
     ),
     query AS (
       SELECT to_tsquery('simple', query_text) AS q FROM terms WHERE query_text IS NOT NULL
     )
     SELECT c.id AS "chunkId"
     FROM chunks c
     JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
     CROSS JOIN query
     WHERE c.user_id = $2 AND d.status = 'ready' AND c.search_vector @@ query.q
     ORDER BY ts_rank_cd(c.search_vector, query.q) DESC, c.id
     LIMIT $3`,
    [question, userId, RESULTS_PER_SEARCH],
  );
  return result.rows;
}
