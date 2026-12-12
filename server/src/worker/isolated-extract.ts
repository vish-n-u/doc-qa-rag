// Starts extract-child.js in a separate process with a time limit and a memory limit.
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ProcessingError, type Extracted, type FailureReason, type FileType } from "../ingest/types.js";

const CHILD_PATH = fileURLToPath(new URL("./extract-child.js", import.meta.url));
const TIME_LIMIT_MS = 2 * 60 * 1000;
const MEMORY_LIMIT_MB = 768;

type ChildReply = { ok: true; result: Extracted } | { ok: false; reason: FailureReason };

export function extractInChildProcess(fileType: FileType, bytes: Uint8Array): Promise<Extracted> {
  return new Promise((resolve, reject) => {
    const child = fork(CHILD_PATH, [], {
      // "advanced" lets us send the file bytes directly instead of as JSON.
      serialization: "advanced",
      execArgv: [`--max-old-space-size=${MEMORY_LIMIT_MB}`],
      // The child's output is discarded so nothing from a document can reach the logs.
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });

    let settled = false;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null) child.kill("SIGKILL");
      outcome();
    };

    const timer = setTimeout(() => finish(() => reject(new ProcessingError("timeout"))), TIME_LIMIT_MS);

    child.once("message", (reply: ChildReply) => {
      finish(() => (reply.ok ? resolve(reply.result) : reject(new ProcessingError(reply.reason))));
    });
    // Crashed (e.g. ran out of memory) without replying.
    child.once("exit", () => finish(() => reject(new ProcessingError("unreadable"))));
    child.once("error", () => finish(() => reject(new ProcessingError("unreadable"))));

    child.send({ fileType, bytes });
  });
}
