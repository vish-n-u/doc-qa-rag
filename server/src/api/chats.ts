// Chats and questions.
//
// A question goes: rewrite follow-up -> search -> draft -> checks -> answer.
// Nothing reaches the browser until every check has run (CLAUDE.md rule 3).
// If any step fails, the browser gets an error, never an unchecked answer and
// never a false "not found".
import { Router, type Response } from "express";
import type pg from "pg";
import { z } from "zod";
import type { Embedder } from "../ai/embed.js";
import type { Rewriter } from "../ai/rewrite.js";
import { spentTodayMicrodollars } from "../ai/spend.js";
import {
  answerQuestion,
  asksForCompleteList,
  type ConflictChecker,
  type Drafter,
  type SupportChecker,
} from "../answer/answer.js";
import { withUser } from "../db.js";
import { RESULTS_KEPT, searchChunks } from "../search/search.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const questionBody = z.object({ question: z.string().trim().min(1).max(1000) });

export function chatsRouter(options: {
  pool: pg.Pool;
  embed: Embedder;
  rewrite: Rewriter;
  draft: Drafter;
  checkSupport: SupportChecker;
  checkConflicts: ConflictChecker;
  dailyQuestionLimit: number;
  dailySpendCapMicrodollars: number;
  currentUserId: (res: Response) => string;
}) {
  const { pool, currentUserId } = options;
  const router = Router();

  router.post("/", async (_req, res, next) => {
    try {
      const userId = currentUserId(res);
      const id = await withUser(pool, userId, async (client) => {
        const result = await client.query<{ id: string }>("INSERT INTO chats (user_id) VALUES ($1) RETURNING id", [
          userId,
        ]);
        return result.rows[0]!.id;
      });
      res.status(201).json({ id });
    } catch (err) {
      next(err);
    }
  });

  // The user's chats, newest first, named by their first question.
  router.get("/", async (_req, res, next) => {
    try {
      const userId = currentUserId(res);
      const chats = await withUser(pool, userId, async (client) => {
        const result = await client.query(
          `SELECT c.id, c.created_at AS "createdAt",
                  (SELECT q.text FROM questions q WHERE q.chat_id = c.id ORDER BY q.created_at LIMIT 1) AS "firstQuestion"
           FROM chats c
           WHERE c.user_id = $1 AND EXISTS (SELECT 1 FROM questions q WHERE q.chat_id = c.id)
           ORDER BY c.created_at DESC
           LIMIT 50`,
          [userId],
        );
        return result.rows;
      });
      res.json({ chats });
    } catch (err) {
      next(err);
    }
  });

  // One chat with its saved, already-checked answers. Claims citing a version
  // that has since been replaced are marked, so the page can say so (rule 5).
  router.get("/:chatId", async (req, res, next) => {
    try {
      const userId = currentUserId(res);
      const chatId = req.params.chatId;
      const found = await withUser(pool, userId, async (client) => {
        if (typeof chatId !== "string" || !UUID.test(chatId)) return null;
        const chat = await client.query("SELECT id FROM chats WHERE id = $1 AND user_id = $2", [chatId, userId]);
        if (chat.rows.length === 0) return null;
        const questions = await client.query<{
          id: string;
          text: string;
          standaloneText: string | null;
          status: string | null;
          removed: number;
          mayBeIncomplete: boolean;
        }>(
          `SELECT id, text, standalone_text AS "standaloneText", answer_status AS status,
                  removed_claims AS removed, may_be_incomplete AS "mayBeIncomplete"
           FROM questions WHERE chat_id = $1 AND user_id = $2 ORDER BY created_at`,
          [chatId, userId],
        );
        const claims = await client.query<{ questionId: string } & Record<string, unknown>>(
          `SELECT a.question_id AS "questionId", a.claim, a.quote, a.chunk_id AS "chunkId", a.document_id AS "documentId",
                  d.filename, c.page_start AS "pageStart", c.page_end AS "pageEnd", c.heading, c.flags,
                  (d.status = 'replaced') AS "fromOlderVersion", a.conflict_group AS "conflictGroup"
           FROM answer_claims a
           JOIN chunks c ON c.id = a.chunk_id
           JOIN documents d ON d.id = a.document_id
           WHERE a.user_id = $1 AND a.question_id = ANY($2)
           ORDER BY a.question_id, a.position`,
          [userId, questions.rows.map((q) => q.id)],
        );
        return {
          id: chatId,
          questions: questions.rows.map((q) => ({
            ...q,
            claims: claims.rows.filter((c) => c.questionId === q.id).map(({ questionId: _q, ...rest }) => rest),
          })),
        };
      });
      if (!found) {
        res.status(404).json({ error: "Not found." });
        return;
      }
      res.json(found);
    } catch (err) {
      next(err);
    }
  });

  router.post("/:chatId/questions", async (req, res, next) => {
    try {
      const userId = currentUserId(res);
      const chatId = req.params.chatId;
      const parsed = questionBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Please type a question of up to 1000 characters." });
        return;
      }
      const question = parsed.data.question;

      if ((await spentTodayMicrodollars(pool)) >= options.dailySpendCapMicrodollars) {
        console.warn("daily spending cap reached");
        res.status(503).json({ error: "The app has reached its daily usage limit. Please try again tomorrow." });
        return;
      }

      // Records the question before any model call, so failed attempts still
      // count towards the daily limit (we pay for them too).
      const recorded = await withUser(pool, userId, async (client) => {
        const chat = typeof chatId === "string" && UUID.test(chatId)
          ? await client.query("SELECT id FROM chats WHERE id = $1 AND user_id = $2", [chatId, userId])
          : { rows: [] };
        if (chat.rows.length === 0) return { status: "no_chat" as const };

        // Nothing to search yet: refuse before recording anything, so it costs
        // nothing and doesn't count towards the daily limit.
        const chunkCount = await client.query<{ count: string }>(
          `SELECT count(*) AS count FROM chunks c JOIN documents d ON d.id = c.document_id
           WHERE c.user_id = $1 AND d.status = 'ready'`,
          [userId],
        );
        if (Number(chunkCount.rows[0]?.count ?? 0) === 0) return { status: "no_documents" as const };

        const today = await client.query<{ count: string }>(
          "SELECT count(*) AS count FROM questions WHERE user_id = $1 AND created_at > now() - interval '1 day'",
          [userId],
        );
        if (Number(today.rows[0]?.count ?? 0) >= options.dailyQuestionLimit) return { status: "limit" as const };

        // Earlier *questions* only. Earlier answers may be out of date.
        const earlier = await client.query<{ text: string }>(
          "SELECT text FROM questions WHERE chat_id = $1 AND user_id = $2 ORDER BY created_at",
          [chatId, userId],
        );
        const inserted = await client.query<{ id: string }>(
          "INSERT INTO questions (chat_id, user_id, text) VALUES ($1, $2, $3) RETURNING id",
          [chatId, userId, question],
        );
        return {
          status: "ok" as const,
          questionId: inserted.rows[0]!.id,
          earlierQuestions: earlier.rows.map((r) => r.text),
          chunkCount: Number(chunkCount.rows[0]?.count ?? 0),
        };
      });
      if (recorded.status === "no_chat") {
        res.status(404).json({ error: "Not found." });
        return;
      }
      if (recorded.status === "no_documents") {
        res.status(409).json({ error: "Upload a document and wait until it's ready before asking a question." });
        return;
      }
      if (recorded.status === "limit") {
        res.status(429).json({ error: `You can ask ${options.dailyQuestionLimit} questions per day. Please try again tomorrow.` });
        return;
      }
      const { questionId } = recorded;

      let standalone: string;
      let result;
      try {
        standalone = await options.rewrite(recorded.earlierQuestions, question);
        const [embedding] = await options.embed([standalone]);
        // Word search also gets the original wording, so an exact term the
        // user typed (e.g. "4471") is searched even if the rewrite changed it.
        const wordQuery = standalone === question ? question : `${question} ${standalone}`;
        const hits = await searchChunks(pool, userId, embedding!, wordQuery);
        result = await answerQuestion({
          question: standalone,
          hits,
          draft: options.draft,
          checkSupport: options.checkSupport,
          checkConflicts: options.checkConflicts,
        });
      } catch (err) {
        // A step could not run. Say so; never show an unchecked answer or
        // pretend nothing was found.
        console.error("answering failed", { questionId, name: (err as Error).name });
        await withUser(pool, userId, (client) =>
          client.query("UPDATE questions SET answer_status = 'error' WHERE id = $1 AND user_id = $2", [
            questionId,
            userId,
          ]),
        );
        res.status(503).json({ error: "We couldn't check an answer right now. Please try again in a moment." });
        return;
      }

      const mayBeIncomplete = asksForCompleteList(standalone) && recorded.chunkCount > RESULTS_KEPT;
      try {
        await withUser(pool, userId, async (client) => {
          await client.query(
            `UPDATE questions SET standalone_text = $3, answer_status = $4, removed_claims = $5, may_be_incomplete = $6
             WHERE id = $1 AND user_id = $2`,
            [questionId, userId, standalone, result.status, result.removed, mayBeIncomplete],
          );
          for (const [position, c] of result.claims.entries()) {
            await client.query(
              `INSERT INTO answer_claims (question_id, user_id, position, claim, quote, chunk_id, document_id, conflict_group)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [questionId, userId, position, c.claim, c.quote, c.source.chunkId, c.source.documentId, c.conflictGroup],
            );
          }
        });
      } catch (err) {
        // 23503: a cited document was deleted or replaced while we were answering.
        if ((err as { code?: string }).code === "23503") {
          res.status(409).json({ error: "A document changed while we were answering. Please ask again." });
          return;
        }
        throw err;
      }

      console.log("question answered", {
        questionId,
        status: result.status,
        shown: result.claims.length,
        removed: result.removed,
        failures: result.failures,
        conflicts: result.conflicts,
      });
      res.json({
        questionId,
        question,
        standaloneQuestion: standalone,
        status: result.status,
        removed: result.removed,
        mayBeIncomplete,
        claims: result.claims.map((c) => ({
          claim: c.claim,
          quote: c.quote,
          chunkId: c.source.chunkId,
          documentId: c.source.documentId,
          filename: c.source.filename,
          pageStart: c.source.pageStart,
          pageEnd: c.source.pageEnd,
          heading: c.source.heading,
          flags: c.source.flags,
          fromOlderVersion: false,
          conflictGroup: c.conflictGroup,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
