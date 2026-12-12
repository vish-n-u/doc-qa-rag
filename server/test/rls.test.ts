// Proves that row-level security keeps users apart, even when application code
// forgets to filter by user. Runs against the real Postgres in docker compose:
//   docker compose run --rm test
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, withUser } from "../src/db.js";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set to run these tests`);
  return value;
}

// A pool of exactly one connection, so every query reuses the same connection.
// That lets us check that one user's setting never leaks to the next query.
const dataPool = createPool(env("DATABASE_URL"), 1);
// Better Auth's role, used here only to create and remove test users.
const authPool = createPool(env("AUTH_DATABASE_URL"), 1);

const userA = `test-a-${randomUUID()}`;
const userB = `test-b-${randomUUID()}`;
let docOfA = "";

async function createUser(id: string) {
  await authPool.query(
    `INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'Test', $2, false)`,
    [id, `${id}@example.test`],
  );
}

beforeAll(async () => {
  await createUser(userA);
  await createUser(userB);
  docOfA = await withUser(dataPool, userA, async (client) => {
    const result = await client.query<{ id: string }>(
      "INSERT INTO documents (user_id, filename, file_type, size_bytes) VALUES ($1, 'a.txt', 'txt', 1) RETURNING id",
      [userA],
    );
    return result.rows[0]!.id;
  });
});

afterAll(async () => {
  // Deleting the users also deletes their documents (ON DELETE CASCADE).
  await authPool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [[userA, userB]]);
  await Promise.all([dataPool.end(), authPool.end()]);
});

describe("the app's database role", () => {
  it("is not a superuser and cannot bypass row-level security", async () => {
    const result = await dataPool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user",
    );
    expect(result.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it("does not own the documents table (owners skip row-level security)", async () => {
    const result = await dataPool.query<{ owner: string; me: string }>(
      "SELECT tableowner AS owner, current_user AS me FROM pg_tables WHERE tablename = 'documents'",
    );
    expect(result.rows[0]!.owner).not.toBe(result.rows[0]!.me);
  });

  it("cannot read the sign-in tables at all", async () => {
    await expect(dataPool.query(`SELECT id FROM "user" LIMIT 1`)).rejects.toMatchObject({
      code: "42501", // permission denied
    });
    await expect(dataPool.query(`SELECT id FROM "account" LIMIT 1`)).rejects.toMatchObject({
      code: "42501",
    });
  });
});

describe("row-level security on documents", () => {
  it("lets a user see their own document", async () => {
    const rows = await withUser(dataPool, userA, async (client) => {
      const result = await client.query("SELECT id FROM documents WHERE id = $1", [docOfA]);
      return result.rows;
    });
    expect(rows).toHaveLength(1);
  });

  it("hides user A's document from user B, even with no user filter in the query", async () => {
    const rows = await withUser(dataPool, userB, async (client) => {
      // Deliberately "forgets" WHERE user_id = ...
      const result = await client.query("SELECT id FROM documents");
      return result.rows;
    });
    expect(rows).toEqual([]);
  });

  it("stops user B from updating or deleting user A's document", async () => {
    const changed = await withUser(dataPool, userB, async (client) => {
      const updated = await client.query("UPDATE documents SET created_at = now() WHERE id = $1", [docOfA]);
      const deleted = await client.query("DELETE FROM documents WHERE id = $1", [docOfA]);
      return (updated.rowCount ?? 0) + (deleted.rowCount ?? 0);
    });
    expect(changed).toBe(0);

    const stillThere = await withUser(dataPool, userA, async (client) => {
      const result = await client.query("SELECT id FROM documents WHERE id = $1", [docOfA]);
      return result.rows.length;
    });
    expect(stillThere).toBe(1);
  });

  it("stops user B from creating a document that belongs to user A", async () => {
    await expect(
      withUser(dataPool, userB, (client) =>
        client.query("INSERT INTO documents (user_id, filename, file_type, size_bytes) VALUES ($1, 'x.txt', 'txt', 1)", [
          userA,
        ]),
      ),
    ).rejects.toMatchObject({ code: "42501" }); // row-level security violation
  });

  it("shows nothing when no user is set", async () => {
    const result = await dataPool.query("SELECT id FROM documents");
    expect(result.rows).toEqual([]);
  });

  it("does not leak the user to the next query on the same pooled connection", async () => {
    await withUser(dataPool, userA, async () => undefined);
    const result = await dataPool.query<{ setting: string | null }>(
      "SELECT current_setting('app.user_id', true) AS setting",
    );
    expect(result.rows[0]!.setting ?? "").toBe("");
    const docs = await dataPool.query("SELECT id FROM documents");
    expect(docs.rows).toEqual([]);
  });

  it("does not leak the user after a failed transaction either", async () => {
    await expect(
      withUser(dataPool, userA, async (client) => {
        await client.query("SELECT 1");
        throw new Error("simulated failure");
      }),
    ).rejects.toThrow("simulated failure");
    const docs = await dataPool.query("SELECT id FROM documents");
    expect(docs.rows).toEqual([]);
  });

  it("refuses to run without a user id", async () => {
    await expect(withUser(dataPool, "  ", async () => undefined)).rejects.toThrow();
  });
});
