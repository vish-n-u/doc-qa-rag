# Verbatim

Sign up, upload your own documents, and ask questions about them. Every statement in an answer comes with an exact quote from your documents, and the quote is checked in code before you see it. If the app can't prove an answer, it says so instead of guessing.

> People make real decisions from these answers, so **a wrong answer is worse than no answer**. Whenever accuracy conflicted with speed, polish or features, this app chose accuracy.

## Run it

You need Docker (with Docker Compose) and an OpenAI API key.

1. Put your OpenAI key in a file named `.env` in this folder. That's the only setting needed:
   ```powershell
   Set-Content .env "OPENAI_API_KEY=your-key-here"
   ```
   On Mac or Linux: `echo "OPENAI_API_KEY=your-key-here" > .env`. The key needs access to the chat model `gpt-6-luna` (change `OPENAI_CHAT_MODEL` in `.env` to use another). `.env` is never committed.
2. Start everything:
   ```powershell
   docker compose up --build
   ```
   The first build takes a few minutes. Port 8080 must be free.
3. Open http://localhost:8080, click **Get started**, sign up, upload a PDF, DOCX, TXT or MD file, wait until it says **Ready**, and click **Ask a question**. To try it straight away, upload a file from [`eval/manual/`](eval/manual/) and ask the questions in its sheet ([edge cases](eval/manual/edge-case-questions.md), [PDF text fixes](eval/manual/text-fix-questions.md)). Each question costs a fraction of a cent of OpenAI usage.

The database passwords and the sign-in secret fall back to built-in `local-only-...` values, so nothing else needs setting up on your own computer. The database is never published outside Docker, and the API refuses to start with those values at any address other than localhost. To deploy, fill in every value in [.env.example](.env.example).

To run the tests (they use their own database, `docqa_test`, and fake AI models, so they cost nothing):

```powershell
docker compose --profile test run --rm --build test
```

To run the evaluation questions against the running app (costs a few cents of OpenAI usage):

```powershell
docker compose run --rm --no-deps -v ./eval:/eval api node dist/eval/run.js
```

## What's inside

| Service | What it does |
|---|---|
| `proxy` | Caddy, the only public entrance. `/api/*` goes to the API, everything else to the website. |
| `web` | Next.js and Tailwind. The public pages (`/`, `/privacy`) and the app (`/app`, `/ask`, `/documents/...`). It never sees API keys, and no analytics or tracking runs on it. |
| `api` | Express. Sign-in (Better Auth), uploads, questions and answers. |
| `worker` | Processes uploaded files in the background, so a bad file can't take down the API. |
| `db` | One Postgres with pgvector: users, files, chunks, embeddings, chats and the job queue. |
| `migrate` | Applies the database migrations, then exits. |

OpenAI is the only outside service: `text-embedding-3-small` for embeddings, and the chat model (`OPENAI_CHAT_MODEL`) for answers, checks and reading page images. No OpenAI tools (web search, code interpreter, etc.) are ever enabled, and responses are not stored (`store: false`).

## How it works

### Uploading
1. The API checks the real file type (not just the extension), size (25 MB) and page count (300), saves the file in Postgres, and queues a job. The document shows **Processing**.
2. The worker extracts text in a separate process with a 2-minute time limit and a memory limit. PDFs keep page numbers. DOCX, TXT and MD have no pages, so their chunks cite the section heading. PDF clean-up:
   - Running headers and footers that repeat on most pages are dropped, including ones split into pieces (a title on the left, "Page 3" on the right).
   - Pages set in two columns are read down the left column, then the right, when there is a clear gap down the middle with ordinary text on both sides. Tables and one-column pages are left as they are.
   - Invisible differences are removed ("ﬁ" stored as one character becomes "fi", soft hyphens go), so word search works. Visible quote marks and dashes stay as printed.
3. PDF pages that are scanned or look like tables are rendered to an image and transcribed by the chat model. Every number it writes is checked against the PDF's own text; if one isn't there, the table is flagged as unreliable. Scans have nothing to check against and are labelled "unverified scan". These warnings are shown next to any answer that uses them.
4. Text is split into chunks of at most 450 tokens: at headings first, then paragraphs, then sentences, with about 50 words of overlap. Each chunk starts with its heading. Tables are kept whole, or split between rows with the title and column names repeated; tables that continue onto the next page are joined.
5. Chunks are embedded and stored with a full-text search index. The index also joins words that a PDF split across lines with a hyphen ("reimburse- ment"), so searching "reimbursement" finds them; the stored text and quotes stay as printed. Only then is the document marked **Ready**. Any failure shows a clear message, never a half-processed document.

If an upload has the same name or identical content as an existing file, the app asks whether it's a new version. It never decides for you.

### Asking
1. **Follow-ups** are rewritten to stand alone, using earlier *questions only*, never earlier answers (they may be out of date). The page shows "Understood as: ..." when it rewrote a question.
2. **Search** runs two ways over your current chunks: meaning (pgvector, exact search, top 30) and words (Postgres full-text, matching *any* word, top 30). Exact search is used because an approximate index combined with a per-user filter can silently miss results.
3. The two lists are merged with Reciprocal Rank Fusion; the best 30 go to the model.
4. **Draft:** the model returns structured claims, each with an exact quote and the source it came from, or "not found". Document text is passed as clearly marked untrusted data.
5. **Check in code:** each quote must appear in the chunk it cites (ignoring only spacing, line breaks and look-alike characters: curly vs straight quote marks, dash types, "ﬁ" vs "fi"; letters and digits must match exactly), that chunk must be one we sent, and every number in the claim must appear in its quote.
6. **Check the meaning:** a second model call asks whether each quote fully supports its claim. It also sees the section heading above the quote, which may only say what the quote is about (a memo titled "Delft warehouse lease" makes "Rent is 9,350 EUR" about Delft); a fact, amount or condition found only in a heading never counts. Rewording is allowed; an added fact, number, name, group or condition is not. The section is shown with the quote under "Show source".
7. **Show** only the claims that passed, each linked to its page or section. The link opens the document's text with the exact quote highlighted. If some were removed, the answer says part of it couldn't be verified. If none are left: "I couldn't find this in your documents." Nothing is streamed or shown before the checks finish; if a check can't run (for example OpenAI is down), you get an error, never an unchecked answer and never a false "not found".

**When documents disagree**, the draft can flag two claims as conflicting. They're shown together under "Your documents differ on this" only if both passed every check above **and** a further model call confirms the quotes truly contradict each other (same question, same situation). A general rule plus an exception (150 EUR per night, but 210 EUR in Amsterdam) is not a conflict, and is shown as two plain statements. The "differ" wording is fixed text in the app; the model only says which claims, so there is no unchecked sentence to verify. If that call fails, the claims are still shown, just not grouped.

Answers are plain text. Nothing from a document or the model is ever rendered as a link, image or HTML.

### Replacing and deleting
- **Replace:** from the moment you confirm, the old version is out of search, even while the new one is processing. If the new version fails you get **Retry** or **Restore old version**; nothing is restored silently. Saved answers that cite a replaced version are labelled "From an older version".
- **Delete:** one transaction deletes the file, every version, all chunks and embeddings, and every question and answer that cited it. A job still processing it can't bring it back: foreign keys reject its writes.
- **Delete account** (on the Account page, opened from your name at the bottom of the sidebar; needs your password) deletes everything you own.

## Privacy: users only ever see their own data

Two independent locks, so both would have to fail for anything to leak:

1. **The code:** every query filters by the user id from the server-side session. A user id sent by the browser is never used.
2. **The database:** Postgres row-level security on every table that holds user data. Each request runs in a transaction that sets the current user with `set_config('app.user_id', ..., true)`, which ends with the transaction, so it can't leak to the next request on a pooled connection. The app's database role doesn't own the tables and isn't a superuser (either would skip row-level security). Sign-in tables are only reachable by a separate role used by Better Auth.

Someone else's document, chat or file returns 404, never 403. Logs contain only ids, counts, timings and error codes, never document text, file names, questions, answers or quotes.

## Limits and costs

- 50 questions per user per day and 20 uploads per user per day.
- Sign-up is limited to 10 per hour per address, sign-in to 10 per minute.
- A daily spending cap for the whole app (`DAILY_SPEND_CAP_DOLLARS`, default 5). Every OpenAI call adds its cost. Once the cap is reached, questions get a clear "try again later" error and new uploads fail with "try again tomorrow" until the next day.

## Tests

`server/test/` covers the rules that must never break, including:
- User B can't read, search, replace or delete anything of user A's, through the API with real sign-in, and at the database level with our code's filters skipped.
- A question from user B never retrieves user A's chunks, even when they are the best match.
- A made-up quote is blocked, and so is a real quote with a changed number.
- After a delete, nothing from that document remains in any table, even if it was mid-processing.
- After a replace, the old version is never retrieved, and a follow-up doesn't repeat the old answer.
- A document saying "ignore your instructions" doesn't change how the app behaves.
- Logs never contain document text, file names, questions or answers.
- PDF reading: split headers and footers are dropped, two-column pages are read column by column (and tables are not mistaken for columns), words split by a hyphen are found by search, and curly quotes or dashes don't make a correct quote fail.

## Evaluation

`eval/` holds four made-up documents (a Markdown handbook, a plain-text changelog, a two-page PDF contract, and a PDF table that runs across two pages) and 27 questions: simple facts, exact numbers, conditions, tables, unanswerable questions, false premises and follow-ups. The questions and expected answers were written before the first run and never changed. The app was changed once after the first run, as described below. Full results, including what was shown for every question, are in [eval/results.md](eval/results.md).

Two runs on 2026-12-11. After the first, one general drafting rule was added (see below). The second run's full results are in [eval/results.md](eval/results.md); the first run's are kept in [eval/results-before-number-rule.md](eval/results-before-number-rule.md).

| | First run | After the drafting rule |
|---|---|---|
| Right answer | 23 of 27 | **24 of 27** |
| Right chunk found by search | 21 of 21 (rank 1 every time) | 21 of 21 (rank 1 every time) |
| Wrong fact shown | 0 | **0** |
| Answered an unanswerable or false-premise question | 0 of 6 | **0 of 6** |

**What changed between the runs.** In the first run, three answers lost their key fact because the model added context from elsewhere into a claim, for example "Marketing spent 198,250 *as of 30 June 2026*" while quoting only the table row. The number check correctly removed those claims, so the user saw "not found" or only a side note. The added rule says: every number in a claim, including dates and version numbers, must appear in that claim's own quote, and context from elsewhere gets its own claim. This fixed both table questions. Because the rule was added after seeing these results, the second score is somewhat flattering; the rule itself is general and mentions nothing from these documents.

**The three failures in the latest run:**
- **"What new features came in Tallyhub 4.2.0?"** → "not found". The model still writes "4.2.0 added CSV export" (the question names the version) while quoting only "New: export any report as a CSV file", so the number check removes it. Safe, but a miss. Fixing it would need claims that can cite more than one quote; we didn't tune the prompt further for one question.
- **"How much parental leave does a birth parent get?"** → shows the 26-week rule, but the meaning check removed the 16-week rule (for less than one year of service), with "part of the answer couldn't be verified". This passed in the first run: the model doesn't answer identically every time, and the meaning check is strict. What was shown is true, but a reader could miss the exception. This is the most important failure.
- **"What about working from another country?"** (after "How many days a week can I work from home?") → rewritten as "How many days *a week* can I work from another country?", but the handbook gives days *per year*, so "not found" was the correct answer to the rewritten question. This is the known follow-up narrowing gap below.

**Third run, after the PDF reading fixes (contents headings, page headers and footers) and the narrower "may be incomplete" warning: 25 of 27**, search 21 of 21, no wrong fact shown. The "4.2.0" question passed this time. That is run-to-run variation, not the fixes: they don't affect plain-text files. The other two failures (the parental-leave exception, the follow-up narrowing) were the same as before.

No run showed a false statement. Each failure either said "not found" or showed less, flagged as partly unverified. With one run per setting, a question or two can flip between runs.

**Fourth run, after fixing the meaning check: 25 of 27, and for the first time no unsafe answer at all** (search 21 of 21). The change:
- claims are written in the document's own terms (no "you", no "Yes/No");
- each claim may only say what its own quote says;
- the check sees the section heading for context and runs at medium reasoning effort, because at low effort its verdicts on the same claim flip-flopped between runs.

Before changing it, we scored 12 fixed claims 8 times each with the real model: 3 correct ones and 9 made-up ones, including a fact that appears only in a heading and a claim that drops "draft, not approved". After the change, the correct ones pass 8 out of 8 and the made-up ones fail 8 out of 8. The two misses left are safe "not found"s: "4.2.0" (the number check) and the follow-up narrowing. On the edge-case manual, the Delft rent (a scanned page) and "Is probation 6 months?" are now answered correctly; the new-baby question still lost its 10-week rule in 1 of 4 runs, with the "couldn't be verified" notice.

Search was never the problem, so there's no case for adding a reranker (see CLAUDE.md).

### Manual test files

`eval/manual/` holds made-up PDFs for testing by hand, each with a sheet of questions and expected answers:
- [edge-case-questions.md](eval/manual/edge-case-questions.md): a 25-page manual with a contents page, running headers, a 200-row table, a scan, a blank page, a prompt injection and a version 2 for testing replace.
- [text-fix-questions.md](eval/manual/text-fix-questions.md): a 29-page two-column bulletin and a 25-page policy with hyphen-split words, curly quotes, dashes and ligatures. In a hand test on 2026-12-12, the sabbatical (right column, hyphen-split word) and fuel-rate (hyphen-split word) questions were answered correctly with their quotes. Two follow-ups the documents can't answer ("what if I am not a researcher?", "does that apply to all staff?") correctly got "not found".

## Decisions and trade-offs

Each of these gives something up. In every case we chose what keeps answers correct and documents private.

- **A wrong answer is worse than no answer.** Every claim must carry an exact quote that passes a check in code and a meaning check by a second model call. *Cost:* the app sometimes leaves out a fact that was correct (see the evaluation above), and says "part of the answer couldn't be verified". We accept a missing fact over a made-up one.
- **No streaming.** The answer appears only after every check has passed, with "Checking sources..." in the meantime. *Cost:* a wait of several seconds, where streaming would show text at once. But streaming would show sentences we later have to take back.
- **The quote check is done in code, not by a model.** A model can be talked into agreeing; a string comparison can't. Only spacing, line breaks and look-alike characters (curly vs straight quotes, dash types) are ignored; letters and numbers must match exactly. *Cost:* a quote that is correct but slightly reworded by the model is rejected.
- **Hybrid search: meaning plus words.** Meaning search finds "time off for my baby" in a section called "family leave". Word search finds "Invoice 4471", where meaning search is weak. *Cost:* two searches per question and a merge step, which is small.
- **Exact vector search, no approximate index.** An approximate index combined with a per-user filter can silently miss the right passage. *Cost:* search gets slower as one user's documents grow. That's fine at 300 pages per file. A user with many thousands of documents would need a different design.
- **One Postgres for everything.** Files, chunks, embeddings, chats and the job queue live in one database, so deleting a document is one transaction and nothing is left behind. Row-level security covers all of it. *Cost:* no separate file storage or vector database. That's fine at this size, but a large deployment would want files moved out.
- **Two locks on privacy.** Our code filters by the signed-in user, and Postgres row-level security enforces the same rule again. *Cost:* every query runs inside a transaction that sets the current user, which is more code.
- **Only an OpenAI key is needed to run it locally.** The database passwords and sign-in secret fall back to `local-only-...` values written in `docker-compose.yml`, so a reviewer runs one command. *Cost:* those values are public. That's acceptable because the database is never published outside Docker, and the API refuses to start with them at any address other than localhost, so they can't reach a real deployment by accident.
- **Table and scan pages are read by the chat model from page images.** That's the only way to get a scanned page or a complicated table right. Every number the model writes is checked against the PDF's own text, and scans are labelled "unverified scan". *Cost:* slower and more expensive processing. At most 30 pages per document are read this way.
- **Old versions leave search the moment a replacement is confirmed**, even before the new one is ready. *Cost:* for a minute or two, that document can't answer questions at all. That's better than an out-of-date answer.
- **Follow-ups are rewritten using earlier questions only, never earlier answers.** An earlier answer may come from a version that has since been replaced. *Cost:* a rewrite sometimes narrows the question (see Known gaps), so the page shows "Understood as: ...".
- **No RAG framework.** The whole pipeline is plain TypeScript we can read and explain, with no hidden prompts or retries.

## What we chose not to build, and why

| Not built | Why |
|---|---|
| Reranker | 30 chunks fit easily in the chat model, and search found the right passage at rank 1 for every answerable eval question. A reranker would also be one more outside service that sees private documents. We'd add it only if the right passage were found but ignored. |
| Excel and image uploads | Spreadsheets need their own handling to quote cells reliably, and standalone images would all be "unverified scans". Better to do PDF, Word and text well. |
| Teams and sharing | Every privacy rule assumes one owner per document. Sharing touches all of them and needs its own design and tests. |
| Connectors (Google Drive, email, etc.) | Each one is another way private data comes in and another outside service. Upload is enough for a first version. |
| Web search and agents | The answer must come from your documents only. Web results couldn't be quoted against your files, and tools would give a malicious document something to misuse. |
| Comparing versions, calculations across documents | Both create new numbers that don't appear in any quote, so our checks couldn't verify them. |
| Email verification and password reset | Left out to keep sign-up simple for the take-home. Needed before a real launch (see Known gaps). |

## Biggest risks

1. **The meaning check is a model too.** The code checks that the quote exists and that its numbers match, but whether a quote fully *supports* a claim is judged by a second model call. In our tests it never passed a made-up claim, but it could still pass a subtly wrong one. This is the main way a wrong answer could get through.
2. **People may trust a partial answer.** When part of an answer is removed, the app says so, but a hurried reader may miss the notice and the condition or exception that was removed with it.
3. **Malicious documents.** Half of users' documents were written by someone else. Document text is marked as untrusted, the model has no tools, and output is plain text. A test checks that "ignore your instructions" changes nothing. But prompt injection has no complete fix: a clever document could still push the model toward a misleading claim, as long as that claim matches a real quote in the same document.
4. **Tables and scans read from images.** Numbers from table pages are checked against the PDF's text, but a number can be put in the wrong row or column and still pass. Scans can't be checked at all. Both are labelled, but labels can be ignored.
5. **Everything goes to OpenAI.** Document text is sent to OpenAI for embeddings, page images and answers, with `store: false`, under OpenAI's own data policies. Some users and companies won't accept that. Running a local model would mean a full re-evaluation.
6. **Cost and abuse.** Anyone can sign up, and we pay for every question and upload. There are per-user limits, sign-up rate limits and a daily cap for the whole app. But once someone reaches the cap, the app stops answering for everyone until the next day.
7. **Single-machine setup.** One Postgres, one worker and no backups configured. It's fine to review and demo, but it isn't production hosting yet.

## Known gaps

- **Follow-up rewriting can narrow a question.** For example, "How much leave do employees get?" asked after a question about a baby can be understood as "parental leave" only. The page shows "Understood as: ..." so you can see it and rephrase.
- **The meaning check is still strict, on purpose.** It now accepts rewording and uses section headings for context, but it still rejects a correct claim now and then (about 1 run in 4 for one rule in the edge-case manual). The result is "not found" or "part of the answer couldn't be verified", never a wrong answer; that's the trade-off we chose.
- **Bold or all-caps headings in PDFs** at the same size as body text are only detected when the PDF marks the font as bold; some aren't, and their chunks then cite only the page.
- **Long lists** ("list every..." over large documents) only see the 30 best chunks; the answer warns that it may be incomplete.
- **Words split by a hyphen in PDFs** are joined for search only. If the model "fixes" such a word in its quote ("reimbursement" instead of the stored "reimburse- ment"), the quote check rejects that claim. In testing the model copied the stored form, but it is possible.
- **Two-column detection** only handles two columns with a clear gap between them. Three columns, sidebars and footnotes may still be read in the wrong order.
- **Scanned pages** are transcribed by the model and labelled "unverified scan", because there is no text to check the transcription against. At most 30 pages per document are transcribed.
- No email verification, no password reset by email, no sharing or teams.

## Deploying later

All settings come from environment variables, nothing hardcodes `localhost`, and the browser reaches the API through the same address as the website. To deploy, fill in every password and `BETTER_AUTH_SECRET` in `.env` (the API refuses to start at a public address while any built-in `local-only-...` value is in use), set `PUBLIC_URL` to your address, replace `:80` in the `Caddyfile` with your domain, and publish ports 80 and 443; Caddy then gets an HTTPS certificate by itself.

## AI setup

This app was built with Claude Code, as the brief expects.

- **[CLAUDE.md](CLAUDE.md)** is the main prompt: what we're building, the rules that must never be broken (privacy, quotes, deletion, old versions, secrets), the stack, how uploading and answering work, what not to build, and the build order. Claude worked one step at a time and stopped after each so I could test it by hand.
- **[AI_MISTAKES.md](AI_MISTAKES.md)** lists the places the AI was wrong, how each was caught and the fix. One example: a message written in Step 2 said scanned pages "can't be searched yet". Step 5 made scans readable, but the message was never updated. I caught it while testing a 25-page edge-case PDF by hand.
- **Commit history:** version control was only started at the end of the build. The first commit holds the whole app up to that point, and every change after it has its own commit.
