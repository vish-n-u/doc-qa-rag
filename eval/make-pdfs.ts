// Generates the two PDF evaluation documents in eval/docs. Run it once, inside
// the test image (which has Node 22 and the PDF test helper):
//   docker compose --profile test run --rm --no-deps -v ./eval:/eval test node /eval/make-pdfs.ts
// The PDFs are committed, so this only needs to run again if the text changes.
import { writeFileSync } from "node:fs";
import { makePdf, type PdfLine } from "/app/test/helpers/make-pdf.ts";

const heading = (text: string): PdfLine => ({ text, size: 15, newParagraph: true });
const para = (...lines: string[]): PdfLine[] => lines.map((text, i) => ({ text, newParagraph: i === 0 }));

const contract = makePdf([
  [
    { text: "Supply Agreement", size: 20 },
    ...para(
      "This agreement is made between Halvorsen Logistics Ltd (the Supplier) and",
      "Brightwater Foods (the Customer).",
    ),
    heading("1. Term"),
    ...para(
      "This agreement starts on 1 February 2026 and runs for an initial term of 24 months.",
      "After the initial term it renews automatically for further periods of 12 months,",
      "unless either party gives written notice at least 90 days before the end of the",
      "current term.",
    ),
    heading("2. Payment"),
    ...para(
      "The Supplier invoices monthly. The Customer pays each invoice within 30 days of",
      "the invoice date. Late payments carry interest of 1.5% per month on the unpaid amount.",
    ),
  ],
  [
    heading("3. Liability"),
    ...para(
      "Each party's total liability under this agreement is capped at 250,000 euros.",
      "This cap does not apply to losses caused by gross negligence or fraud.",
    ),
    heading("4. Termination"),
    ...para(
      "Either party may end this agreement if the other party breaches it and does not",
      "fix the breach within 30 days of being told about it in writing.",
    ),
    heading("5. Governing law"),
    ...para("This agreement is governed by the laws of Norway."),
  ],
]);

const row = (cells: string[]): PdfLine => ({ cells });
const budget = makePdf([
  [
    { text: "Department Budgets 2026", size: 20 },
    ...para("All amounts are in euros. Figures are as of 30 June 2026."),
    { text: "Budget by department", size: 15, newParagraph: true },
    row(["Department", "Budget", "Spent", "Remaining"]),
    row(["Engineering", "820,000", "410,500", "409,500"]),
    row(["Marketing", "310,000", "198,250", "111,750"]),
    row(["Sales", "275,000", "140,900", "134,100"]),
    row(["Support", "190,000", "96,300", "93,700"]),
    row(["Facilities", "150,000", "88,400", "61,600"]),
  ],
  [
    row(["Legal", "120,000", "35,700", "84,300"]),
    row(["Human Resources", "95,000", "51,200", "43,800"]),
    row(["Finance", "80,000", "39,900", "40,100"]),
    row(["Research", "60,000", "12,350", "47,650"]),
    ...para("Budgets for the second half of the year will be reviewed in September."),
  ],
]);

writeFileSync("/eval/docs/supply-agreement.pdf", contract);
writeFileSync("/eval/docs/department-budgets.pdf", budget);
console.log("wrote 2 PDFs");
