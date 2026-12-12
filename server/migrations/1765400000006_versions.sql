-- Up Migration

-- Step 6: versions, replace, restore and saved chats.
--
-- Each row in `documents` is one version of a file. Versions of the same file
-- share a `family_id`. At most one version per family is "current" (any status
-- except 'replaced'); search only ever reads current versions that are 'ready'.

ALTER TABLE documents
  ADD COLUMN family_id uuid,
  ADD COLUMN version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  -- SHA-256 of the file, to spot an upload identical to an existing file.
  ADD COLUMN content_sha256 text;
UPDATE documents SET family_id = id WHERE family_id IS NULL;
ALTER TABLE documents
  ALTER COLUMN family_id SET NOT NULL,
  ALTER COLUMN family_id SET DEFAULT gen_random_uuid();

ALTER TABLE documents DROP CONSTRAINT documents_status_check;
ALTER TABLE documents ADD CONSTRAINT documents_status_check
  CHECK (status IN ('processing', 'ready', 'failed', 'replaced'));

-- One current version per file, enforced by the database.
CREATE UNIQUE INDEX documents_one_current_version ON documents (family_id) WHERE status <> 'replaced';
CREATE UNIQUE INDEX documents_family_version ON documents (family_id, version);
CREATE INDEX documents_user_sha_idx ON documents (user_id, content_sha256);

-- Saved with each answer, so a reopened chat shows the same warning.
ALTER TABLE questions ADD COLUMN may_be_incomplete boolean NOT NULL DEFAULT false;


-- Fix: the Step 4 trigger ran as whoever deleted the rows. When Better Auth
-- deletes an account (as app_auth, which has no access to questions), the
-- cascade reached this trigger and failed with "permission denied". It now
-- runs as the table owner and still only deletes the claim's own question.
ALTER FUNCTION delete_question_of_removed_claim() SECURITY DEFINER SET search_path = public, pg_temp;

-- Down Migration

ALTER FUNCTION delete_question_of_removed_claim() SECURITY INVOKER RESET search_path;
ALTER TABLE questions DROP COLUMN may_be_incomplete;
DROP INDEX documents_user_sha_idx;
DROP INDEX documents_family_version;
DROP INDEX documents_one_current_version;
ALTER TABLE documents DROP CONSTRAINT documents_status_check;
ALTER TABLE documents ADD CONSTRAINT documents_status_check CHECK (status IN ('processing', 'ready', 'failed'));
ALTER TABLE documents DROP COLUMN content_sha256, DROP COLUMN version, DROP COLUMN family_id;
