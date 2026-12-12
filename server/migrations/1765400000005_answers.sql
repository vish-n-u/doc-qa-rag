-- Up Migration

-- Step 4: checked answers and the app-wide spending total.

-- How the question ended. NULL while it is still being answered.
--   answered  every drafted claim passed the checks
--   partial   some claims passed, some were removed
--   not_found nothing in the documents supports an answer
--   error     a check could not run; nothing was shown
ALTER TABLE questions
  ADD COLUMN answer_status text CHECK (answer_status IN ('answered', 'partial', 'not_found', 'error')),
  ADD COLUMN removed_claims int NOT NULL DEFAULT 0;

-- One row per claim that passed every check, with its proof.
CREATE TABLE answer_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  position int NOT NULL,
  claim text NOT NULL,
  quote text NOT NULL,
  chunk_id uuid NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  -- Deleting the document deletes the claim (and, through the trigger below,
  -- the whole question and answer).
  FOREIGN KEY (document_id, user_id) REFERENCES documents (id, user_id) ON DELETE CASCADE
);
CREATE INDEX answer_claims_question_id_idx ON answer_claims (question_id);
CREATE INDEX answer_claims_chunk_id_idx ON answer_claims (chunk_id);
CREATE INDEX answer_claims_document_id_idx ON answer_claims (document_id);

ALTER TABLE answer_claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY answer_claims_owner ON answer_claims
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

GRANT SELECT, INSERT, DELETE ON answer_claims TO app_user;

-- Rule 4: a question-and-answer pair that cited a deleted document goes too,
-- not just the claim. Without this, a half answer would remain.
CREATE FUNCTION delete_question_of_removed_claim() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM questions WHERE id = OLD.question_id AND user_id = OLD.user_id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER answer_claims_delete_question
  AFTER DELETE ON answer_claims
  FOR EACH ROW EXECUTE FUNCTION delete_question_of_removed_claim();

-- What the whole app spent on OpenAI each day, in millionths of a dollar.
-- Holds no user data, so it has no user_id and no row-level security.
CREATE TABLE daily_spend (
  day date PRIMARY KEY,
  microdollars bigint NOT NULL DEFAULT 0 CHECK (microdollars >= 0)
);
GRANT SELECT, INSERT, UPDATE ON daily_spend TO app_user;

-- Down Migration

DROP TABLE daily_spend;
DROP TRIGGER answer_claims_delete_question ON answer_claims;
DROP FUNCTION delete_question_of_removed_claim();
DROP TABLE answer_claims;
ALTER TABLE questions DROP COLUMN removed_claims, DROP COLUMN answer_status;
