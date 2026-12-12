-- Up Migration

-- Claims that disagree with each other share a group number, so the page can
-- show them together under "Your documents differ on this". NULL for claims
-- in no confirmed conflict. Only the group number is stored: the wording
-- shown to the user is fixed text in the app, never written by the model.
ALTER TABLE answer_claims ADD COLUMN conflict_group int CHECK (conflict_group > 0);

-- Down Migration

ALTER TABLE answer_claims DROP COLUMN conflict_group;
