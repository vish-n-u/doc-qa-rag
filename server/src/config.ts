// Reads settings from environment variables once, at startup.
// If anything is missing or malformed, the process stops with a clear message
// instead of running half-configured.
import { z } from "zod";

const schema = z.object({
  // Connection for app data. This role is limited by row-level security.
  DATABASE_URL: z.url(),
  // Connection for Better Auth only. This role can touch the sign-in tables and nothing else.
  AUTH_DATABASE_URL: z.url().optional(),
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  // The public address people type into the browser, e.g. http://localhost:8080
  BETTER_AUTH_URL: z.url().optional(),
  PORT: z.coerce.number().int().positive().default(4000),
  // Used by the API and worker. Never sent to the browser.
  OPENAI_API_KEY: z.string().min(1).optional(),
  OPENAI_EMBEDDING_MODEL: z.string().min(1).optional(),
  OPENAI_CHAT_MODEL: z.string().min(1).optional(),
  // Prices in dollars per 1M tokens, from https://developers.openai.com/api/docs/pricing
  // (checked 2026-12-11). Used to count spending toward the daily cap.
  OPENAI_CHAT_INPUT_PRICE: z.coerce.number().nonnegative().default(0.1),
  OPENAI_CHAT_OUTPUT_PRICE: z.coerce.number().nonnegative().default(0.5),
  OPENAI_EMBEDDING_PRICE: z.coerce.number().nonnegative().default(0.02),
  // The most the whole app may spend on OpenAI per day, in dollars.
  DAILY_SPEND_CAP_DOLLARS: z.coerce.number().positive().default(5),
  // Questions allowed per user per day.
  DAILY_QUESTION_LIMIT: z.coerce.number().int().positive().default(50),
  // Uploads allowed per user per day.
  DAILY_UPLOAD_LIMIT: z.coerce.number().int().positive().default(20),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(): Config {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    // Only variable names are printed, never their values.
    const names = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Missing or invalid environment variables: ${names}`);
  }
  return parsed.data;
}

// Narrows an optional setting to a required one, for the processes that need it.
export function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new Error(`Missing environment variable: ${name}`);
  }
  return value;
}

export function pricesFrom(config: Config) {
  return {
    chatInputPerMillion: config.OPENAI_CHAT_INPUT_PRICE,
    chatOutputPerMillion: config.OPENAI_CHAT_OUTPUT_PRICE,
    embeddingPerMillion: config.OPENAI_EMBEDDING_PRICE,
  };
}
