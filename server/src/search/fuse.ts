// Reciprocal Rank Fusion: merges several ranked lists into one.
//
// Each chunk gets 1 / (60 + rank) from every list it appears in, and the
// scores are added up. A chunk near the top of either list scores well; a chunk
// found by both searches scores best. 60 is the usual constant from the
// original paper (Cormack et al., 2009). It stops the first few ranks from
// dominating.
export const RRF_K = 60;

export type Ranked = { chunkId: string };

export type Fused = { chunkId: string; score: number; ranks: Record<string, number> };

// `lists` maps a list name (e.g. "meaning", "words") to chunks in rank order.
export function reciprocalRankFusion(lists: Record<string, Ranked[]>, keep: number): Fused[] {
  const byChunk = new Map<string, Fused>();
  for (const [name, list] of Object.entries(lists)) {
    list.forEach((item, index) => {
      const rank = index + 1;
      const entry = byChunk.get(item.chunkId) ?? { chunkId: item.chunkId, score: 0, ranks: {} };
      entry.score += 1 / (RRF_K + rank);
      entry.ranks[name] = rank;
      byChunk.set(item.chunkId, entry);
    });
  }
  return [...byChunk.values()]
    // Ties are broken by chunk id so results never shuffle between runs.
    .sort((a, b) => b.score - a.score || a.chunkId.localeCompare(b.chunkId))
    .slice(0, keep);
}
