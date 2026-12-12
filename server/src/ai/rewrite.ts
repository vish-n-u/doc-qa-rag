// Rewrites a follow-up question so it stands alone, e.g. after "How much
// parental leave do we get?", the follow-up "and for adoption?" becomes
// "How much parental leave do we get for adoption?".
//
// Only earlier *questions* go in, never earlier answers: answers may be out of
// date (a document was replaced or deleted) and must not leak into new searches.
// No document text is sent here.
import OpenAI from "openai";
import type { UsageMeter } from "./spend.js";

export type Rewriter = (earlierQuestions: string[], latestQuestion: string) => Promise<string>;

// Older questions rarely matter for resolving "it" or "that".
const MAX_EARLIER_QUESTIONS = 5;

const INSTRUCTIONS = [
  "You rewrite the user's latest question so it can be understood on its own, without the conversation.",
  "Use the earlier questions only to resolve references such as 'it', 'that one', 'and if...' or 'what about...'.",
  "If the latest question makes sense without the earlier ones, return it exactly as written: do not narrow it, widen it or add topics from earlier questions.",
  "Keep every name, number and date exactly as the user wrote it.",
  "Do not answer the question, add facts, or change what is being asked.",
  "Reply with the rewritten question only.",
  "Examples. Earlier: 'What is the refund policy for laptops?' Latest: 'How long is the warranty?' -> 'How long is the warranty?' (it stands alone, so it is unchanged).",
  "Earlier: 'What is the refund policy for laptops?' Latest: 'and for phones?' -> 'What is the refund policy for phones?'.",
].join(" ");

export function createOpenAIRewriter(options: { apiKey: string; model: string; onUsage?: UsageMeter }): Rewriter {
  const client = new OpenAI({ apiKey: options.apiKey, maxRetries: 2, timeout: 30_000 });

  return async (earlierQuestions, latestQuestion) => {
    // A first question has nothing to resolve: no model call, no cost.
    if (earlierQuestions.length === 0) return latestQuestion;

    const earlier = earlierQuestions.slice(-MAX_EARLIER_QUESTIONS);
    const response = await client.responses.create({
      model: options.model,
      instructions: INSTRUCTIONS,
      input: [
        "Earlier questions, oldest first:",
        ...earlier.map((q, i) => `${i + 1}. ${q}`),
        "",
        "Latest question:",
        latestQuestion,
      ].join("\n"),
      // Don't keep this conversation on OpenAI's servers (the default is 30+ days).
      store: false,
      reasoning: { effort: "low" },
      max_output_tokens: 1000,
      // No `tools`: the model can't search the web or run anything.
    });
    options.onUsage?.({
      kind: "chat",
      inputTokens: response.usage?.input_tokens ?? 0,
      outputTokens: response.usage?.output_tokens ?? 0,
    });
    if (response.status !== "completed") throw new Error(`Model response was ${response.status}`);
    const rewritten = response.output_text.trim();
    if (rewritten === "") throw new Error("The model returned an empty rewrite");
    return rewritten.slice(0, 1000);
  };
}
