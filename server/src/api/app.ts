// Builds the Express API. Kept apart from index.ts (which reads settings and
// starts listening) so tests can run the whole API with fake AI models.
import express, { type NextFunction, type Request, type Response } from "express";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import type pg from "pg";
import type { Embedder } from "../ai/embed.js";
import type { Rewriter } from "../ai/rewrite.js";
import type { ConflictChecker, Drafter, SupportChecker } from "../answer/answer.js";
import type { Auth } from "../auth.js";
import { withUser } from "../db.js";
import { chatsRouter } from "./chats.js";
import { documentsRouter } from "./documents.js";

export type AppDeps = {
  dataPool: pg.Pool;
  auth: Auth;
  embed: Embedder;
  rewrite: Rewriter;
  draft: Drafter;
  checkSupport: SupportChecker;
  checkConflicts: ConflictChecker;
  dailyUploadLimit: number;
  dailyQuestionLimit: number;
  dailySpendCapMicrodollars: number;
};

export function createApp(deps: AppDeps) {
  const app = express();
  app.disable("x-powered-by");
  // Caddy is the only thing in front of us.
  app.set("trust proxy", 1);

  // Better Auth handles everything under /api/auth (sign-up, sign-in, sign-out,
  // session). It must come before express.json(), which would consume the body.
  app.all("/api/auth/*splat", toNodeHandler(deps.auth));

  app.use(express.json({ limit: "100kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  // Looks up the signed-in user from the session cookie. The user id always
  // comes from the server-side session, never from anything the browser sends.
  async function requireUser(req: Request, res: Response, next: NextFunction) {
    try {
      const session = await deps.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
      if (!session) {
        res.status(401).json({ error: "Please log in." });
        return;
      }
      res.locals.userId = session.user.id;
      res.locals.email = session.user.email;
      next();
    } catch (err) {
      next(err);
    }
  }

  function currentUserId(res: Response): string {
    const userId: unknown = res.locals.userId;
    if (typeof userId !== "string" || userId === "") {
      throw new Error("currentUserId called on a route without requireUser");
    }
    return userId;
  }

  app.get("/api/me", requireUser, async (_req, res, next) => {
    try {
      const userId = currentUserId(res);
      // Goes through row-level security, so this can only ever count this user's rows.
      const documentCount = await withUser(deps.dataPool, userId, async (client) => {
        const result = await client.query<{ count: string }>(
          "SELECT count(*) AS count FROM documents WHERE user_id = $1",
          [userId],
        );
        return Number(result.rows[0]?.count ?? 0);
      });
      res.json({ id: userId, email: res.locals.email as string, documentCount });
    } catch (err) {
      next(err);
    }
  });

  app.use(
    "/api/documents",
    requireUser,
    documentsRouter({ pool: deps.dataPool, dailyUploadLimit: deps.dailyUploadLimit, currentUserId }),
  );

  app.use(
    "/api/chats",
    requireUser,
    chatsRouter({
      pool: deps.dataPool,
      embed: deps.embed,
      rewrite: deps.rewrite,
      draft: deps.draft,
      checkSupport: deps.checkSupport,
      checkConflicts: deps.checkConflicts,
      dailyQuestionLimit: deps.dailyQuestionLimit,
      dailySpendCapMicrodollars: deps.dailySpendCapMicrodollars,
      currentUserId,
    }),
  );

  // Unknown API routes.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  // Errors: log only the type and code, never messages (which can contain user
  // data, e.g. Postgres echoes values in some errors). The browser gets a plain message.
  app.use((err: Error & { code?: string }, _req: Request, res: Response, _next: NextFunction) => {
    console.error("request failed", { name: err.name, code: err.code ?? "none" });
    res.status(500).json({ error: "Something went wrong. Please try again." });
  });

  return app;
}
