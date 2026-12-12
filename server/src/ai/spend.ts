// The app-wide daily spending cap. Anyone can sign up and we pay for every
// OpenAI call, so once today's total reaches the cap, new questions are refused.
//
// Cost is worked out from the token counts OpenAI returns with each response.
// Prices are "dollars per 1M tokens", so tokens x price = millionths of a dollar.
import type pg from "pg";

export type Prices = {
  chatInputPerMillion: number;
  chatOutputPerMillion: number;
  embeddingPerMillion: number;
};

// Called after every OpenAI response with what it used.
export type UsageMeter = (usage: { kind: "chat" | "embedding"; inputTokens: number; outputTokens: number }) => void;

export function costInMicrodollars(
  prices: Prices,
  usage: { kind: "chat" | "embedding"; inputTokens: number; outputTokens: number },
): number {
  if (usage.kind === "embedding") return Math.ceil(usage.inputTokens * prices.embeddingPerMillion);
  return Math.ceil(usage.inputTokens * prices.chatInputPerMillion + usage.outputTokens * prices.chatOutputPerMillion);
}

export async function addSpend(pool: pg.Pool, microdollars: number): Promise<void> {
  if (microdollars <= 0) return;
  await pool.query(
    `INSERT INTO daily_spend (day, microdollars) VALUES (current_date, $1)
     ON CONFLICT (day) DO UPDATE SET microdollars = daily_spend.microdollars + EXCLUDED.microdollars`,
    [microdollars],
  );
}

export async function spentTodayMicrodollars(pool: pg.Pool): Promise<number> {
  const result = await pool.query<{ microdollars: string }>(
    "SELECT microdollars FROM daily_spend WHERE day = current_date",
  );
  return Number(result.rows[0]?.microdollars ?? 0);
}

// A meter that adds each call's cost to today's total. A failure to record is
// logged, not thrown: the answer was already paid for.
export function createSpendMeter(pool: pg.Pool, prices: Prices): UsageMeter {
  return (usage) => {
    addSpend(pool, costInMicrodollars(prices, usage)).catch((err: unknown) => {
      console.error("could not record spend", { code: (err as { code?: string }).code });
    });
  };
}
