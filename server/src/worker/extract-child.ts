// Runs in its own short-lived process, started by isolated-extract.ts.
// If a malicious or broken file makes the parser hang or eat memory, only this
// process dies; the worker itself keeps running.
import { extractDocument } from "../ingest/extract.js";
import { ProcessingError, type FileType } from "../ingest/types.js";

type Request = { fileType: FileType; bytes: Uint8Array };

// Disconnects only once the reply has been fully handed over. Replies with page
// pictures are large, and disconnecting straight after send() can lose them.
function reply(message: unknown) {
  process.send?.(message, undefined, {}, () => process.disconnect());
}

process.once("message", (message: Request) => {
  extractDocument(message.fileType, message.bytes)
    .then((result) => reply({ ok: true, result }))
    .catch((err: unknown) => {
      // Only a reason code goes back, never error text (it could quote the document).
      const reason = err instanceof ProcessingError ? err.reason : "unreadable";
      reply({ ok: false, reason });
    });
});
