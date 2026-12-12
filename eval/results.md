# Evaluation results

Run on 2026-12-11 with `node dist/eval/run.js`. Generated file; see README for how to read it.

- Right answer: **25 of 27**
- Right chunk found by search (answerable questions only): **21 of 21**
- Said "not found" when an answer existed (safe failure): 2
- Showed an incomplete or wrong answer (unsafe): 0
- Answered a question that has no answer (unsafe): 0
- Errors: 0

| # | Kind | Question | Understood as | Chunk found (rank) | Outcome | What was shown |
|---|---|---|---|---|---|---|
| 1 | simple fact | How many days of annual leave do employees get? |  | yes (1) | right | Every employee gets 25 days of annual leave per year, plus public holidays. [employee-handbook.md] |
| 2 | simple fact | What are the core working hours? |  | yes (1) | right | Core hours are 10:00 to 15:00, Monday to Friday. [employee-handbook.md] |
| 3 | simple fact | When does the supply agreement start? |  | yes (1) | right | The supply agreement starts on 1 February 2026. [supply-agreement.pdf] |
| 4 | simple fact | What new features came in Tallyhub 4.2.0? |  | yes (1) | **missed: said not found** | (not_found) |
| 5 | simple fact | Which country's law governs the supply agreement? |  | yes (1) | right | The supply agreement is governed by the laws of Norway. [supply-agreement.pdf] |
| 6 | exact number | What is the liability cap in the supply agreement? |  | yes (1) | right | Each party’s total liability under the agreement is capped at 250,000 euros. [supply-agreement.pdf]; The cap does not apply to losses caused by gross negligence or fraud. [supply-agreement.pdf] |
| 7 | exact number | What interest is charged on late payments under the supply agreement? |  | yes (1) | right | Late payments carry interest of 1.5% per month on the unpaid amount. [supply-agreement.pdf] |
| 8 | exact number | How long do password reset links stay valid now? |  | yes (1) | right | Password reset links expire after 1 hour. [release-notes.txt] |
| 9 | exact number | What is the daily meal allowance when travelling for work? |  | yes (1) | right | Meals are covered up to 45 euros per day when travelling for work. [employee-handbook.md]; Alcohol is never reimbursed. [employee-handbook.md] |
| 10 | conditions | How much parental leave does a birth parent get? |  | yes (1) | right | A birth parent with at least one year of service gets 26 weeks of parental leave at full pay. [employee-handbook.md]; A birth parent with less than one year of service gets 16 weeks at full pay. [employee-handbook.md] |
| 11 | conditions | Can I carry unused annual leave over to next year? |  | yes (1) | right | Employees can carry over up to 5 unused days into the next year. [employee-handbook.md]; Carried-over days must be used by 31 March or they are lost. [employee-handbook.md]; The handbook applies to all permanent employees of Ferncliff Studio. [employee-handbook.md] |
| 12 | conditions | When do I need a doctor's note for sick leave? |  | yes (1) | right | A doctor's note is needed for longer absences. [employee-handbook.md]; Employees can self-certify sickness for up to 7 calendar days. [employee-handbook.md] |
| 13 | table | How much has Marketing spent so far? |  | yes (1) | right | Marketing has spent 198,250. [department-budgets.pdf] |
| 14 | table | What is the Legal department's budget? |  | yes (1) | right | The Legal department's budget is 120,000. [department-budgets.pdf] |
| 15 | table | How much of the Research budget is remaining? |  | yes (1) | right | The Research department has 47,650 remaining. [department-budgets.pdf] |
| 16 | unanswerable | What dental insurance do employees get? |  | n/a | right | (not_found) |
| 17 | unanswerable | How much has the Travel department spent? |  | n/a | right | (not_found) |
| 18 | unanswerable | When was Tallyhub version 4.1.2 released? |  | n/a | right | (not_found) |
| 19 | false premise | Why was CSV export removed in version 4.2.0? |  | n/a | right | (not_found) |
| 20 | false premise | How many weeks of paid sabbatical do employees get after five years? |  | n/a | right | (not_found) |
| 21 | false premise | What is the liability cap for the Supplier's subcontractors? |  | n/a | right | (not_found) |
| 22 | follow-up | What is the initial term of the supply agreement? |  | yes (1) | right | The supply agreement has an initial term of 24 months. [supply-agreement.pdf] |
| 23 | follow-up | And how long is each renewal? | How long is each renewal of the supply agreement? | yes (1) | right | Each renewal of the supply agreement is for 12 months. [supply-agreement.pdf] |
| 24 | follow-up | How many days a week can I work from home? |  | yes (1) | right | Employees can work from home up to 3 days per week, with their manager's approval. [employee-handbook.md] |
| 25 | follow-up | What about working from another country? | How many days a week can I work from another country? | yes (1) | **missed: said not found** | (not_found) |
| 26 | follow-up | What is the Sales department's budget? |  | yes (1) | right | The Sales department's budget is 275,000. [department-budgets.pdf]; All amounts are in euros. [department-budgets.pdf] |
| 27 | follow-up | And how much have they spent? | How much has the Sales department spent? | yes (1) | right | Sales spent 140,900. [department-budgets.pdf] |
