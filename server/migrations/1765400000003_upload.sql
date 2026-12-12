-- Up Migration

-- Step 2: uploads. Every table here has a user_id and the same row-level
-- security rule as documents: app_user only sees rows of the user set by withUser().

-- Real columns for documents. (The table has no rows yet in any environment.)
ALTER TABLE documents
  ADD COLUMN filename text NOT NULL CHECK (length(filename) BETWEEN 1 AND 255),
  ADD COLUMN file_type text NOT NULL CHECK (file_type IN ('pdf', 'docx', 'txt', 'md')),
  ADD COLUMN size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 26214400),
  ADD COLUMN page_count integer CHECK (page_count > 0),
  ADD COLUMN status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'ready', 'failed')),
  -- A message safe to show the user. Never contains document text.
  ADD COLUMN error_message text,
  -- PDF pages where no text could be read (often scans). Shown as a warning.
  ADD COLUMN pages_without_text integer[] NOT NULL DEFAULT '{}',
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- Lets the tables below require that their user_id matches the document's user_id.
ALTER TABLE documents ADD CONSTRAINT documents_id_user_id_key UNIQUE (id, user_id);

-- The original file, kept apart so listing documents never loads file bytes.
CREATE TABLE document_files (
  document_id uuid PRIMARY KEY,
  user_id text NOT NULL,
  content bytea NOT NULL,
  FOREIGN KEY (document_id, user_id) REFERENCES documents (id, user_id) ON DELETE CASCADE
);

-- One row per chunk. If the document is deleted, its chunks go with it, and a
-- worker that is still running can no longer insert chunks for it (the foreign key rejects them).
CREATE TABLE chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  user_id text NOT NULL,
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  -- PDF page range. NULL for DOCX, TXT and MD, which have no pages.
  page_start integer CHECK (page_start > 0),
  page_end integer,
  -- Section heading the chunk belongs to (also written at the start of content).
  heading text,
  content text NOT NULL CHECK (length(content) > 0),
  token_count integer NOT NULL CHECK (token_count > 0 AND token_count <= 450),
  -- text-embedding-3-small returns 1536 numbers. A different model needs a new migration.
  embedding vector(1536) NOT NULL,
  -- For word search (Step 3). Postgres keeps it up to date automatically.
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  -- Labels such as 'unverified_scan' (Step 5).
  flags text[] NOT NULL DEFAULT '{}',
  FOREIGN KEY (document_id, user_id) REFERENCES documents (id, user_id) ON DELETE CASCADE,
  UNIQUE (document_id, chunk_index),
  CHECK ((page_start IS NULL AND page_end IS NULL) OR page_end >= page_start)
);
CREATE INDEX chunks_user_id_idx ON chunks (user_id);
CREATE INDEX chunks_search_vector_idx ON chunks USING gin (search_vector);
-- No vector index on purpose: CLAUDE.md asks for exact search, because an
-- approximate index combined with a user filter can silently miss results.

-- The job queue for the worker.
CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  user_id text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  -- A running job whose worker crashed is picked up again after this time.
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (document_id, user_id) REFERENCES documents (id, user_id) ON DELETE CASCADE
);
CREATE INDEX jobs_queued_idx ON jobs (created_at) WHERE status IN ('queued', 'running');

-- Row-level security, same rule everywhere.
ALTER TABLE document_files ENABLE ROW LEVEL SECURITY;
CREATE POLICY document_files_owner ON document_files
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

ALTER TABLE chunks ENABLE ROW LEVEL SECURITY;
CREATE POLICY chunks_owner ON chunks
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY jobs_owner ON jobs
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

GRANT SELECT, INSERT, DELETE ON document_files TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON chunks TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON jobs TO app_user;

-- The worker has to find the next job before it knows whose job it is, but
-- row-level security hides every job until a user is set. This function is the
-- one narrow exception: it runs as the table owner, claims one job, and returns
-- only its ids. Everything after that goes through withUser() as usual.
CREATE FUNCTION claim_next_job()
RETURNS TABLE (job_id uuid, user_id text, document_id uuid, attempts integer)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE jobs
  SET status = 'running',
      attempts = jobs.attempts + 1,
      locked_until = now() + interval '10 minutes',
      updated_at = now()
  WHERE jobs.id = (
    SELECT j.id FROM jobs j
    WHERE j.status = 'queued'
       OR (j.status = 'running' AND j.locked_until < now())
    ORDER BY j.created_at
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  RETURNING jobs.id, jobs.user_id, jobs.document_id, jobs.attempts;
$$;
REVOKE ALL ON FUNCTION claim_next_job() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_next_job() TO app_user;

-- Down Migration

DROP FUNCTION claim_next_job();
DROP TABLE jobs;
DROP TABLE chunks;
DROP TABLE document_files;
ALTER TABLE documents DROP CONSTRAINT documents_id_user_id_key;
ALTER TABLE documents
  DROP COLUMN filename, DROP COLUMN file_type, DROP COLUMN size_bytes, DROP COLUMN page_count,
  DROP COLUMN status, DROP COLUMN error_message, DROP COLUMN pages_without_text, DROP COLUMN updated_at;
