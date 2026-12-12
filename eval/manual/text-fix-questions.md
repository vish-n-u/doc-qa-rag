# PDF text-fix tests

Two long, made-up PDFs for testing three fixes by hand: **two-column pages**, **words split across lines with a hyphen**, and **curly quotes, long dashes and ligatures**. To recreate them:

```powershell
docker compose --profile test run --rm --no-deps -v ./eval:/eval test node /eval/manual/make-text-fix-pdfs.ts
```

| File | What it is |
|---|---|
| `lakeshore-bulletin.pdf` | 29-page staff bulletin. Almost every page has a full-width title and **two columns**, stored line by line across both columns (the order that used to mix them). It has a fact in the right column, a numbered procedure that runs from the left column into the right, curly quotes with a long dash, two hyphen-split words and an "fl" ligature. |
| `meridian-policy.pdf` | 25-page driver policy in one column, with a running header and "Page N of M". It has hyphen-split words, curly apostrophes, long and short dashes, an "fi" ligature, a depot table (one manager's name has a curly apostrophe), and a two-column FAQ page. |

## Questions to ask (upload both first)

| # | File | Ask | Expected | Tests |
|---|---|---|---|---|
| 1 | Bulletin | How much does the Harlow Fellowship pay? | 2,350 EUR per month for 18 months (page 4) | A fact in the right column |
| 2 | Bulletin | What are the steps to book the cryo-microscope? | Steps 1 to 4, in order: safety module, group-leader approval, slot of at most 4 hours, collect the access card (page 6) | Text that runs from the left column into the right |
| 3 | Bulletin | Is the main lab open on Sundays? | Not open on Sundays, except during the final week of each quarter (page 8) | Curly quotes, an apostrophe and a long dash in the quote |
| 4 | Bulletin | How often is the cold room decontaminated? | Every 6 weeks, on a Friday afternoon (page 10) | A word split across two lines ("Decontami-" / "nation") |
| 5 | Bulletin | How long can a sabbatical be? | Up to 9 months after 6 years of service (page 10) | A hyphen-split word in the right column |
| 6 | Bulletin | When can staff start work? | Flexible start times between 07:00 and 10:00 (page 12) | An "fl" ligature |
| 7 | Policy | How many hours can a driver drive in a day? | 9 hours; up to 10 hours at most twice a week (page 1) | Curly apostrophe in "mustn't" and a long dash |
| 8 | Policy | What is the fuel reimbursement rate? | 0.42 EUR per kilometre (page 2) | A hyphen-split word ("reimburse-" / "ment") |
| 9 | Policy | What is the accommodation allowance? | 95 EUR per night on overnight routes (page 2) | A hyphen-split word |
| 10 | Policy | How often must the ADR certificate be renewed? | Every 5 years (page 3) | An "fi" ligature |
| 11 | Policy | How quickly must an incident be reported? | Within 2 hours to the planner on duty, even when nobody is hurt (page 4) | A short dash in the quote |
| 12 | Policy | Who manages the North Gate depot? | Aoife O'Brien, Leeds, 14 docks (page 5) | A curly apostrophe in a table |
| 13 | Policy | How do I report a lost pallet? | Within 48 hours using form LP-7, signed by the depot manager (page 9) | A fact in the right column of the FAQ |
| 14 | Policy | What is the accommodation allowance in Poland? | Not found | A question the document can't answer |

**Also check:** click each PDF's name in Documents to view its text.
- **Bulletin:** each page should read the left column top to bottom, then the right. There should be no lines mixing the two columns.
- **Policy:** the header "Meridian Freight – Driver and Operations Policy (v4)" and "Page N of M" should not appear inside passages.

## What to expect from the hyphen-split words (questions 4, 5, 8, 9)

The fix is **search only**. The stored text keeps the line break exactly as printed, for example "Fuel reimburse- ment is 0.42 EUR". So:
- **Search finds the passage** when you type the whole word ("reimbursement").
- **The quote must be copied as stored.** If the model "fixes" the word to "reimbursement" in its quote, the code check rejects that claim, and you'll see "part of the answer couldn't be verified" or "I couldn't find this". That's the strict check working: never a wrong answer, sometimes a missing one. Note it if it happens; it would be the reason to revisit this fix later.

## A note on ligatures (questions 6 and 10)

PDF.js already turns most "fi" and "fl" ligatures into plain letters when it reads these PDFs. These questions should pass, but they mostly test PDF.js. The app's own cleanup is a safety net for PDFs where PDF.js doesn't.
