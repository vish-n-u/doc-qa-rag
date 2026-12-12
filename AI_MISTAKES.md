# AI mistakes

This app was built with an AI coding assistant (Claude). These are the real mistakes it made that were caught: what it did, how the mistake was caught, and the fix. Each entry says who or what caught it.

## 1. A message that stopped being true

- **What it did:** In Step 2, before the app could read scanned pages, it wrote the message "No readable text on page(s) N. They may be scanned, which can't be searched yet." Step 5 added AI reading of scanned pages, but the message was never updated. It was also a guess: the page in question was a deliberately blank page, not a scan.
- **How it was caught:** I saw the message while testing a 25-page edge-case PDF by hand, and knew scans were already being read.
- **Fix:** The message now says only what is true: the page has no text the app could read, it may be blank or an image it couldn't make out, and nothing on it is used for answers.
- **Lesson:** When a later step changes what the app can do, check the messages written in earlier steps.

## 2. A table rule that only worked for tiny tables

- **What it did:** In Step 4 it told the model to start every table quote at the table's heading row, so the quote would show the column names. In a long table the heading row is far from the answer, so the quote couldn't be word-for-word from one passage, and the quote check rejected every table answer.
- **How it was caught:** Real test questions about a two-page table in Step 5 all came back "not found" or partly unverified.
- **Fix:** Each table row is now stored with its column names ("Item: Monitors | Quarter: Q4 | Amount: 4,400"), so one row is a complete, checkable quote. The quote checks were not loosened.

## 3. Account deletion that would have failed

- **What it did:** In Step 4 it wrote a database trigger that deletes the questions and answers citing a document when that document is deleted. The trigger ran with the permissions of whoever was deleting. When Better Auth deletes an account, it uses the sign-in database role, which has no access to questions, so deleting any account with saved answers would have failed.
- **How it was caught:** The assistant found it while planning account deletion in Step 6, before it was ever hit.
- **Fix:** The trigger now runs as the table owner. A test deletes an account that has saved answers and checks every table is empty afterwards.

## 4. Claims that mixed in facts from elsewhere

- **What it did:** The drafting prompt let the model add context from another passage to a claim while quoting only one line. For example: "Marketing spent 198,250 as of 30 June 2026", quoting only the table row, which has no date. A real manual case: "the hotel limit is 150 EUR, except in Amsterdam", quoting only the 150 EUR line.
- **How it was caught:** The evaluation questions and the edge-case PDF. The checks did their job: these claims were removed, so the answers said less than they should have, never something false.
- **Fix:** The drafting prompt now says a claim may only say what its own quote says. Anything else becomes a separate claim with its own quote.

## 5. A meaning check that trusted section headings too much

- **What it did:** To help the meaning check, it started sending each quote's section heading along with the quote. The check then sometimes accepted facts that appeared only in the heading. It also marked some correct claims as unsupported on some runs and not on others.
- **How it was caught:** Rerunning the edge-case questions, and then running each claim-and-quote pair 8 times to measure how often the check passed it.
- **Fix:** The check is told that a heading may only name what the quote is about, never prove a fact, and that a draft or withdrawn text can't support a claim stated as current fact. It now runs at medium reasoning effort. In the final measurement, all 3 correct pairs passed 8 of 8 times, and all 9 made-up pairs failed 8 of 8 times.

## 6. A table mistaken for two columns

- **What it did:** The first version of two-column page reading looked for a clear vertical gap with text on both sides. On the edge-case manual's 200-row invoice table (columns Invoice, Supplier, Amount, Due date), it took the space between "Supplier" and "Amount" for that gap. It would have read all the invoice numbers and suppliers first, then all the amounts and dates, separating every amount from its invoice.
- **How it was caught:** The assistant ran the new code over every test PDF and the user's 144-page handbook to count pages it would treat as two columns, before anyone uploaded anything. Pages 7 to 11 of the manual came up, and those are the table.
- **Fix:** Each column must now read like ordinary text: lines with wide gaps inside them, as table rows have, rule a page out. A test with a four-column invoice table checks that it is left as rows. A rerun found no two-column pages in any of the one-column test files or the handbook.

