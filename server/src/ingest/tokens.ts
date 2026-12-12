// Counts tokens the way OpenAI's embedding model does. text-embedding-3-small
// uses the "cl100k_base" tokenizer.
import { Tiktoken } from "js-tiktoken/lite";
import cl100k_base from "js-tiktoken/ranks/cl100k_base";

const encoder = new Tiktoken(cl100k_base);

// The tokenizer gets very slow on long text without spaces: 4,000 characters
// take about 2 seconds, and the time grows with the square of the length. A
// document full of such text (e.g. base64 data) could freeze the worker.
const LONG_RUN = /\S{200,}/g;

export function countTokens(text: string): number {
  // Long runs are counted by their size in bytes instead. Every token is at
  // least one byte, so this can only overestimate, never underestimate: chunks
  // still stay under the limit.
  let longRunBytes = 0;
  const rest = text.replace(LONG_RUN, (run) => {
    longRunBytes += Buffer.byteLength(run, "utf8");
    return "";
  });
  // The two empty lists make special markers such as "<|endoftext|>" count as
  // ordinary text. Without them, a document containing that text would crash us.
  return encoder.encode(rest, [], []).length + longRunBytes;
}
