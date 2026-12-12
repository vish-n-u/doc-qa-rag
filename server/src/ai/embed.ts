// Turns chunk texts into embeddings with OpenAI. An embedding is a list of 1536
// numbers that captures what a text means; similar meanings give similar lists.
import OpenAI from "openai";
import { ProcessingError } from "../ingest/types.js";
import type { UsageMeter } from "./spend.js";

// Must match the vector(1536) column in the chunks table.
export const EMBEDDING_DIMENSIONS = 1536;
// OpenAI accepts up to 2048 texts per request; smaller batches keep requests quick.
const BATCH_SIZE = 100;

export type Embedder = (texts: string[]) => Promise<number[][]>;

export function createOpenAIEmbedder(options: { apiKey: string; model: string; onUsage?: UsageMeter }): Embedder {
  // The SDK retries rate limits and server errors on its own.
  const client = new OpenAI({ apiKey: options.apiKey, maxRetries: 3, timeout: 60_000 });

  return async (texts) => {
    const embeddings: number[][] = [];
    for (let start = 0; start < texts.length; start += BATCH_SIZE) {
      const batch = texts.slice(start, start + BATCH_SIZE);
      let response;
      try {
        response = await client.embeddings.create({ model: options.model, input: batch, encoding_format: "float" });
      } catch {
        throw new ProcessingError("embedding_failed");
      }
      options.onUsage?.({ kind: "embedding", inputTokens: response.usage.prompt_tokens, outputTokens: 0 });
      // Results come with an index; sort by it rather than trusting the order.
      const sorted = [...response.data].sort((a, b) => a.index - b.index);
      if (sorted.length !== batch.length || sorted.some((e) => e.embedding.length !== EMBEDDING_DIMENSIONS)) {
        throw new ProcessingError("embedding_failed");
      }
      embeddings.push(...sorted.map((e) => e.embedding));
    }
    return embeddings;
  };
}
