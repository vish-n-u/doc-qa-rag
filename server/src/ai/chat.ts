// The chat-model calls that read document text: the draft, the meaning check
// and the conflict check. All of them:
//   - send no `tools`, so the model cannot browse, run code or call anything
//   - use `store: false`, so OpenAI does not keep the conversation
//   - must reply in a strict JSON shape, which is parsed and validated again here
import OpenAI from "openai";
import { z } from "zod";
import type { ConflictChecker, Draft, Drafter, SupportChecker } from "../answer/answer.js";
import {
  CONFLICT_INSTRUCTIONS,
  CONFLICT_SCHEMA,
  conflictInput,
  DRAFT_INSTRUCTIONS,
  DRAFT_SCHEMA,
  draftInput,
  SUPPORT_INSTRUCTIONS,
  SUPPORT_SCHEMA,
  supportInput,
} from "../answer/prompts.js";
import type { UsageMeter } from "./spend.js";

const draftShape = z.object({
  status: z.enum(["answered", "not_found"]),
  claims: z.array(z.object({ claim: z.string(), quote: z.string(), source: z.string() })),
  conflicts: z.array(z.object({ first: z.number().int(), second: z.number().int() })),
});
const conflictShape = z.object({
  verdicts: z.array(z.object({ index: z.number().int(), contradicts: z.boolean() })),
});
const supportShape = z.object({
  verdicts: z.array(z.object({ index: z.number().int(), supported: z.boolean() })),
});

export function createOpenAIAnswerModels(options: {
  apiKey: string;
  model: string;
  onUsage?: UsageMeter;
  // Only for tests, which point this at a fake server.
  baseURL?: string;
}): {
  draft: Drafter;
  checkSupport: SupportChecker;
  checkConflicts: ConflictChecker;
} {
  const client = new OpenAI({
    apiKey: options.apiKey,
    maxRetries: 2,
    timeout: 90_000,
    ...(options.baseURL ? { baseURL: options.baseURL } : {}),
  });

  async function jsonCall<T>(call: {
    instructions: string;
    input: string;
    name: string;
    schema: Record<string, unknown>;
    shape: z.ZodType<T>;
    effort: "low" | "medium";
  }): Promise<T> {
    const response = await client.responses.create({
      model: options.model,
      instructions: call.instructions,
      input: call.input,
      store: false,
      reasoning: { effort: call.effort },
      // Includes the model's hidden reasoning, so it is generous.
      max_output_tokens: 16_000,
      text: { format: { type: "json_schema", name: call.name, schema: call.schema, strict: true } },
    });
    options.onUsage?.({
      kind: "chat",
      inputTokens: response.usage?.input_tokens ?? 0,
      outputTokens: response.usage?.output_tokens ?? 0,
    });
    // A cut-off or refused reply is an error, never a partial answer.
    if (response.status !== "completed") throw new Error(`Model response was ${response.status}`);
    return call.shape.parse(JSON.parse(response.output_text));
  }

  return {
    draft: (question, sources): Promise<Draft> =>
      jsonCall({
        instructions: DRAFT_INSTRUCTIONS,
        input: draftInput(question, sources),
        name: "draft_answer",
        schema: DRAFT_SCHEMA,
        shape: draftShape,
        effort: "medium",
      }),

    checkSupport: async (items) => {
      const result = await jsonCall({
        instructions: SUPPORT_INSTRUCTIONS,
        input: supportInput(items),
        name: "support_verdicts",
        schema: SUPPORT_SCHEMA,
        shape: supportShape,
        // Medium: at low effort the verdicts on borderline claims flip-flopped
        // between runs (measured with repeated checks of the same claims).
        effort: "medium",
      });
      // An item with no verdict, or a disputed one, counts as unsupported.
      return items.map((_, i) => {
        const forItem = result.verdicts.filter((v) => v.index === i);
        return forItem.length > 0 && forItem.every((v) => v.supported);
      });
    },

    checkConflicts: async (pairs) => {
      const result = await jsonCall({
        instructions: CONFLICT_INSTRUCTIONS,
        input: conflictInput(pairs),
        name: "conflict_verdicts",
        schema: CONFLICT_SCHEMA,
        shape: conflictShape,
        effort: "low",
      });
      // A missing or disputed verdict means "not a conflict": the claims are
      // then shown plainly, which is never wrong.
      return pairs.map((_, i) => {
        const forPair = result.verdicts.filter((v) => v.index === i);
        return forPair.length > 0 && forPair.every((v) => v.contradicts);
      });
    },
  };
}
