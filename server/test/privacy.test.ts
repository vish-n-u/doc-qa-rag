// Step 7: attacking privacy. User B tries to reach everything user A owns,
// through the real API (real Better Auth sign-up and session cookies, fake AI
// models). Every attempt must look exactly like "not found".
//
// The fake embedder gives every text the same vector, so A's chunks are a
// perfect "meaning" match for any question B asks. Only the user filter and
// row-level security stand between them.
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIMENSIONS, type Embedder } from "../src/ai/embed.js";
import type { Drafter } from "../src/answer/answer.js";
import { createApp } from "../src/api/app.js";
import { createAuth } from "../src/auth.js";
import { createPool } from "../src/db.js";
import { extractDocument } from "../src/ingest/extract.js";
import { processNextJob, type Deps } from "../src/worker/process-job.js";

const BASE_URL = "http://localhost:3999";
const dataPool = createPool(process.env.DATABASE_URL!, 4);
const authPool = createPool(process.env.AUTH_DATABASE_URL!, 2);
const auth = createAuth({ pool: authPool, baseURL: BASE_URL, secret: "privacy-test-secret-".padEnd(40, "x") });

const sameVector = () => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0));
const embed: Embedder = async (texts) => texts.map(sameVector);
// Everything the drafting model was shown, per call.
const drafted: string[][] = [];
const draft: Drafter = async (_q, sources) => {
  drafted.push(sources.map((s) => s.text));
  const best = sources[0];
  if (!best) return { status: "not_found", claims: [] };
  const line = best.text.trim().split("\n").at(-1)!;
  return { status: "answered", claims: [{ claim: line, quote: line, source: best.label }] };
};
const workerDeps: Deps = {
  pool: dataPool,
  extract: extractDocument,
  embed,
  transcribe: async () => [],
  spendCapReached: async () => false,
};
async function processAll() {
  while (await processNextJob(workerDeps)) {
    /* until the queue is empty */
  }
}

let server: Server;
let base = "";
const emails: string[] = [];

type Session = { cookie: string; id: string };

async function signUp(): Promise<Session> {
  const email = `privacy-${randomUUID()}@example.test`;
  emails.push(email);
  const res = await fetch(`${base}/api/auth/sign-up/email`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: BASE_URL,
      // A different address per sign-up, so the sign-up rate limit doesn't kick in.
      "X-Forwarded-For": `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
    },
    body: JSON.stringify({ name: "Test", email, password: "correct-horse-battery" }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const me = (await (await fetch(`${base}/api/me`, { headers: { Cookie: cookie } })).json()) as { id: string };
  return { cookie, id: me.id };
}

function call(who: Session | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return fetch(base + path, {
    method,
    headers: {
      ...(who ? { Cookie: who.cookie } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function upload(who: Session, name: string, text: string, fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append("file", new Blob([text]), name);
  return fetch(`${base}/api/documents`, { method: "POST", headers: { Cookie: who.cookie }, body: form });
}

// A's secret, used to spot it anywhere it shouldn't be.
const SECRET = "Project Nightjar budget is 7,340,000 dollars";
let A: Session;
let B: Session;
let aDoc = "";
let aChat = "";

beforeAll(async () => {
  const app = createApp({
    dataPool,
    auth,
    embed,
    rewrite: async (_earlier, latest) => latest,
    draft,
    checkSupport: async (items) => items.map(() => true),
    checkConflicts: async (pairs) => pairs.map(() => true),
    dailyUploadLimit: 1000,
    dailyQuestionLimit: 1000,
    dailySpendCapMicrodollars: Number.MAX_SAFE_INTEGER,
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  A = await signUp();
  B = await signUp();

  const res = await upload(A, "nightjar.txt", `Nightjar\n\n${SECRET}.`);
  aDoc = ((await res.json()) as { id: string }).id;
  await processAll();
  aChat = ((await (await call(A, "POST", "/api/chats")).json()) as { id: string }).id;
  const answered = await call(A, "POST", `/api/chats/${aChat}/questions`, { question: "What is the Nightjar budget?" });
  expect(answered.status).toBe(200);
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await authPool.query(`DELETE FROM "user" WHERE email = ANY($1)`, [emails]);
  await Promise.all([dataPool.end(), authPool.end()]);
});

describe("user B against user A's data, through the API", () => {
  it("gets 404, never 403, for every route that takes one of A's ids", async () => {
    const attempts: [string, string, unknown?][] = [
      ["GET", `/api/documents/${aDoc}`],
      ["DELETE", `/api/documents/${aDoc}`],
      ["POST", `/api/documents/${aDoc}/retry`],
      ["POST", `/api/documents/${aDoc}/restore`],
      ["GET", `/api/chats/${aChat}`],
      ["POST", `/api/chats/${aChat}/questions`, { question: "What is the Nightjar budget?" }],
    ];
    for (const [method, path, body] of attempts) {
      const res = await call(B, method, path, body);
      expect({ method, path, status: res.status }).toEqual({ method, path, status: 404 });
      expect(await res.text()).not.toContain("Nightjar");
    }
    // Replacing A's document with B's file.
    const replace = await upload(B, "nightjar.txt", "Overwritten by B.", { replaces: aDoc });
    expect(replace.status).toBe(404);

    // A's things are all still there, untouched.
    expect((await call(A, "GET", `/api/documents/${aDoc}`)).status).toBe(200);
    const aChatNow = (await (await call(A, "GET", `/api/chats/${aChat}`)).json()) as { questions: unknown[] };
    expect(aChatNow.questions).toHaveLength(1);
  });

  it("sees none of A's documents or chats in lists", async () => {
    const docs = await (await call(B, "GET", "/api/documents")).text();
    const chats = await (await call(B, "GET", "/api/chats")).text();
    expect(docs).not.toContain(aDoc);
    expect(chats).not.toContain(aChat);
    expect(docs + chats).not.toContain("Nightjar");
    expect(((await (await call(B, "GET", "/api/me")).json()) as { id: string; documentCount: number })).toMatchObject({
      id: B.id,
      documentCount: 0,
    });
  });

  it("never retrieves A's chunks, even when they are the best match for B's question", async () => {
    // B has a document too, so search has something legitimate to return.
    await upload(B, "b-notes.txt", "Notes\n\nThe team lunch is on Thursday.");
    await processAll();
    const chat = ((await (await call(B, "POST", "/api/chats")).json()) as { id: string }).id;
    drafted.length = 0;
    const res = await call(B, "POST", `/api/chats/${chat}/questions`, { question: SECRET });
    expect(res.status).toBe(200);
    expect(drafted.flat().join(" ")).not.toContain("Nightjar");
    // The response repeats B's own question, so check what it cites instead.
    const body = (await res.json()) as { claims: { documentId: string; quote: string }[] };
    expect(body.claims.map((c) => c.documentId)).not.toContain(aDoc);
    expect(body.claims.map((c) => c.quote).join(" ")).not.toContain("Nightjar");
  });

  it("ignores user ids sent by the browser, in the query, the body or a header", async () => {
    const sneaky = { "X-User-Id": A.id, "X-Forwarded-User": A.id };
    const list = await call(B, "GET", `/api/documents?userId=${A.id}&user_id=${A.id}`, undefined, sneaky);
    expect(await list.text()).not.toContain(aDoc);
    const me = (await (await call(B, "GET", `/api/me?userId=${A.id}`, undefined, sneaky)).json()) as { id: string };
    expect(me.id).toBe(B.id);

    const chat = ((await (await call(B, "POST", "/api/chats", { userId: A.id, user_id: A.id })).json()) as { id: string }).id;
    drafted.length = 0;
    const res = await call(B, "POST", `/api/chats/${chat}/questions`, { question: SECRET, userId: A.id, user_id: A.id }, sneaky);
    expect(res.status).toBe(200);
    expect(drafted.flat().join(" ")).not.toContain("Nightjar");
  });

  it("doesn't reveal A's file names through the 'looks like an existing file' check", async () => {
    // Same name and same content as A's file.
    const res = await upload(B, "nightjar.txt", `Nightjar\n\n${SECRET}.`);
    expect(res.status).toBe(201);
    expect(await res.text()).not.toContain(aDoc);
    await processAll();
  });

  it("treats odd and hostile ids as not found", async () => {
    for (const id of ["not-a-uuid", "' OR 1=1 --", "..%2F..%2Fetc", aDoc.toUpperCase(), randomUUID()]) {
      const res = await call(B, "GET", `/api/documents/${encodeURIComponent(id)}`);
      expect(res.status).toBe(404);
    }
    // An upper-case copy of A's id is still A's document.
    expect((await call(B, "DELETE", `/api/documents/${aDoc.toUpperCase()}`)).status).toBe(404);
    expect((await call(A, "GET", `/api/documents/${aDoc}`)).status).toBe(200);
  });

  it("requires a session for every data route", async () => {
    const routes: [string, string][] = [
      ["GET", "/api/me"],
      ["GET", "/api/documents"],
      ["GET", `/api/documents/${aDoc}`],
      ["DELETE", `/api/documents/${aDoc}`],
      ["GET", "/api/chats"],
      ["POST", "/api/chats"],
      ["GET", `/api/chats/${aChat}`],
    ];
    for (const [method, path] of routes) {
      expect({ path, status: (await call(null, method, path)).status }).toEqual({ path, status: 401 });
    }
    // A made-up cookie is no better than none.
    const forged = { cookie: "better-auth.session_token=forged.value", id: "" };
    expect((await call(forged, "GET", "/api/documents")).status).toBe(401);
  });
});

describe("logs", () => {
  it("never contain document text, file names, questions or answers", async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    const spies = [
      vi.spyOn(console, "log").mockImplementation(capture),
      vi.spyOn(console, "warn").mockImplementation(capture),
      vi.spyOn(console, "error").mockImplementation(capture),
      vi.spyOn(console, "info").mockImplementation(capture),
    ];
    try {
      const C = await signUp();
      const fileName = "Kestrel-Merger-Plan.txt";
      const text = "Kestrel merger\n\nThe Kestrel merger closes on 9 October.";
      const question = "When does the Kestrel merger close?";
      await upload(C, fileName, text);
      await processAll();
      const chat = ((await (await call(C, "POST", "/api/chats")).json()) as { id: string }).id;
      expect((await call(C, "POST", `/api/chats/${chat}/questions`, { question })).status).toBe(200);
      // Error paths too: a file that fails processing, and a delete of a missing document.
      await upload(C, "Kestrel-Broken.md", "   \n \n   ");
      await processAll();
      await call(C, "DELETE", `/api/documents/${randomUUID()}`);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toMatch(/kestrel|merger|9 october/i);
  });
});
