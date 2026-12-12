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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Only variable names are printed, never their values.
    const names = parsed.error.issues.map((issue) => issue.path.join("."));
    throw new Error(`Missing or invalid environment variables: ${names.join(", ")}.${keyHint(names)}`);
  }
  refuseLocalDefaultsInPublic(parsed.data);
  return parsed.data;
}

// docker-compose.yml falls back to "local-only-..." passwords and secret, so
// reviewers only need an OpenAI key. Those values are public (they are in the
// repo), so they are allowed only when the app is opened at localhost.
const LOCAL_DEFAULT_MARKER = "local-only-";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function refuseLocalDefaultsInPublic(config: Config): void {
  const publicUrl = config.BETTER_AUTH_URL;
  if (publicUrl === undefined) return;
  const host = new URL(publicUrl).hostname;
  if (LOCAL_HOSTS.has(host) || host.endsWith(".localhost")) return;
  const usingDefaults = [
    ["BETTER_AUTH_SECRET", config.BETTER_AUTH_SECRET],
    ["DATABASE_URL", config.DATABASE_URL],
    ["AUTH_DATABASE_URL", config.AUTH_DATABASE_URL],
  ]
    .filter(([, value]) => value?.includes(LOCAL_DEFAULT_MARKER))
    .map(([name]) => name);
  if (usingDefaults.length > 0) {
    throw new Error(
      `The app is served at a public address but uses the built-in local-only values for: ${usingDefaults.join(", ")}. ` +
        "Set your own passwords and BETTER_AUTH_SECRET in .env (see .env.example).",
    );
  }
}

// The one setting a reviewer must provide gets directions, not just its name.
function keyHint(names: string[]): string {
  return names.includes("OPENAI_API_KEY")
    ? " Put OPENAI_API_KEY=your-key in a file named .env next to docker-compose.yml (see README), then start again."
    : "";
}

// Narrows an optional setting to a required one, for the processes that need it.
export function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new Error(`Missing environment variable: ${name}.${keyHint([name])}`);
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
