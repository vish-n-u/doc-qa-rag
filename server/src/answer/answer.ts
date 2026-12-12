// Turns search results into a checked answer:
//   1. draft:  the chat model writes claims, each with a quote and a source
//   2. code:   each quote must be in the chunk it cites (verify.ts)
//   3. model:  a second call confirms each quote (with its section heading
//              for context) fully supports its claim
// Only claims that pass all three are returned. If a step cannot run, this
// throws, and the caller shows an error rather than an unchecked answer.
//
// The draft may also flag pairs of claims that disagree. A pair is shown as a
// conflict only if both claims passed and a further call confirms the quotes
// truly contradict each other. The app writes the "documents differ" wording
// itself, so no unchecked text is ever shown.
import type { SearchHit } from "../search/search.js";
import { type ConflictPair, type SourceForPrompt } from "./prompts.js";
import { checkClaim, type CheckFailure, type DraftClaim } from "./verify.js";

// conflicts: pairs of positions in claims that the model says disagree.
export type Draft = {
  status: "answered" | "not_found";
  claims: DraftClaim[];
  conflicts?: { first: number; second: number }[];
};
export type Drafter = (question: string, sources: SourceForPrompt[]) => Promise<Draft>;
// Returns one true/false per item, in the same order.
// heading: the section the quote sits under, which can say what the quote is about.
export type SupportChecker = (items: { claim: string; quote: string; heading: string | null }[]) => Promise<boolean[]>;
// Returns one true/false per pair, in the same order: true only for a real contradiction.
export type ConflictChecker = (pairs: ConflictPair[]) => Promise<boolean[]>;

// conflictGroup: claims with the same number disagree with each other; null otherwise.
export type CheckedClaim = { claim: string; quote: string; source: SearchHit; conflictGroup: number | null };

export type AnswerResult = {
  status: "answered" | "partial" | "not_found";
  claims: CheckedClaim[];
  // Drafted claims that failed a check and are not shown.
  removed: number;
  // Why claims were removed, for logs: counts only, never text.
  failures: Partial<Record<CheckFailure | "unsupported", number>>;
  // For logs: conflicts flagged by the draft (between passing claims) and confirmed.
  conflicts: { flagged: number; confirmed: number; checkFailed: boolean };
};

const NO_CONFLICTS = { flagged: 0, confirmed: 0, checkFailed: false };

export function locationLabel(hit: Pick<SearchHit, "pageStart" | "pageEnd" | "heading">): string {
  if (hit.pageStart !== null) {
    return hit.pageEnd !== null && hit.pageEnd !== hit.pageStart
      ? `pages ${hit.pageStart}-${hit.pageEnd}`
      : `page ${hit.pageStart}`;
  }
  return hit.heading ? `section "${hit.heading}"` : "no page numbers";
}

export async function answerQuestion(options: {
  question: string;
  hits: SearchHit[];
  draft: Drafter;
  checkSupport: SupportChecker;
  checkConflicts: ConflictChecker;
}): Promise<AnswerResult> {
  const { question, hits } = options;
  if (hits.length === 0) return { status: "not_found", claims: [], removed: 0, failures: {}, conflicts: NO_CONFLICTS };

  // Short labels ("S1", "S2"...) are easier for the model to copy exactly than ids.
  const byLabel = new Map(hits.map((hit, i) => [`S${i + 1}`, hit]));
  const sources: SourceForPrompt[] = [...byLabel].map(([label, hit]) => ({
    label,
    filename: hit.filename,
    location: locationLabel(hit),
    text: hit.content,
  }));

  const draft = await options.draft(question, sources);
  if (draft.status === "not_found" || draft.claims.length === 0) {
    return { status: "not_found", claims: [], removed: 0, failures: {}, conflicts: NO_CONFLICTS };
  }

  // Code checks.
  const sentText = new Map([...byLabel].map(([label, hit]) => [label, hit.content]));
  const failures: AnswerResult["failures"] = {};
  const passedCode: { claim: DraftClaim; draftIndex: number }[] = [];
  for (const [draftIndex, claim] of draft.claims.entries()) {
    const failure = checkClaim(claim, sentText);
    if (failure) failures[failure] = (failures[failure] ?? 0) + 1;
    else passedCode.push({ claim, draftIndex });
  }

  // Meaning check, only for claims that passed the code checks.
  let checked: (CheckedClaim & { draftIndex: number })[] = [];
  if (passedCode.length > 0) {
    const verdicts = await options.checkSupport(
      passedCode.map(({ claim: c }) => ({ claim: c.claim, quote: c.quote, heading: byLabel.get(c.source)!.heading })),
    );
    checked = passedCode.flatMap(({ claim: c, draftIndex }, i) => {
      if (verdicts[i] !== true) {
        failures.unsupported = (failures.unsupported ?? 0) + 1;
        return [];
      }
      return [{ claim: c.claim, quote: c.quote, source: byLabel.get(c.source)!, conflictGroup: null, draftIndex }];
    });
  }

  const conflicts = await groupConflicts(checked, draft.conflicts ?? [], options.checkConflicts);
  const claims = conflicts.claims.map(({ draftIndex: _d, ...c }) => c);
  const removed = draft.claims.length - claims.length;
  const status = claims.length === 0 ? "not_found" : removed > 0 ? "partial" : "answered";
  return { status, claims, removed, failures, conflicts: conflicts.counts };
}

// Confirms the flagged pairs and gives each set of disagreeing claims a group
// number. Grouped claims are moved next to each other, so they can be shown
// together. If the check can't run, the claims are still shown (each one
// passed its own checks), just not grouped.
async function groupConflicts<C extends { draftIndex: number; conflictGroup: number | null; claim: string; quote: string }>(
  claims: C[],
  flagged: { first: number; second: number }[],
  checkConflicts: ConflictChecker,
): Promise<{ claims: C[]; counts: AnswerResult["conflicts"] }> {
  // Only pairs where both claims passed every check, each pair once.
  const position = new Map(claims.map((c, i) => [c.draftIndex, i]));
  const seen = new Set<string>();
  const pairs: [number, number][] = [];
  for (const { first, second } of flagged) {
    const a = position.get(first);
    const b = position.get(second);
    if (a === undefined || b === undefined || a === b) continue;
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push([a, b]);
  }
  if (pairs.length === 0) return { claims, counts: NO_CONFLICTS };

  let verdicts: boolean[];
  try {
    verdicts = await checkConflicts(pairs.map(([a, b]) => ({ first: claims[a]!, second: claims[b]! })));
  } catch {
    return { claims, counts: { flagged: pairs.length, confirmed: 0, checkFailed: true } };
  }
  const confirmed = pairs.filter((_, i) => verdicts[i] === true);

  // Joins confirmed pairs that share a claim into one group: every claim
  // starts in its own group, and each pair merges two groups.
  const root = claims.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : find(root[i]!));
  for (const [a, b] of confirmed) root[find(b)] = find(a);
  // Numbers the groups 1, 2, ... in order; claims in no confirmed pair get none.
  const inPair = new Set(confirmed.flat());
  const numberOf = new Map<number, number>();
  const groupOf = new Map<number, number>();
  claims.forEach((_, i) => {
    if (!inPair.has(i)) return;
    const r = find(i);
    if (!numberOf.has(r)) numberOf.set(r, numberOf.size + 1);
    groupOf.set(i, numberOf.get(r)!);
  });

  // Keeps the original order, but pulls each group's members up to its first member.
  const ordered: C[] = [];
  const placed = new Set<number>();
  claims.forEach((c, i) => {
    if (placed.has(i)) return;
    const group = groupOf.get(i);
    const members = group === undefined ? [i] : claims.map((_, j) => j).filter((j) => groupOf.get(j) === group);
    for (const j of members) {
      placed.add(j);
      ordered.push({ ...claims[j]!, conflictGroup: groupOf.get(j) ?? null });
    }
  });
  return { claims: ordered, counts: { flagged: pairs.length, confirmed: confirmed.length, checkFailed: false } };
}

// "List every..." and "how many..." questions over many chunks may need more
// than the 30 chunks we send, so the answer may be incomplete.
// "How many days / weeks / euros..." asks for an amount the document states,
// not for counting items, so it doesn't count as a list question.
const AMOUNT_QUESTION =
  /\bhow many (\w+ )?(days?|weeks?|months?|years?|hours?|minutes?|times|euros?|eur|dollars?|pounds?|percent|kilomet(re|er)s?|km|miles?|met(re|er)s?)\b/gi;

export function asksForCompleteList(question: string): boolean {
  const withoutAmounts = question.replace(AMOUNT_QUESTION, "");
  return /\b(how many|list (all|every)|every|all (the|of)|each)\b/i.test(withoutAmounts);
}
