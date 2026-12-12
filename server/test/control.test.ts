// Step 6: delete, replace, retry, restore, look-alike uploads, saved chats and
// account deletion. Runs the real API routes against the test database, with
// fake AI models. The user id comes from a test-only header in place of the
// session cookie.
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS, type Embedder } from "../src/ai/embed.js";
import type { Rewriter } from "../src/ai/rewrite.js";
import type { Drafter } from "../src/answer/answer.js";
import { chatsRouter } from "../src/api/chats.js";
import { documentsRouter } from "../src/api/documents.js";
import { createPool, withUser } from "../src/db.js";
import { extractDocument } from "../src/ingest/extract.js";
import { searchChunks } from "../src/search/search.js";
import { processNextJob, type Deps } from "../src/worker/process-job.js";

const pool = createPool(process.env.DATABASE_URL!, 4);
const authPool = createPool(process.env.AUTH_DATABASE_URL!, 1);
const userA = `control-a-${randomUUID()}`;
const userB = `control-b-${randomUUID()}`;

const sameVector = () => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0));
const fakeEmbed: Embedder = async (texts) => texts.map(sameVector);
let embedHook: (() => Promise<void>) | null = null;
const workerDeps: Deps = {
  pool,
  extract: extractDocument,
  embed: async (texts) => {
    await embedHook?.();
    return fakeEmbed(texts);
  },
  transcribe: async () => [],
  spendCapReached: async () => false,
};
async function processAll() {
  while (await processNextJob(workerDeps)) {
    /* until the queue is empty */
  }
}

// What the fake models saw, so tests can check what went in.
const rewriteCalls: string[][] = [];
const draftCalls: string[][] = [];
const rewrite: Rewriter = async (earlier, latest) => {
  rewriteCalls.push([...earlier, latest]);
  return latest;
};
// Answers with the best-matching chunk's last line, quoted exactly. A
// question starting "Compare:" answers from the two best chunks and flags
// them as conflicting.
const draft: Drafter = async (question, sources) => {
  draftCalls.push(sources.map((s) => s.text));
  const lastLine = (text: string) => text.trim().split("\n").at(-1)!;
  const best = sources[0];
  if (!best) return { status: "not_found", claims: [] };
  if (question.startsWith("Compare:") && sources[1]) {
    const claims = sources.slice(0, 2).map((s) => ({ claim: lastLine(s.text), quote: lastLine(s.text), source: s.label }));
    return { status: "answered", claims, conflicts: [{ first: 0, second: 1 }] };
  }
  const line = lastLine(best.text);
  return { status: "answered", claims: [{ claim: line, quote: line, source: best.label }] };
};

let server: Server;
let base = "";

beforeAll(async () => {
  for (const id of [userA, userB]) {
    await authPool.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'T', $2, false)`, [
      id,
      `${id}@example.test`,
    ]);
  }
  const app = express();
  app.use((req, res, next) => {
    res.locals.userId = req.header("x-test-user");
    next();
  });
  app.use(express.json());
  const currentUserId = (res: express.Response) => res.locals.userId as string;
  app.use("/api/documents", documentsRouter({ pool, dailyUploadLimit: 1000, currentUserId }));
  app.use(
    "/api/chats",
    chatsRouter({
      pool,
      embed: fakeEmbed,
      rewrite,
      draft,
      checkSupport: async (items) => items.map(() => true),
      checkConflicts: async (pairs) => pairs.map(() => true),
      dailyQuestionLimit: 1000,
      dailySpendCapMicrodollars: Number.MAX_SAFE_INTEGER,
      currentUserId,
    }),
  );
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await authPool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [[userA, userB]]);
  await Promise.all([pool.end(), authPool.end()]);
});

function call(user: string, method: string, path: string, body?: unknown) {
  return fetch(base + path, {
    method,
    headers: { "x-test-user": user, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function upload(user: string, name: string, text: string, fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append("file", new Blob([text]), name);
  return fetch(`${base}/api/documents`, { method: "POST", headers: { "x-test-user": user }, body: form });
}

async function uploadId(user: string, name: string, text: string, fields: Record<string, string> = {}) {
  const res = await upload(user, name, text, fields);
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

// Everything stored for these document ids, across every table that holds document data.
async function leftovers(user: string, ids: string[]) {
  return withUser(pool, user, async (c) => {
    const count = async (sql: string) => Number((await c.query<{ n: string }>(sql, [ids])).rows[0]!.n);
    return {
      documents: await count("SELECT count(*) AS n FROM documents WHERE id = ANY($1)"),
      files: await count("SELECT count(*) AS n FROM document_files WHERE document_id = ANY($1)"),
      chunks: await count("SELECT count(*) AS n FROM chunks WHERE document_id = ANY($1)"),
      jobs: await count("SELECT count(*) AS n FROM jobs WHERE document_id = ANY($1)"),
      claims: await count("SELECT count(*) AS n FROM answer_claims WHERE document_id = ANY($1)"),
    };
  });
}
const nothing = { documents: 0, files: 0, chunks: 0, jobs: 0, claims: 0 };

const searchTexts = async (user: string, words: string) =>
  (await searchChunks(pool, user, sameVector(), words)).map((h) => h.content);

async function ask(user: string, chatId: string, question: string) {
  const res = await call(user, "POST", `/api/chats/${chatId}/questions`, { question });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    questionId: string;
    claims: { claim: string; documentId: string; conflictGroup: number | null }[];
  };
}
async function newChat(user: string) {
  return ((await (await call(user, "POST", "/api/chats")).json()) as { id: string }).id;
}

describe("delete", () => {
  it("removes the file, every version, chunks, jobs and every answer that cited it", async () => {
    const v1 = await uploadId(userA, "delete-me.txt", "Policy\n\nThe office opens at 9 am.");
    await processAll();
    const chat = await newChat(userA);
    const answer = await ask(userA, chat, "When does the office open?");
    expect(answer.claims[0]!.documentId).toBe(v1);

    const v2 = await uploadId(userA, "delete-me.txt", "Policy\n\nThe office opens at 8 am.", { replaces: v1 });
    await processAll();

    expect((await call(userA, "DELETE", `/api/documents/${v2}`)).status).toBe(204);
    expect(await leftovers(userA, [v1, v2])).toEqual(nothing);
    // The question and answer that cited it are gone too.
    const saved = (await (await call(userA, "GET", `/api/chats/${chat}`)).json()) as { questions: unknown[] };
    expect(saved.questions).toEqual([]);
  });

  it("leaves nothing behind when deleted while still processing", async () => {
    const id = await uploadId(userA, "in-flight.txt", "Notes\n\nDeleted while processing.");
    // The worker is busy embedding when the user deletes the document.
    embedHook = async () => {
      expect((await call(userA, "DELETE", `/api/documents/${id}`)).status).toBe(204);
    };
    try {
      await processAll();
    } finally {
      embedHook = null;
    }
    expect(await leftovers(userA, [id])).toEqual(nothing);
  });

  it("returns 404 for someone else's document, and deletes nothing", async () => {
    const id = await uploadId(userA, "mine.txt", "Mine\n\nPrivate text.");
    expect((await call(userB, "DELETE", `/api/documents/${id}`)).status).toBe(404);
    expect((await leftovers(userA, [id])).documents).toBe(1);
    await processAll();
  });
});

describe("replace", () => {
  it("takes the old version out of search immediately, even while the new one is processing", async () => {
    const v1 = await uploadId(userA, "leave.txt", "Leave\n\nParental leave is 16 weeks.");
    await processAll();
    expect(await searchTexts(userA, "parental leave weeks")).toContainEqual(expect.stringContaining("16 weeks"));

    const v2 = await uploadId(userA, "leave.txt", "Leave\n\nParental leave is 20 weeks.", { replaces: v1 });
    // Not processed yet: nothing from either version is searchable.
    expect(await searchTexts(userA, "parental leave weeks")).not.toContainEqual(expect.stringContaining("16 weeks"));

    await processAll();
    const after = await searchTexts(userA, "parental leave weeks");
    expect(after).toContainEqual(expect.stringContaining("20 weeks"));
    expect(after).not.toContainEqual(expect.stringContaining("16 weeks"));

    const list = (await (await call(userA, "GET", "/api/documents")).json()) as { documents: { id: string }[] };
    expect(list.documents.map((d) => d.id)).toContain(v2);
    expect(list.documents.map((d) => d.id)).not.toContain(v1);
  });

  it("never answers from the old version, and a follow-up doesn't carry the old answer", async () => {
    const v1 = await uploadId(userA, "rent.txt", "Rent\n\nRent is due on the 1st.");
    await processAll();
    const chat = await newChat(userA);
    const first = await ask(userA, chat, "When is rent due?");
    expect(first.claims[0]!.claim).toContain("1st");

    await uploadId(userA, "rent.txt", "Rent\n\nRent is due on the 5th.", { replaces: v1 });
    await processAll();

    rewriteCalls.length = 0;
    draftCalls.length = 0;
    const followUp = await ask(userA, chat, "And when exactly is it due?");
    // The rewrite only saw questions, never the earlier answer.
    expect(rewriteCalls[0]).toEqual(["When is rent due?", "And when exactly is it due?"]);
    // The model only saw the new version.
    expect(draftCalls[0]!.join(" ")).not.toContain("1st");
    expect(followUp.claims.map((c) => c.claim).join(" ")).toContain("5th");

    // The saved chat labels the first answer as coming from an older version.
    const saved = (await (await call(userA, "GET", `/api/chats/${chat}`)).json()) as {
      questions: { claims: { fromOlderVersion: boolean }[] }[];
    };
    expect(saved.questions.map((q) => q.claims[0]!.fromOlderVersion)).toEqual([true, false]);
  });

  it("refuses to replace a version that is still processing", async () => {
    const id = await uploadId(userA, "busy.txt", "Busy\n\nStill processing.");
    expect((await upload(userA, "busy.txt", "Busy\n\nNew.", { replaces: id })).status).toBe(409);
    await processAll();
  });

  it("returns 404 when replacing someone else's document", async () => {
    const id = await uploadId(userA, "a-only.txt", "A\n\nOnly for A.");
    await processAll();
    expect((await upload(userB, "a-only.txt", "B\n\nOverwrite.", { replaces: id })).status).toBe(404);
    expect(await searchTexts(userA, "only for A")).toContainEqual(expect.stringContaining("Only for A"));
  });
});

describe("retry and restore", () => {
  it("offers restore after a failed new version, and only restores when asked", async () => {
    const v1 = await uploadId(userA, "hours.txt", "Hours\n\nThe shop closes at 6 pm.");
    await processAll();
    // Whitespace only: the API accepts it as text, but the worker finds nothing to index.
    const v2 = await uploadId(userA, "hours.txt", "   \n\n   ", { replaces: v1 });
    await processAll();
    await expectFailedThenRestore(v1, v2);
  });

  async function expectFailedThenRestore(v1: string, v2: string) {
    const list = (await (await call(userA, "GET", "/api/documents")).json()) as {
      documents: { id: string; status: string; hasOlderVersion: boolean }[];
    };
    expect(list.documents.find((d) => d.id === v2)).toMatchObject({ status: "failed", hasOlderVersion: true });
    // Not restored on its own: the old version is still out of search.
    expect(await searchTexts(userA, "shop closes")).not.toContainEqual(expect.stringContaining("6 pm"));

    const restored = await call(userA, "POST", `/api/documents/${v2}/restore`);
    expect(await restored.json()).toEqual({ id: v1, status: "ready" });
    expect(await searchTexts(userA, "shop closes")).toContainEqual(expect.stringContaining("6 pm"));
    expect((await leftovers(userA, [v2])).documents).toBe(0);
  }

  it("retries a failed document", async () => {
    const id = await uploadId(userA, "empty.txt", " \n \n \n ");
    await processAll();
    expect((await call(userB, "POST", `/api/documents/${id}/retry`)).status).toBe(404);
    const retried = await call(userA, "POST", `/api/documents/${id}/retry`);
    expect(await retried.json()).toEqual({ id, status: "processing" });
    await processAll();
  });
});

describe("look-alike uploads", () => {
  it("asks instead of guessing when the name or the content matches", async () => {
    const first = await uploadId(userB, "Contract.txt", "Contract\n\nSigned in May.");
    await processAll();

    const sameName = await upload(userB, "contract.TXT", "Contract\n\nSigned in June.");
    expect(sameName.status).toBe(409);
    expect(await sameName.json()).toMatchObject({ lookalike: { id: first, filename: "Contract.txt" } });

    const sameContent = await upload(userB, "copy.txt", "Contract\n\nSigned in May.");
    expect(sameContent.status).toBe(409);

    // Nothing was stored while asking.
    const before = (await (await call(userB, "GET", "/api/documents")).json()) as { documents: unknown[] };
    expect(before.documents).toHaveLength(1);

    expect((await upload(userB, "copy.txt", "Contract\n\nSigned in May.", { keepBoth: "true" })).status).toBe(201);
    await processAll();
  });
});

describe("account deletion", () => {
  it("deletes everything the user owned, including answered questions", async () => {
    const user = `control-gone-${randomUUID()}`;
    await authPool.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'T', $2, false)`, [
      user,
      `${user}@example.test`,
    ]);
    const id = await uploadId(user, "notes.txt", "Notes\n\nThe meeting is on Friday.");
    await processAll();
    const chat = await newChat(user);
    await ask(user, chat, "When is the meeting?");

    // What Better Auth does: delete the user row, as the sign-in database role.
    await authPool.query(`DELETE FROM "user" WHERE id = $1`, [user]);

    expect(await leftovers(user, [id])).toEqual(nothing);
    const rest = await withUser(pool, user, async (c) => ({
      chats: (await c.query("SELECT 1 FROM chats WHERE user_id = $1", [user])).rowCount,
      questions: (await c.query("SELECT 1 FROM questions WHERE user_id = $1", [user])).rowCount,
    }));
    expect(rest).toEqual({ chats: 0, questions: 0 });
  });
});

describe("asking without documents", () => {
  it("refuses questions until a document is ready, without recording or charging anything", async () => {
    const user = `control-empty-${randomUUID()}`;
    await authPool.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'T', $2, false)`, [
      user,
      `${user}@example.test`,
    ]);
    try {
      const chat = await newChat(user);
      const questionsSaved = async () =>
        withUser(pool, user, async (c) => (await c.query("SELECT 1 FROM questions WHERE user_id = $1", [user])).rowCount);

      // No documents at all.
      rewriteCalls.length = 0;
      draftCalls.length = 0;
      const none = await call(user, "POST", `/api/chats/${chat}/questions`, { question: "Anything?" });
      expect(none.status).toBe(409);

      // A document that is still processing doesn't count either.
      await uploadId(user, "pending.txt", "Pending\n\nThe library opens at 7 am.");
      const pending = await call(user, "POST", `/api/chats/${chat}/questions`, { question: "When does it open?" });
      expect(pending.status).toBe(409);

      // Nothing was recorded (so the daily limit is untouched) and no model was called.
      expect(await questionsSaved()).toBe(0);
      expect(rewriteCalls).toEqual([]);
      expect(draftCalls).toEqual([]);

      // Once it's ready, questions work.
      await processAll();
      const answer = await ask(user, chat, "When does it open?");
      expect(answer.claims[0]!.claim).toContain("7 am");
    } finally {
      await authPool.query(`DELETE FROM "user" WHERE id = $1`, [user]);
    }
  });
});

describe("conflicting documents", () => {
  it("saves which claims disagree, and returns it when the chat is opened again", async () => {
    const user = `control-conflict-${randomUUID()}`;
    await authPool.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'T', $2, false)`, [
      user,
      `${user}@example.test`,
    ]);
    try {
      await uploadId(user, "contract.txt", "Notice\n\nThe notice period is 2 months.");
      await uploadId(user, "addendum.txt", "Addendum\n\nThe notice period is 3 months.");
      await processAll();
      const chat = await newChat(user);
      const answer = await ask(user, chat, "Compare: what is the notice period?");
      expect(answer.claims.map((c) => c.conflictGroup)).toEqual([1, 1]);

      const saved = (await (await call(user, "GET", `/api/chats/${chat}`)).json()) as {
        questions: { claims: { conflictGroup: number | null }[] }[];
      };
      const claims = saved.questions[0]!.claims;
      expect(claims.map((c) => c.conflictGroup)).toEqual([1, 1]);
    } finally {
      await authPool.query(`DELETE FROM "user" WHERE id = $1`, [user]);
    }
  });
});
