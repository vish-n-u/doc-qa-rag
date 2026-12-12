-- Up Migration

-- A placeholder documents table, so row-level security is in place from Step 1.
-- Step 2 adds the real columns (file, status, versions) in a new migration.
CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Deleting a user deletes their documents in the same transaction.
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_user_id_idx ON documents (user_id);

-- Row-level security: app_user only sees and writes rows whose user_id matches
-- the user set by withUser() for the current transaction. If no user is set,
-- current_setting returns NULL or '' and nothing matches.
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY documents_owner ON documents
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON documents TO app_user;

-- Down Migration

DROP TABLE documents;
