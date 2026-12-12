// Database rules for answers: deleting a document removes every question and
// answer that cited it; spending adds up per day.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addSpend, costInMicrodollars, spentTodayMicrodollars } from "../src/ai/spend.js";
import { createPool, withUser } from "../src/db.js";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set to run these tests`);
  return value;
}

const pool = createPool(env("DATABASE_URL"), 2);
const authPool = createPool(env("AUTH_DATABASE_URL"), 1);
const user = `answers-${randomUUID()}`;

beforeAll(async () => {
  await authPool.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'T', $2, false)`, [
    user,
    `${user}@example.test`,
  ]);
});
afterAll(async () => {
  await authPool.query(`DELETE FROM "user" WHERE id = $1`, [user]);
  await Promise.all([pool.end(), authPool.end()]);
});

async function documentWithAnsweredQuestion() {
  return withUser(pool, user, async (c) => {
    const doc = await c.query<{ id: string }>(
      `INSERT INTO documents (user_id, filename, file_type, size_bytes, status) VALUES ($1, 'a.txt', 'txt', 1, 'ready') RETURNING id`,
      [user],
    );
    const docId = doc.rows[0]!.id;
    const chunk = await c.query<{ id: string }>(
      `INSERT INTO chunks (document_id, user_id, chunk_index, content, token_count, embedding)
       VALUES ($1, $2, 0, 'Fact.', 2, array_fill(0.1, ARRAY[1536])::vector) RETURNING id`,
      [docId, user],
    );
    const chat = await c.query<{ id: string }>("INSERT INTO chats (user_id) VALUES ($1) RETURNING id", [user]);
    const question = await c.query<{ id: string }>(
      `INSERT INTO questions (chat_id, user_id, text, answer_status) VALUES ($1, $2, 'q', 'answered') RETURNING id`,
      [chat.rows[0]!.id, user],
    );
    await c.query(
      `INSERT INTO answer_claims (question_id, user_id, position, claim, quote, chunk_id, document_id)
       VALUES ($1, $2, 0, 'Fact.', 'Fact.', $3, $4)`,
      [question.rows[0]!.id, user, chunk.rows[0]!.id, docId],
    );
    return { docId, questionId: question.rows[0]!.id };
  });
}

describe("answers", () => {
  it("deleting a document deletes the questions and answers that cited it", async () => {
    const { docId, questionId } = await documentWithAnsweredQuestion();
    await withUser(pool, user, (c) => c.query("DELETE FROM documents WHERE id = $1", [docId]));
    const left = await withUser(pool, user, async (c) => ({
      questions: (await c.query("SELECT 1 FROM questions WHERE id = $1", [questionId])).rowCount,
      claims: (await c.query("SELECT 1 FROM answer_claims WHERE question_id = $1", [questionId])).rowCount,
    }));
    expect(left).toEqual({ questions: 0, claims: 0 });
  });

  it("can't save a claim citing a document that no longer exists", async () => {
    const { docId, questionId } = await documentWithAnsweredQuestion();
    const chunkId = await withUser(pool, user, async (c) => {
      const row = await c.query<{ chunk_id: string }>("SELECT chunk_id FROM answer_claims WHERE question_id = $1", [questionId]);
      await c.query("DELETE FROM answer_claims WHERE question_id = $1", [questionId]);
      return row.rows[0]!.chunk_id;
    });
    await withUser(pool, user, (c) => c.query("DELETE FROM documents WHERE id = $1", [docId]));
    const insert = withUser(pool, user, async (c) => {
      const chat = await c.query<{ id: string }>("INSERT INTO chats (user_id) VALUES ($1) RETURNING id", [user]);
      const q = await c.query<{ id: string }>("INSERT INTO questions (chat_id, user_id, text) VALUES ($1, $2, 'q') RETURNING id", [
        chat.rows[0]!.id,
        user,
      ]);
      await c.query(
        `INSERT INTO answer_claims (question_id, user_id, position, claim, quote, chunk_id, document_id)
         VALUES ($1, $2, 0, 'x', 'x', $3, $4)`,
        [q.rows[0]!.id, user, chunkId, docId],
      );
    });
    await expect(insert).rejects.toMatchObject({ code: "23503" });
  });
});

describe("spending", () => {
  it("works out cost from tokens and adds it to today's total", async () => {
    const prices = { chatInputPerMillion: 0.1, chatOutputPerMillion: 0.5, embeddingPerMillion: 0.02 };
    // 10,000 input tokens at $0.10/M = $0.001 = 1000 microdollars; 2,000 output at $0.50/M = 1000.
    expect(costInMicrodollars(prices, { kind: "chat", inputTokens: 10_000, outputTokens: 2_000 })).toBe(2000);
    expect(costInMicrodollars(prices, { kind: "embedding", inputTokens: 50_000, outputTokens: 0 })).toBe(1000);

    const before = await spentTodayMicrodollars(pool);
    await addSpend(pool, 2000);
    await addSpend(pool, 1000);
    expect(await spentTodayMicrodollars(pool)).toBe(before + 3000);
  });
});
