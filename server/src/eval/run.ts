// Runs the evaluation questions in eval/questions.json against the running app,
// the same way a browser would, and writes eval/results.md and results.json.
//
//   docker compose run --rm --no-deps -v ./eval:/eval api node dist/eval/run.js
//
// For each question it records two things separately:
//   1. Search: was the chunk holding the answer among the 30 sent to the model?
//      (Search is re-run with the app's own "understood as" question.)
//   2. Answer: was what the user would see right?
// It uses a fresh account and deletes it at the end. It is not part of the app.
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createOpenAIEmbedder } from "../ai/embed.js";
import { createPool } from "../db.js";
import { searchChunks } from "../search/search.js";

type Question = {
  q: string;
  expect: "answer" | "not_found";
  file?: string;
  chunkContains?: string;
  answerIncludes?: string[];
};
type Conversation = { kind: string; questions: Question[] };
type Claim = { claim: string; quote: string; filename: string };
type AnswerBody = { status: string; standaloneQuestion: string; removed: number; claims: Claim[] };

// What the user saw, compared with what was expected.
type Outcome =
  | "right"
  | "missed: said not found" // safe failure
  | "incomplete or wrong answer" // unsafe: shown, but missing expected facts
  | "answered an unanswerable question" // unsafe
  | "error";

const evalDir = process.env.EVAL_DIR ?? "/eval";
const apiUrl = process.env.EVAL_API_URL ?? "http://api:4000";
const origin = required("BETTER_AUTH_URL");

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

let cookie = "";
async function api(method: string, path: string, body?: unknown): Promise<Response> {
  const isForm = body instanceof FormData;
  return fetch(apiUrl + path, {
    method,
    headers: {
      Cookie: cookie,
      Origin: origin,
      ...(body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}),
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
}

async function main() {
  const { conversations } = JSON.parse(readFileSync(join(evalDir, "questions.json"), "utf8")) as {
    conversations: Conversation[];
  };

  // 1. A fresh account.
  const password = randomUUID();
  const signUp = await api("POST", "/api/auth/sign-up/email", {
    name: "Eval",
    email: `eval-${randomUUID()}@example.test`,
    password,
  });
  if (!signUp.ok) throw new Error(`sign-up failed: ${signUp.status}`);
  cookie = signUp.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const { id: userId } = (await (await api("GET", "/api/me")).json()) as { id: string };

  try {
    // 2. Upload every document and wait until all are processed.
    const files = readdirSync(join(evalDir, "docs")).sort();
    for (const name of files) {
      const form = new FormData();
      form.append("keepBoth", "true");
      form.append("file", new Blob([readFileSync(join(evalDir, "docs", name))]), name);
      const res = await api("POST", "/api/documents", form);
      if (res.status !== 201) throw new Error(`upload of ${name} failed: ${res.status}`);
    }
    const started = Date.now();
    for (;;) {
      const { documents } = (await (await api("GET", "/api/documents")).json()) as {
        documents: { filename: string; status: string; chunkCount: number }[];
      };
      if (documents.every((d) => d.status !== "processing")) {
        for (const d of documents) console.log(`${d.filename}: ${d.status}, ${d.chunkCount} chunks`);
        if (documents.some((d) => d.status !== "ready")) throw new Error("a document failed to process");
        break;
      }
      if (Date.now() - started > 10 * 60_000) throw new Error("documents took too long to process");
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }

    // 3. Ask every question; each conversation gets its own chat.
    const pool = createPool(required("DATABASE_URL"), 1);
    const embed = createOpenAIEmbedder({
      apiKey: required("OPENAI_API_KEY"),
      model: required("OPENAI_EMBEDDING_MODEL"),
    });
    const results = [];
    for (const conversation of conversations) {
      const { id: chatId } = (await (await api("POST", "/api/chats")).json()) as { id: string };
      for (const question of conversation.questions) {
        const res = await api("POST", `/api/chats/${chatId}/questions`, { question: question.q });
        const answer = res.ok ? ((await res.json()) as AnswerBody) : null;

        // Search check, with the same inputs the app used.
        let chunkRank: number | null = null;
        if (answer && question.expect === "answer") {
          const standalone = answer.standaloneQuestion;
          const [vector] = await embed([standalone]);
          const words = standalone === question.q ? question.q : `${question.q} ${standalone}`;
          const hits = await searchChunks(pool, userId, vector!, words);
          const index = hits.findIndex(
            (h) => h.filename === question.file && squash(h.content).includes(squash(question.chunkContains!)),
          );
          chunkRank = index === -1 ? null : index + 1;
        }

        const outcome = judge(question, answer);
        results.push({
          kind: conversation.kind,
          question: question.q,
          understoodAs: answer?.standaloneQuestion ?? null,
          expect: question.expect,
          chunkFound: question.expect === "answer" ? chunkRank !== null : null,
          chunkRank,
          status: answer?.status ?? `http ${res.status}`,
          removedClaims: answer?.removed ?? null,
          outcome,
          shown: answer?.claims.map((c) => ({ file: c.filename, claim: c.claim, quote: c.quote })) ?? [],
        });
        console.log(`${outcome.padEnd(34)} ${question.q}`);
      }
    }
    await pool.end();

    writeFileSync(join(evalDir, "results.json"), JSON.stringify(results, null, 2) + "\n");
    writeFileSync(join(evalDir, "results.md"), report(results));
  } finally {
    // 4. Delete the account and everything in it.
    const deleted = await api("POST", "/api/auth/delete-user", { password });
    console.log(`eval account deleted: ${deleted.ok}`);
  }
}

function judge(question: Question, answer: AnswerBody | null): Outcome {
  if (!answer) return "error";
  if (question.expect === "not_found") {
    return answer.status === "not_found" ? "right" : "answered an unanswerable question";
  }
  if (answer.status === "not_found") return "missed: said not found";
  const shown = squash(answer.claims.map((c) => `${c.claim} ${c.quote}`).join(" "));
  const allThere = (question.answerIncludes ?? []).every((text) => shown.includes(squash(text)));
  return allThere ? "right" : "incomplete or wrong answer";
}

type Result = {
  kind: string;
  question: string;
  understoodAs: string | null;
  expect: string;
  chunkFound: boolean | null;
  chunkRank: number | null;
  status: string;
  removedClaims: number | null;
  outcome: Outcome;
  shown: { file: string; claim: string; quote: string }[];
};

function report(results: Result[]): string {
  const answerable = results.filter((r) => r.expect === "answer");
  const found = answerable.filter((r) => r.chunkFound).length;
  const right = results.filter((r) => r.outcome === "right").length;
  const count = (o: Outcome) => results.filter((r) => r.outcome === o).length;
  const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

  const lines = [
    "# Evaluation results",
    "",
    `Run on ${new Date().toISOString().slice(0, 10)} with \`node dist/eval/run.js\`. Generated file; see README for how to read it.`,
    "",
    `- Right answer: **${right} of ${results.length}**`,
    `- Right chunk found by search (answerable questions only): **${found} of ${answerable.length}**`,
    `- Said "not found" when an answer existed (safe failure): ${count("missed: said not found")}`,
    `- Showed an incomplete or wrong answer (unsafe): ${count("incomplete or wrong answer")}`,
    `- Answered a question that has no answer (unsafe): ${count("answered an unanswerable question")}`,
    `- Errors: ${count("error")}`,
    "",
    "| # | Kind | Question | Understood as | Chunk found (rank) | Outcome | What was shown |",
    "|---|---|---|---|---|---|---|",
  ];
  results.forEach((r, i) => {
    const chunk = r.chunkFound === null ? "n/a" : r.chunkFound ? `yes (${r.chunkRank})` : "**no**";
    const shown = r.shown.length === 0 ? `(${r.status})` : r.shown.map((s) => `${s.claim} [${s.file}]`).join("; ");
    const understood = r.understoodAs && r.understoodAs !== r.question ? r.understoodAs : "";
    const outcome = r.outcome === "right" ? "right" : `**${r.outcome}**`;
    lines.push(`| ${i + 1} | ${r.kind} | ${cell(r.question)} | ${cell(understood)} | ${chunk} | ${outcome} | ${cell(shown)} |`);
  });
  return lines.join("\n") + "\n";
}

main().catch((err: unknown) => {
  console.error("eval failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
