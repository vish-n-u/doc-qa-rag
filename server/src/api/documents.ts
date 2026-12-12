// Upload, list, replace, delete, retry and restore documents.
//
// The API never parses uploaded files itself. It checks the file type and size,
// stores the file, and queues a job. The worker does the risky parsing.
//
// Each row in `documents` is one version of a file; versions of one file share
// a family_id. Only the current version (status other than 'replaced') is listed
// and searched. Someone else's document always looks like a missing one: 404.
import { createHash } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import type pg from "pg";
import { withUser } from "../db.js";
import { cleanFilename, detectFileType } from "../ingest/filetype.js";

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 },
  // Read file names as UTF-8 so names like "Résumé.pdf" survive.
  defParamCharset: "utf8",
});

export function documentsRouter(options: {
  pool: pg.Pool;
  dailyUploadLimit: number;
  currentUserId: (res: Response) => string;
}) {
  const { pool, currentUserId } = options;
  const router = Router();

  // Checked before the file is read, so an over-limit user can't make us
  // receive 25 MB first.
  async function checkDailyLimit(_req: Request, res: Response, next: NextFunction) {
    try {
      const userId = currentUserId(res);
      const count = await withUser(pool, userId, async (client) => {
        const result = await client.query<{ count: string }>(
          "SELECT count(*) AS count FROM documents WHERE user_id = $1 AND created_at > now() - interval '1 day'",
          [userId],
        );
        return Number(result.rows[0]?.count ?? 0);
      });
      if (count >= options.dailyUploadLimit) {
        res.status(429).json({ error: `You can upload ${options.dailyUploadLimit} files per day. Please try again tomorrow.` });
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  }

  function receiveFile(req: Request, res: Response, next: NextFunction) {
    upload.single("file")(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        const message =
          err.code === "LIMIT_FILE_SIZE" ? "Files can be at most 25 MB." : "Please upload one file at a time.";
        res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: message });
        return;
      }
      next(err);
    });
  }

  router.post("/", checkDailyLimit, receiveFile, async (req, res, next) => {
    try {
      const userId = currentUserId(res);
      const file = req.file;
      if (!file || file.size === 0) {
        res.status(400).json({ error: "Please choose a file to upload." });
        return;
      }
      const fileType = await detectFileType(file.buffer, file.originalname);
      if (!fileType) {
        res.status(400).json({ error: "Please upload a PDF, DOCX, TXT or MD file." });
        return;
      }

      const filename = cleanFilename(file.originalname);
      const sha256 = createHash("sha256").update(file.buffer).digest("hex");
      // Form fields: `replaces` = the document this is a new version of;
      // `keepBoth` = "true" when the user said a look-alike file is not a new version.
      const body = (req.body ?? {}) as { replaces?: unknown; keepBoth?: unknown };
      const replaces = typeof body.replaces === "string" && body.replaces !== "" ? body.replaces : null;
      const keepBoth = body.keepBoth === "true";
      if (replaces !== null && !UUID.test(replaces)) {
        res.status(404).json({ error: "Not found." });
        return;
      }

      // Document, file and job are saved together, or not at all.
      const outcome = await withUser(pool, userId, async (client) => {
        let familyId: string | null = null;
        let version = 1;

        if (replaces !== null) {
          // Locks the current version so two replaces can't race.
          const current = await client.query<{ id: string; family_id: string; status: string }>(
            `SELECT id, family_id, status FROM documents
             WHERE id = $1 AND user_id = $2 AND status <> 'replaced' FOR UPDATE`,
            [replaces, userId],
          );
          const row = current.rows[0];
          if (!row) return { kind: "not_found" as const };
          if (row.status === "processing") return { kind: "busy" as const };
          if (row.status === "ready") {
            // From this moment the old version is out of search (rule 5).
            await client.query("UPDATE documents SET status = 'replaced', updated_at = now() WHERE id = $1 AND user_id = $2", [
              row.id,
              userId,
            ]);
          } else {
            // A failed version has nothing worth keeping.
            await client.query("DELETE FROM documents WHERE id = $1 AND user_id = $2", [row.id, userId]);
          }
          familyId = row.family_id;
          const max = await client.query<{ max: number }>(
            "SELECT max(version) AS max FROM documents WHERE family_id = $1 AND user_id = $2",
            [familyId, userId],
          );
          version = (max.rows[0]?.max ?? 0) + 1;
        } else if (!keepBoth) {
          // Never decide for the user: a look-alike upload asks first.
          const lookalike = await client.query<{ id: string; filename: string }>(
            `SELECT id, filename FROM documents
             WHERE user_id = $1 AND status <> 'replaced' AND (lower(filename) = lower($2) OR content_sha256 = $3)
             ORDER BY created_at DESC LIMIT 1`,
            [userId, filename, sha256],
          );
          if (lookalike.rows[0]) return { kind: "lookalike" as const, existing: lookalike.rows[0] };
        }

        const doc = await client.query<{ id: string }>(
          `INSERT INTO documents (user_id, filename, file_type, size_bytes, content_sha256, family_id, version)
           VALUES ($1, $2, $3, $4, $5, coalesce($6::uuid, gen_random_uuid()), $7) RETURNING id`,
          [userId, filename, fileType, file.size, sha256, familyId, version],
        );
        const documentId = doc.rows[0]!.id;
        if (familyId === null) {
          // A brand-new file starts its own family.
          await client.query("UPDATE documents SET family_id = id WHERE id = $1 AND user_id = $2", [documentId, userId]);
        }
        await client.query("INSERT INTO document_files (document_id, user_id, content) VALUES ($1, $2, $3)", [
          documentId,
          userId,
          file.buffer,
        ]);
        await client.query("INSERT INTO jobs (document_id, user_id) VALUES ($1, $2)", [documentId, userId]);
        return { kind: "created" as const, id: documentId };
      });

      switch (outcome.kind) {
        case "not_found":
          res.status(404).json({ error: "Not found." });
          return;
        case "busy":
          res.status(409).json({ error: "That document is still processing. Please wait until it finishes." });
          return;
        case "lookalike":
          res.status(409).json({
            error: "This looks like a file you already uploaded.",
            lookalike: { id: outcome.existing.id, filename: outcome.existing.filename },
          });
          return;
        case "created":
          res.status(201).json({ id: outcome.id, status: "processing" });
      }
    } catch (err) {
      next(err);
    }
  });

  router.get("/", async (_req, res, next) => {
    try {
      const userId = currentUserId(res);
      const documents = await withUser(pool, userId, async (client) => {
        const result = await client.query(
          `SELECT d.id, d.filename, d.file_type AS "fileType", d.size_bytes AS "sizeBytes",
                  d.page_count AS "pageCount", d.status, d.error_message AS "errorMessage",
                  d.pages_without_text AS "pagesWithoutText", d.created_at AS "createdAt", d.version,
                  (SELECT count(*)::int FROM chunks c WHERE c.document_id = d.id) AS "chunkCount",
                  EXISTS (SELECT 1 FROM documents o
                          WHERE o.family_id = d.family_id AND o.user_id = d.user_id AND o.status = 'replaced') AS "hasOlderVersion"
           FROM documents d
           WHERE d.user_id = $1 AND d.status <> 'replaced'
           ORDER BY d.created_at DESC`,
          [userId],
        );
        return result.rows;
      });
      res.json({ documents });
    } catch (err) {
      next(err);
    }
  });

  // One document with its chunks, so you can check what the worker produced.
  router.get("/:id", async (req, res, next) => {
    try {
      const userId = currentUserId(res);
      const id = req.params.id;
      // Someone else's document and a document that doesn't exist look the same: 404.
      if (typeof id !== "string" || !UUID.test(id)) {
        res.status(404).json({ error: "Not found." });
        return;
      }
      const found = await withUser(pool, userId, async (client) => {
        const doc = await client.query(
          `SELECT id, filename, file_type AS "fileType", page_count AS "pageCount", status, version,
                  error_message AS "errorMessage", pages_without_text AS "pagesWithoutText", created_at AS "createdAt"
           FROM documents WHERE id = $1 AND user_id = $2`,
          [id, userId],
        );
        if (doc.rows.length === 0) return null;
        const chunks = await client.query(
          `SELECT id, chunk_index AS "index", page_start AS "pageStart", page_end AS "pageEnd", flags,
                  heading, content, token_count AS "tokenCount"
           FROM chunks WHERE document_id = $1 AND user_id = $2
           ORDER BY chunk_index`,
          [id, userId],
        );
        return { ...doc.rows[0], chunks: chunks.rows };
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

  // Deletes the file with every version, chunk, embedding, job and every
  // question-and-answer that cited it, in one statement (so one transaction).
  // A job still processing it can't bring it back: its writes hit missing rows.
  router.delete("/:id", async (req, res, next) => {
    try {
      const userId = currentUserId(res);
      const id = validId(req.params.id);
      const deleted = id
        ? await withUser(pool, userId, async (client) => {
            const result = await client.query(
              `DELETE FROM documents WHERE user_id = $2
               AND family_id = (SELECT family_id FROM documents WHERE id = $1 AND user_id = $2)`,
              [id, userId],
            );
            return result.rowCount ?? 0;
          })
        : 0;
      if (deleted === 0) {
        res.status(404).json({ error: "Not found." });
        return;
      }
      console.log("document deleted", { documentId: id, versions: deleted });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  // Tries processing a failed version again.
  router.post("/:id/retry", async (req, res, next) => {
    try {
      const userId = currentUserId(res);
      const id = validId(req.params.id);
      const ok = id
        ? await withUser(pool, userId, async (client) => {
            const updated = await client.query(
              `UPDATE documents SET status = 'processing', error_message = NULL, updated_at = now()
               WHERE id = $1 AND user_id = $2 AND status = 'failed'`,
              [id, userId],
            );
            if (updated.rowCount !== 1) return false;
            await client.query("INSERT INTO jobs (document_id, user_id) VALUES ($1, $2)", [id, userId]);
            return true;
          })
        : false;
      if (!ok) {
        res.status(404).json({ error: "Not found." });
        return;
      }
      res.json({ id, status: "processing" });
    } catch (err) {
      next(err);
    }
  });

  // When a new version failed: throws it away and makes the previous version
  // current again. Only ever on the user's request, never automatically.
  router.post("/:id/restore", async (req, res, next) => {
    try {
      const userId = currentUserId(res);
      const id = validId(req.params.id);
      const restored = id
        ? await withUser(pool, userId, async (client) => {
            const failed = await client.query<{ family_id: string }>(
              "SELECT family_id FROM documents WHERE id = $1 AND user_id = $2 AND status = 'failed' FOR UPDATE",
              [id, userId],
            );
            const familyId = failed.rows[0]?.family_id;
            if (!familyId) return null;
            const previous = await client.query<{ id: string }>(
              `SELECT id FROM documents WHERE family_id = $1 AND user_id = $2 AND status = 'replaced'
               ORDER BY version DESC LIMIT 1 FOR UPDATE`,
              [familyId, userId],
            );
            const previousId = previous.rows[0]?.id;
            if (!previousId) return null;
            await client.query("DELETE FROM documents WHERE id = $1 AND user_id = $2", [id, userId]);
            await client.query("UPDATE documents SET status = 'ready', updated_at = now() WHERE id = $1 AND user_id = $2", [
              previousId,
              userId,
            ]);
            return previousId;
          })
        : null;
      if (!restored) {
        res.status(404).json({ error: "Not found." });
        return;
      }
      res.json({ id: restored, status: "ready" });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

function validId(id: unknown): string | null {
  return typeof id === "string" && UUID.test(id) ? id : null;
}
