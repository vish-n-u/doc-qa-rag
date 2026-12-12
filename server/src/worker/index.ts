// The background worker: takes jobs from the queue one at a time and turns
// uploaded files into searchable chunks.
//
// It uses the same limited database role as the API (app_user), so row-level
// security applies here too. All user data goes through withUser().
import { loadConfig, pricesFrom, required } from "../config.js";
import { createPool } from "../db.js";
import { createOpenAIEmbedder } from "../ai/embed.js";
import { createSpendMeter, spentTodayMicrodollars } from "../ai/spend.js";
import { createOpenAITranscriber } from "../ai/transcribe.js";
import { extractInChildProcess } from "./isolated-extract.js";
import { processNextJob } from "./process-job.js";

const IDLE_WAIT_MS = 2000;

const config = loadConfig();
const pool = createPool(config.DATABASE_URL, 2);
// Processing uploads costs money too, so it counts toward the daily cap.
const onUsage = createSpendMeter(pool, pricesFrom(config));
const apiKey = required(config.OPENAI_API_KEY, "OPENAI_API_KEY");
const embed = createOpenAIEmbedder({
  apiKey,
  model: required(config.OPENAI_EMBEDDING_MODEL, "OPENAI_EMBEDDING_MODEL"),
  onUsage,
});
const transcribe = createOpenAITranscriber({ apiKey, model: required(config.OPENAI_CHAT_MODEL, "OPENAI_CHAT_MODEL"), onUsage });
const capMicrodollars = Math.round(config.DAILY_SPEND_CAP_DOLLARS * 1_000_000);
const spendCapReached = async () => (await spentTodayMicrodollars(pool)) >= capMicrodollars;

let stopping = false;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));

console.log("worker started");
while (!stopping) {
  let didWork = false;
  try {
    didWork = await processNextJob({ pool, extract: extractInChildProcess, embed, transcribe, spendCapReached });
  } catch (err) {
    // E.g. the database is briefly unreachable. Wait and try again.
    console.error("worker loop error", { name: (err as Error).name, code: (err as { code?: string }).code ?? "none" });
  }
  if (!didWork) await new Promise((resolve) => setTimeout(resolve, IDLE_WAIT_MS));
}
await pool.end();
console.log("worker stopped");
