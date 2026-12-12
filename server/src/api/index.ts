// Starts the Express API. The browser reaches it at /api/... through Caddy, on
// the same address as the website, so the session cookie works for both.
import { createAuth } from "../auth.js";
import { loadConfig, pricesFrom, required } from "../config.js";
import { createPool } from "../db.js";
import { createOpenAIAnswerModels } from "../ai/chat.js";
import { createOpenAIEmbedder } from "../ai/embed.js";
import { createOpenAIRewriter } from "../ai/rewrite.js";
import { createSpendMeter } from "../ai/spend.js";
import { createApp } from "./app.js";

const config = loadConfig();
const dataPool = createPool(config.DATABASE_URL);
const authPool = createPool(required(config.AUTH_DATABASE_URL, "AUTH_DATABASE_URL"));
const auth = createAuth({
  pool: authPool,
  baseURL: required(config.BETTER_AUTH_URL, "BETTER_AUTH_URL"),
  secret: required(config.BETTER_AUTH_SECRET, "BETTER_AUTH_SECRET"),
});

// Every OpenAI call adds its cost to today's app-wide total.
const onUsage = createSpendMeter(dataPool, pricesFrom(config));
const openAIKey = required(config.OPENAI_API_KEY, "OPENAI_API_KEY");
const chatModel = required(config.OPENAI_CHAT_MODEL, "OPENAI_CHAT_MODEL");
const embed = createOpenAIEmbedder({
  apiKey: openAIKey,
  model: required(config.OPENAI_EMBEDDING_MODEL, "OPENAI_EMBEDDING_MODEL"),
  onUsage,
});
const rewrite = createOpenAIRewriter({ apiKey: openAIKey, model: chatModel, onUsage });
const { draft, checkSupport, checkConflicts } = createOpenAIAnswerModels({ apiKey: openAIKey, model: chatModel, onUsage });

const app = createApp({
  dataPool,
  auth,
  embed,
  rewrite,
  draft,
  checkSupport,
  checkConflicts,
  dailyUploadLimit: config.DAILY_UPLOAD_LIMIT,
  dailyQuestionLimit: config.DAILY_QUESTION_LIMIT,
  dailySpendCapMicrodollars: Math.round(config.DAILY_SPEND_CAP_DOLLARS * 1_000_000),
});

const server = app.listen(config.PORT, () => {
  console.log(`api listening on port ${config.PORT}`);
});

function shutdown() {
  server.close(() => {
    void Promise.all([dataPool.end(), authPool.end()]).then(() => process.exit(0));
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
