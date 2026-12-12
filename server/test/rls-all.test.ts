// Step 7, second layer: row-level security on its own. These queries skip our
// code's user filters on purpose; the database alone must keep users apart.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, withUser } from "../src/db.js";

const pool = createPool(process.env.DATABASE_URL!, 2);
const authPool = createPool(process.env.AUTH_DATABASE_URL!, 1);
const A = `rlsall-a-${randomUUID()}`;
const B = `rlsall-b-${randomUUID()}`;

// Every table that holds user data. A new one must be added here, and the first
// test fails if a table with a user_id column is missing from this list.
const USER_TABLES = ["documents", "document_files", "chunks", "jobs", "chats", "questions", "answer_claims"];

const ids = { doc: "", chunk: "", chat: "", question: "" };

beforeAll(async () => {
  for (const id of [A, B]) {
    await authPool.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'T', $2, false)`, [
      id,
      `${id}@example.test`,
    ]);
  }
  // One row of A's data in every table.
  await withUser(pool, A, async (c) => {
    ids.doc = (
      await c.query<{ id: string }>(
        `INSERT INTO documents (user_id, filename, file_type, size_bytes, status) VALUES ($1, 'a.txt', 'txt', 1, 'ready') RETURNING id`,
        [A],
      )
    ).rows[0]!.id;
    await c.query("INSERT INTO document_files (document_id, user_id, content) VALUES ($1, $2, 'x')", [ids.doc, A]);
    await c.query("INSERT INTO jobs (document_id, user_id, status) VALUES ($1, $2, 'done')", [ids.doc, A]);
    ids.chunk = (
      await c.query<{ id: string }>(
        `INSERT INTO chunks (document_id, user_id, chunk_index, content, token_count, embedding)
         VALUES ($1, $2, 0, 'secret', 1, array_fill(0.1, ARRAY[1536])::vector) RETURNING id`,
        [ids.doc, A],
      )
    ).rows[0]!.id;
    ids.chat = (await c.query<{ id: string }>("INSERT INTO chats (user_id) VALUES ($1) RETURNING id", [A])).rows[0]!.id;
    ids.question = (
      await c.query<{ id: string }>("INSERT INTO questions (chat_id, user_id, text) VALUES ($1, $2, 'q') RETURNING id", [ids.chat, A])
    ).rows[0]!.id;
    await c.query(
      `INSERT INTO answer_claims (question_id, user_id, position, claim, quote, chunk_id, document_id)
       VALUES ($1, $2, 0, 'c', 'secret', $3, $4)`,
      [ids.question, A, ids.chunk, ids.doc],
    );
  });
});

afterAll(async () => {
  await authPool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [[A, B]]);
  await Promise.all([pool.end(), authPool.end()]);
});

async function countA(userId: string | null): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const run = async (q: (sql: string, params: unknown[]) => Promise<{ rows: { n: string }[] }>) => {
    for (const table of USER_TABLES) {
      counts[table] = Number((await q(`SELECT count(*) AS n FROM ${table} WHERE user_id = $1`, [A])).rows[0]!.n);
    }
  };
  if (userId === null) await run((sql, params) => pool.query(sql, params));
  else await withUser(pool, userId, (c) => run((sql, params) => c.query(sql, params)));
  return counts;
}
const all = (n: number) => Object.fromEntries(USER_TABLES.map((t) => [t, n]));

describe("row-level security covers every table with user data", () => {
  it("is switched on, with a policy, for every table that has a user_id column", async () => {
    const result = await pool.query<{ table: string; rls: boolean; policies: string }>(
      `SELECT c.relname AS table, c.relrowsecurity AS rls,
              (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies
       FROM information_schema.columns col
       JOIN pg_class c ON c.relname = col.table_name
       JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
       WHERE col.table_schema = 'public' AND col.column_name = 'user_id' AND c.relkind = 'r'
       ORDER BY c.relname`,
    );
    expect(result.rows.map((r) => r.table).sort()).toEqual([...USER_TABLES].sort());
    for (const row of result.rows) {
      expect({ table: row.table, rls: row.rls, hasPolicy: Number(row.policies) > 0 }).toEqual({
        table: row.table,
        rls: true,
        hasPolicy: true,
      });
    }
  });

  it("lets A see A's own rows (so the checks below mean something)", async () => {
    expect(await countA(A)).toEqual(all(1));
  });

  it("hides every one of A's rows from B, in every table, with no user filter in our code", async () => {
    expect(await countA(B)).toEqual(all(0));
  });

  it("hides everything when no user is set", async () => {
    expect(await countA(null)).toEqual(all(0));
  });

  it("stops B from changing or deleting A's rows", async () => {
    // Either the role has no right to do it at all (permission denied), or
    // row-level security makes A's rows invisible, so nothing is touched.
    const attempt = async (sql: string) => {
      try {
        return (await withUser(pool, B, (c) => c.query(sql, [A]))).rowCount;
      } catch (err) {
        expect((err as { code?: string }).code).toBe("42501");
        return 0;
      }
    };
    for (const table of USER_TABLES) {
      const updated = await attempt(`UPDATE ${table} SET user_id = user_id WHERE user_id = $1`);
      const deleted = await attempt(`DELETE FROM ${table} WHERE user_id = $1`);
      expect({ table, updated, deleted }).toEqual({ table, updated: 0, deleted: 0 });
    }
    expect(await countA(A)).toEqual(all(1));
  });

  it("stops B from writing rows in A's name", async () => {
    const attempts: [string, unknown[]][] = [
      ["INSERT INTO chats (user_id) VALUES ($1)", [A]],
      ["INSERT INTO documents (user_id, filename, file_type, size_bytes) VALUES ($1, 'x.txt', 'txt', 1)", [A]],
      ["INSERT INTO questions (chat_id, user_id, text) VALUES ($2, $1, 'q')", [A, ids.chat]],
    ];
    for (const [sql, params] of attempts) {
      await expect(withUser(pool, B, (c) => c.query(sql, params))).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("stops B from attaching B's own rows to A's document or chat", async () => {
    const attempts: [string, unknown[]][] = [
      [
        `INSERT INTO chunks (document_id, user_id, chunk_index, content, token_count, embedding)
         VALUES ($1, $2, 99, 'x', 1, array_fill(0.1, ARRAY[1536])::vector)`,
        [ids.doc, B],
      ],
      ["INSERT INTO questions (chat_id, user_id, text) VALUES ($1, $2, 'q')", [ids.chat, B]],
    ];
    for (const [sql, params] of attempts) {
      // The foreign keys include user_id, so B's row can't point at A's.
      await expect(withUser(pool, B, (c) => c.query(sql, params))).rejects.toMatchObject({ code: "23503" });
    }
    // A document has one file and one job, so these are refused by that rule
    // (23505) or the foreign key (23503). Either way nothing is written.
    const oneOnly: string[] = [
      "INSERT INTO document_files (document_id, user_id, content) VALUES ($1, $2, 'x')",
      "INSERT INTO jobs (document_id, user_id) VALUES ($1, $2)",
    ];
    for (const sql of oneOnly) {
      const err = await withUser(pool, B, (c) => c.query(sql, [ids.doc, B])).catch((e: { code?: string }) => e);
      expect(["23503", "23505"]).toContain((err as { code?: string }).code);
    }
    expect(await countA(A)).toEqual(all(1));
  });
});

describe("the app's database role can't switch the protection off", () => {
  it("can't turn row-level security off for a table", async () => {
    await expect(pool.query("ALTER TABLE documents DISABLE ROW LEVEL SECURITY")).rejects.toMatchObject({ code: "42501" });
  });

  it("can't turn row-level security off for its session", async () => {
    // For a role without BYPASSRLS, this makes protected queries fail instead of skipping the policy.
    await expect(
      withUser(pool, B, async (c) => {
        await c.query("SET LOCAL row_security = off");
        return c.query("SELECT count(*) FROM documents");
      }),
    ).rejects.toThrow();
  });

  it("can't pick another user by setting app.user_id outside our code, without seeing it", async () => {
    // Setting the variable is possible for any connection, which is why the API
    // only ever takes the user id from the session. This test documents that
    // the protection depends on withUser() being given the right id.
    const seen = await withUser(pool, B, (c) => c.query("SELECT count(*) AS n FROM documents WHERE user_id = $1", [A]));
    expect(Number(seen.rows[0]!.n)).toBe(0);
  });

  it("has only the two reviewed functions that run with the owner's rights", async () => {
    const result = await pool.query<{ proname: string }>(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.prosecdef ORDER BY p.proname`,
    );
    // claim_next_job: hands the worker job ids only.
    // delete_question_of_removed_claim: deletes only the question of a deleted claim.
    expect(result.rows.map((r) => r.proname)).toEqual(["claim_next_job", "delete_question_of_removed_claim"]);
  });
});
