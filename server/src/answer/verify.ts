// The checks done in code, before any claim can be shown (CLAUDE.md, "Asking a
// question", step 5). They are deliberately strict: a wrongly dropped claim
// costs a little helpfulness, a wrongly kept one costs trust.

import { sameLooking } from "../ingest/characters.js";

export type DraftClaim = { claim: string; quote: string; source: string };

export type CheckFailure =
  | "unknown_source" // cites a chunk we did not send
  | "empty_quote"
  | "quote_not_in_source" // the quote is not word-for-word in that chunk
  | "number_not_in_quote"; // the claim has a number its quote doesn't contain

// Treats any run of spaces, tabs and line breaks as one space. Together with
// look-alike characters (see sameLooking), this is the only difference between
// quote and chunk that we forgive.
export function normalizeSpacing(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// Numbers as written: "4471", "12,480", "1.5", "3", "2026". Thousands
// separators are removed so "12,480" and "12480" match; anything else must be
// identical, so "1.5" never matches "15" and "16" never matches "160".
export function numbersIn(text: string): string[] {
  const found = text.match(/\d+(?:[.,]\d+)*/g) ?? [];
  return found.map((n) => (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(n) ? n.replace(/,/g, "") : n));
}

export function checkClaim(claim: DraftClaim, sentChunks: Map<string, string>): CheckFailure | null {
  const chunkText = sentChunks.get(claim.source);
  if (chunkText === undefined) return "unknown_source";

  // Look-alike characters (curly vs straight quotes, dashes, "ﬁ") count as
  // equal; letters and digits must match exactly.
  const quote = normalizeSpacing(sameLooking(claim.quote));
  if (quote === "") return "empty_quote";
  if (!normalizeSpacing(sameLooking(chunkText)).includes(quote)) return "quote_not_in_source";

  const quoteNumbers = new Set(numbersIn(quote));
  if (numbersIn(claim.claim).some((n) => !quoteNumbers.has(n))) return "number_not_in_quote";

  return null;
}
