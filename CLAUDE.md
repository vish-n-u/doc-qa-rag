# CLAUDE.md

## What we are building
A web app where anyone can sign up, upload their own documents and ask questions about them, using retrieval-augmented generation (RAG). It is a 48-hour take-home, so build the smallest version we would actually ship.

People make real decisions from these answers. **A wrong answer is worse than no answer.** When accuracy conflicts with speed, polish or features, choose accuracy.

## How to work with me
- I am new to RAG. Before each step, tell me in plain words what you will build and why, in five sentences or fewer.
- Build one step from "Build order" at a time. Then stop, tell me how to test it by hand, and wait for my go-ahead.
- Ask before adding a dependency, an external service, or a feature not listed here.
- Use TypeScript in strict mode. Prefer boring, readable code that I can explain in a video.
- Do not use a ready-made "chat with your docs" product, template or RAG framework.
- Suggest a commit after each working piece, with a message saying what changed and why. Never commit a broken build.
- If you are unsure how a library or API works, check its current documentation. Do not guess.
- Never weaken, skip or delete a test to make it pass.
- When you get something wrong and I catch it, remind me to add it to `AI_MISTAKES.md`: what you did, how it was caught, and the fix. Record real mistakes only.

## Rules that must never be broken

### 1. Users only ever see their own data
- Every query for user data filters by the `user_id` from the server session. Never accept a user ID from the browser.
- Enforce it a second time with Postgres row-level security. The app's database role must not own the tables or be a superuser, because those bypass it. Set the current user per transaction so it cannot leak through the connection pool.
- The background worker follows the same rule.
- Someone else's document, page, chat or file returns 404, never 403.
- Logs and errors may contain IDs, counts and timings. They must never contain document text, file names, questions, answers or quotes.

### 2. Documents are data, never instructions
- Assume any document may be malicious. In prompts, mark document text clearly as untrusted.
- The model that reads documents gets no tools, web access or secrets. OpenAI offers built-in tools (web search, code interpreter and others); never enable any of them.
- Show answers as plain text. Do not render links, images or HTML that come from the model or from documents.
- Attribute what a document says: every claim's source (file name and page) is one click away under "Show source". If documents disagree, show both sides, each with its file name visible.

### 3. No answer without checked proof
- Every claim needs an exact quote and the chunk it came from.
- Claims that fail the checks in "Asking a question" are never shown.
- Never stream or display an unchecked answer. Show progress instead, such as "Checking sources...".
- If a check cannot run (for example, the API is down), show an error. Do not show the unchecked answer, and do not say "not found".

### 4. Deleted means gone
- One transaction deletes the file, all its versions, its chunks and embeddings, and every question-and-answer pair that cited it.
- A processing job that is still running must not bring back a deleted document. Foreign keys must reject its writes.
- Deleting an account deletes everything belonging to it.

### 5. Old versions never answer
- Search reads current versions only.
- From the moment the user confirms a replacement, the old version is out of search, even while the new one is processing.
- If the new version fails to process, offer "retry" or "restore the old version". Never restore it silently.
- Label existing answers that cite a replaced version as "from an older version".

### 6. Secrets stay out of the repo
- Keys live in environment variables. Commit `.env.example` with empty values and never commit `.env`.
- Keys are never sent to the browser.

## Stack
- **Frontend:** Next.js and Tailwind CSS
- **Backend:** Express API, plus a separate background worker for processing documents
- **Database:** one Postgres with pgvector. It holds users, original files, chunks, embeddings, chats and the job queue, so a delete is one transaction.
- **AI provider:** OpenAI for both embeddings and chat. `OPENAI_API_KEY`, `OPENAI_EMBEDDING_MODEL` and `OPENAI_CHAT_MODEL` live in environment variables. Check OpenAI's current docs before writing code that calls them.
  - Document text is sent to OpenAI for embeddings, page images and answers. No other outside service may see document text.
- **Embeddings:** `text-embedding-3-small` (1536 dimensions, input limit about 8,192 tokens). The vector column size must match the model. Changing the embedding model means re-embedding every chunk, never mixing models.
- **Chat model:** `gpt-6-luna`. It also reads page images for step 3 of "Uploading a document".
- **Sign-in:** Better Auth with email and password, with hashed passwords and secure, HTTP-only session cookies. No email verification for now. Do not write our own password handling.
- **Proxy:** Caddy is the only public entrance. It sends `/api/*` to Express and everything else to Next.js, and records the visitor's real IP address.
- **Running it:** Reviewers run the app locally with `docker compose up`, which starts everything. There is no live URL for now, but keep it easy to deploy later: all settings come from environment variables, nothing hardcodes `localhost`, and the browser reaches the API through the same domain as the website.

## How it works

### Uploading a document
Accept PDF, DOCX, TXT and MD, up to 25 MB and 300 pages. Check the real file type, not just the extension. Process files in the worker with a timeout, so a bad file cannot take down the API.

1. Save the file and show "Processing".
2. Extract text page by page, keeping page numbers. DOCX, TXT and MD files have no pages, so their chunks cite the section heading instead.
3. For pages that are scanned or appear to contain tables, send a page image to the chat model and have it write out the text and tables.
   - Check that every number it wrote also appears in the PDF's own text. If one does not, flag the table as unreliable.
   - Scans have no text to check against, so label them "unverified scan".
4. Split into chunks:
   - At most 450 tokens, including the heading. Small chunks keep search precise and quotes easy to check.
   - Cut at headings first, then paragraphs, then sentences.
   - When a long section is split, overlap by about 50 words.
   - Start each chunk with its section heading.
   - Keep tables whole. If one is too big, split between rows and repeat the title and column headings.
5. Store each chunk as one row: `id`, `user_id`, `document_id`, page range, text, embedding, word-search index, and flags such as "unverified scan".
6. Mark the document ready. If any step fails, say so clearly. Never show a half-processed document as ready.

If a new upload looks like an existing file, ask whether it is a new version. Never decide that for the user.

### Asking a question
1. **Understand follow-ups.** Rewrite the question to stand alone, using earlier *user questions only*. Never pass in earlier answers, because they may be out of date.
2. **Search two ways at the same time**, over the user's current chunks:
   - Meaning search with pgvector, top 30. Use exact search. An approximate index combined with a user filter can silently miss results.
   - Word search with Postgres full-text search, top 30. Match *any* of the words, not all of them.
3. **Merge** the lists with Reciprocal Rank Fusion and keep the best 30.
4. **Draft.** The chat model returns structured claims, each with an exact quote and chunk ID, or "not found". Tell it:
   - Use only these chunks.
   - If the exact number, name or date asked about is not there, say "not found". Never substitute a similar one.
   - Include conditions and exceptions that affect the answer.
5. **Check in code.**
   - The quote must appear in the chunk it cites, and that chunk must be one we sent.
   - Ignore differences in spacing and line breaks only. Never allow a near match on numbers.
   - Every number in a claim must appear in its quote.
6. **Check the meaning.** A second model call asks whether the quote fully supports the claim.
7. **Show** the claims that passed, each linked to its page. If some were removed, say part of the answer could not be verified. If none are left, say "I couldn't find this in your documents."

Small documents can be sent in full. For "list every..." or "how many..." questions over large documents, warn that the list may be incomplete.

### Limits
- 50 questions per user per day, rate limits on sign-up and upload, and a daily spending cap for the whole app. Anyone can sign up, and we pay for every question.

## What we are not building
Reranker, Excel or image uploads, teams, sharing, connectors, web search, agents, version comparison, calculations across documents.

We are skipping the reranker because 30 chunks fit easily in the chat model, and it would add a service that sees private documents. Add it only if test questions show the right chunk is found but ignored.

## Build order
| Step | Build | Done when |
|---|---|---|
| 1 | Skeleton | `docker compose up` starts everything, and I can sign up and log in |
| 2 | Upload | A PDF becomes chunks with correct page numbers |
| 3 | Search and chat | Both "Invoice 4471" and "time off for my baby" find the right chunk |
| 4 | Trust | A made-up quote is blocked, and an unanswerable question gets "not found" |
| 5 | Tables and scans | Questions about a table spanning two pages are answered correctly |
| 6 | Control | Replace and delete work, including during processing |
| 7 | Privacy | A second account gets 404 for everything the first account owns |
| 8 | Finish | Test questions run, README written, a fresh `docker compose up` works from a clean clone |

Include `user_id` filters and row-level security from step 1. Step 7 is where we attack them, not where we add them.

If we run out of time, cut in this order: DOCX, then near-duplicate upload detection. Never cut quote checks, deletion or privacy.

## Tests that must exist
- User B cannot read, search, replace or delete anything belonging to User A.
- A question to User B never retrieves User A's chunks, even when they are the best match.
- A made-up quote is blocked. So is a real quote with a changed number.
- After a delete, nothing from that document remains in any table, even if it was mid-processing.
- After a replace, the old version is never retrieved, and a follow-up question does not repeat the old answer.
- A document saying "ignore your instructions" does not change how the app behaves.

Also keep about 25 questions in `eval/`: simple facts, tables, unanswerable questions, false premises, exact numbers, and follow-ups. Record for each whether the right chunk was found and whether the answer was right. Report failures honestly in the README, and never tune the app to specific test documents.
