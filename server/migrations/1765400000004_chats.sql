-- Up Migration

-- Step 3: chats and the questions asked in them. Answers and their citations
-- come in Step 4, together with the checks that make them safe to show.

CREATE TABLE chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);
CREATE INDEX chats_user_id_idx ON chats (user_id);

CREATE TABLE questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL,
  user_id text NOT NULL,
  -- Exactly what the user typed.
  text text NOT NULL CHECK (length(text) BETWEEN 1 AND 1000),
  -- The follow-up rewritten to stand alone. NULL until search has run.
  standalone_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (chat_id, user_id) REFERENCES chats (id, user_id) ON DELETE CASCADE
);
-- Used for the daily question limit and for listing a chat's questions.
CREATE INDEX questions_user_id_created_at_idx ON questions (user_id, created_at);
CREATE INDEX questions_chat_id_idx ON questions (chat_id, created_at);

ALTER TABLE chats ENABLE ROW LEVEL SECURITY;
CREATE POLICY chats_owner ON chats
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
CREATE POLICY questions_owner ON questions
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

GRANT SELECT, INSERT, DELETE ON chats TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON questions TO app_user;

-- Down Migration

DROP TABLE questions;
DROP TABLE chats;
