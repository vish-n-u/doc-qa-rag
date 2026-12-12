-- Up Migration

-- Word search also finds words that a PDF split across two lines with a
-- hyphen ("employ-" / "ment" is stored as "employ- ment"). The index gets the
-- text twice: as stored, and with "letter- lowercase" joined up. Only the
-- index changes: the stored text, quotes and "Show source" stay exactly as
-- printed. If a real hyphenated word is joined by mistake ("well- known"),
-- the only effect is that "wellknown" also becomes searchable; nothing is lost,
-- because the original words are indexed too.
-- Changing the expression rewrites the table, so documents already uploaded
-- get the new index straight away.
ALTER TABLE chunks ALTER COLUMN search_vector SET EXPRESSION AS (
  to_tsvector('english', content)
  || to_tsvector('english', regexp_replace(content, '([[:alpha:]])-\s+([[:lower:]])', '\1\2', 'g'))
);

-- Down Migration

ALTER TABLE chunks ALTER COLUMN search_vector SET EXPRESSION AS (to_tsvector('english', content));
