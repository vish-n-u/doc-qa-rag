// Generates two long PDFs for testing the PDF text fixes by hand:
//   - two-column pages (written row by row, the order that mixes columns up)
//   - words split across lines with a hyphen ("reimburse-" / "ment")
//   - curly quotes, long dashes and "fi"/"fl" ligatures
// Run inside the test image:
//   docker compose --profile test run --rm --no-deps -v ./eval:/eval test node /eval/manual/make-text-fix-pdfs.ts
// An optional argument writes the files to another folder instead.
// All content is made up. See text-fix-questions.md for what to ask.
import { writeFileSync } from "node:fs";

const OUT = process.argv[2] ?? "/eval/manual";

// ---------------------------------------------------------------------------
// Characters. The fonts use Windows encoding, plus two extra codes for the
// "fi" and "fl" ligature glyphs, so the PDF stores them the way typeset PDFs do.
// ---------------------------------------------------------------------------
const SPECIAL: Record<string, string> = {
  "‘": "\x91",
  "’": "\x92",
  "“": "\x93",
  "”": "\x94",
  "–": "\x96",
  "—": "\x97",
  "ﬁ": "\x81",
  "ﬂ": "\x8D",
};
function pdfString(text: string): string {
  const mapped = [...text]
    .map((c) => {
      if (SPECIAL[c] !== undefined) return SPECIAL[c];
      if (c.charCodeAt(0) > 126) throw new Error(`no code for character ${c}`);
      return c;
    })
    .join("");
  return mapped.replace(/[\\()]/g, (c) => `\\${c}`);
}

// Rough Helvetica width, enough for wrapping.
const widthOf = (text: string, size: number) => text.length * size * 0.5;

// Wraps text into lines that fit `width`. A word written "reimburse|ment" is
// always broken there: "reimburse-" ends a line and "ment" starts the next,
// like a typeset PDF that hyphenates.
function wrap(text: string, width: number, size: number): string[] {
  const lines: string[] = [];
  let line = "";
  const fits = (candidate: string) => widthOf(candidate, size) <= width;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const [first, rest] = word.split("|") as [string, string | undefined];
    if (rest !== undefined) {
      const head = `${first}-`;
      if (line !== "" && !fits(`${line} ${head}`)) {
        lines.push(line);
        line = head;
      } else line = line === "" ? head : `${line} ${head}`;
      lines.push(line);
      line = rest;
      continue;
    }
    if (line !== "" && !fits(`${line} ${word}`)) {
      lines.push(line);
      line = word;
    } else line = line === "" ? word : `${line} ${word}`;
  }
  if (line !== "") lines.push(line);
  return lines;
}

// ---------------------------------------------------------------------------
// A tiny text-only PDF writer.
// ---------------------------------------------------------------------------
const PAGE_TOP = 720;
const PAGE_BOTTOM = 80;
const LINE = 14;

class Pdf {
  pages: string[][] = [];
  ops: string[] = [];
  y = PAGE_TOP;
  header: string;

  constructor(header: string) {
    this.header = header;
    this.newPage();
  }
  newPage(): void {
    this.ops = [];
    this.pages.push(this.ops);
    this.y = PAGE_TOP;
    this.text(72, 760, this.header, 8, false);
  }
  text(x: number, y: number, str: string, size: number, bold: boolean): void {
    this.ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y.toFixed(1)} Td (${pdfString(str)}) Tj ET`);
  }
  room(height: number): void {
    if (this.y - height < PAGE_BOTTOM) this.newPage();
  }
  heading(str: string, size = 15): void {
    this.room(size * 4);
    this.y -= size * 1.8;
    this.text(72, this.y, str, size, true);
    this.y -= size * 0.4;
  }
  para(str: string): void {
    this.y -= 6;
    for (const line of wrap(str, 468, 11)) {
      this.room(LINE);
      this.y -= LINE;
      this.text(72, this.y, line, 11, false);
    }
  }
  row(cells: string[], xs: number[], bold = false): void {
    this.room(16);
    this.y -= 16;
    cells.forEach((c, i) => this.text(xs[i]!, this.y, c, 10, bold));
  }
  // A page with a full-width title and two columns of paragraphs. The lines
  // are written row by row (left line, right line, next row...), which is how
  // many PDFs store columns and what used to mix them up.
  twoColumnPage(title: string, left: string[], right: string[]): void {
    if (this.y !== PAGE_TOP) this.newPage();
    this.y -= 27;
    this.text(72, this.y, title, 15, true);
    this.y -= 10;
    const columnLines = (paras: string[]) =>
      paras.flatMap((p, i) => [...(i > 0 ? [""] : []), ...wrap(p, 210, 10.5)]);
    const l = columnLines(left);
    const r = columnLines(right);
    const rows = Math.max(l.length, r.length);
    if (this.y - rows * 13 < PAGE_BOTTOM) throw new Error(`columns too long on "${title}"`);
    for (let i = 0; i < rows; i++) {
      this.y -= 13;
      if (l[i]) this.text(72, this.y, l[i]!, 10.5, false);
      if (r[i]) this.text(330, this.y, r[i]!, 10.5, false);
    }
    this.newPage();
  }
  build(): Buffer {
    if (this.ops.length <= 1) this.pages.pop(); // a last page holding only the header
    const total = this.pages.length;
    const objects: string[] = [];
    const add = (body: string) => objects.push(body); // returns the object number
    add("<< /Type /Catalog /Pages 2 0 R >>");
    add(""); // pages, filled in below
    const encoding = "<< /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [129 /fi 141 /fl] >>";
    add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding ${encoding} >>`);
    add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding ${encoding} >>`);
    const kids: string[] = [];
    this.pages.forEach((ops, i) => {
      const stream = [...ops, `BT /F1 8 Tf 280 40 Td (Page ${i + 1} of ${total}) Tj ET`].join("\n");
      const content = add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
      const page = add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${content} 0 R >>`,
      );
      kids.push(`${page} 0 R`);
    });
    objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;

    let pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(Buffer.byteLength(pdf, "latin1"));
      pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = Buffer.byteLength(pdf, "latin1");
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) pdf += `${String(o).padStart(10, "0")} 00000 n \n`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(pdf, "latin1");
  }
}

// ---------------------------------------------------------------------------
// Filler: varied sentences with no numbers, so they never compete with the facts.
// ---------------------------------------------------------------------------
const SUBJECTS = [
  "The facilities team",
  "Each department",
  "The finance office",
  "Our safety committee",
  "The library service",
  "Every project lead",
  "The communications group",
  "The visitor desk",
  "The workshop staff",
  "The procurement office",
];
const ACTIONS = [
  "reviews its procedures whenever a new building opens",
  "shares a short summary of changes on the intranet",
  "welcomes suggestions from colleagues in every team",
  "keeps a record of decisions in the shared drive",
  "works closely with the regional offices on planning",
  "publishes reminders before the start of each term",
  "asks that questions be sent by email rather than by phone",
  "updates its guidance after feedback from staff surveys",
  "coordinates with security before any evening event",
  "aims to answer routine requests within the same week",
  "checks that signage in the corridors is up to date",
  "invites new starters to an informal welcome session",
];
let fillerSeed = 7;
function filler(sentences: number): string {
  const out: string[] = [];
  for (let i = 0; i < sentences; i++) {
    fillerSeed = (fillerSeed * 31 + 11) % 997;
    out.push(`${SUBJECTS[fillerSeed % SUBJECTS.length]} ${ACTIONS[(fillerSeed >> 2) % ACTIONS.length]}.`);
  }
  return out.join(" ");
}

// ---------------------------------------------------------------------------
// PDF 1: a staff bulletin, almost entirely in two columns.
// ---------------------------------------------------------------------------
function bulletin(): Buffer {
  const pdf = new Pdf("Lakeshore Research Institute — Staff Bulletin, Spring 2026");
  pdf.heading("Lakeshore Research Institute: Staff Bulletin", 20);
  pdf.para(
    "This bulletin collects news, rules and reminders for everyone working at the institute. Most pages are set in two columns. Read each column from top to bottom.",
  );
  pdf.newPage();

  const pages: [string, string[], string[]][] = [];
  const plain = (title: string) => pages.push([title, [filler(5), filler(5), filler(4)], [filler(5), filler(5), filler(4)]]);

  plain("Welcome from the director");
  plain("New faces in the labs");
  // Fact in the RIGHT column.
  pages.push([
    "Fellowships and grants",
    [filler(5), filler(5), filler(4)],
    [
      filler(3),
      "The Harlow Fellowship pays a stipend of 2,350 EUR per month for 18 months. Applications close on 14 April 2026.",
      filler(4),
    ],
  ]);
  plain("Building works on the east wing");
  // An ordered procedure that runs from the bottom of the left column into the right column.
  pages.push([
    "Booking the cryo-microscope",
    [
      filler(5),
      "To book the cryo-microscope, follow these steps in order. Step 1: complete the online safety module.",
      "Step 2: ask your group leader to approve the request in the booking system.",
    ],
    [
      "Step 3: reserve a slot of at most 4 hours in the shared calendar.",
      "Step 4: collect the access card from the imaging office on the day of your slot.",
      filler(5),
    ],
  ]);
  plain("Seminar series");
  // Curly quotes, an apostrophe and a long dash.
  pages.push([
    "Weekend access",
    [
      filler(4),
      "At the staff meeting the director said the main lab “isn’t open on Sundays — except during the ﬁnal week of each quarter.”",
      filler(4),
    ],
    [filler(5), filler(5), filler(3)],
  ]);
  plain("Library news");
  // Words split across lines with a hyphen, in the narrow columns.
  pages.push([
    "Cold room and sabbaticals",
    [
      filler(3),
      "Decontami|nation of the cold room takes place every 6 weeks, on a Friday afternoon.",
      filler(4),
    ],
    [
      filler(3),
      "Researchers may take a sabba|tical of up to 9 months after 6 years of service.",
      filler(4),
    ],
  ]);
  plain("Sustainability update");
  // A ligature in the right column.
  pages.push([
    "Working hours",
    [filler(5), filler(5), filler(3)],
    [
      filler(3),
      "Staff may choose ﬂexible start times between 07:00 and 10:00, as long as they attend the weekly team meeting.",
      filler(4),
    ],
  ]);
  for (const title of ["Health and wellbeing", "Travel and conferences", "IT and data", "Outreach and schools", "Awards", "Notes from the canteen", "Parking and transport", "Recruitment", "Training calendar", "Retirements", "Volunteering", "Archives", "Equipment loans", "Lab safety reminders", "Visitors", "Open day", "Farewell"]) {
    plain(title);
  }
  for (const [title, left, right] of pages) pdf.twoColumnPage(title, left, right);
  return pdf.build();
}

// ---------------------------------------------------------------------------
// PDF 2: a long one-column policy with hyphenated line ends, typographic
// characters, a table, and a short two-column FAQ.
// ---------------------------------------------------------------------------
function policy(): Buffer {
  const pdf = new Pdf("Meridian Freight – Driver and Operations Policy (v4)");
  pdf.heading("Meridian Freight: Driver and Operations Policy", 20);
  pdf.para("This policy applies to all drivers, planners and depot staff employed by Meridian Freight. It replaces version 3.");

  const section = (title: string, facts: string[] = []) => {
    pdf.heading(title);
    pdf.para(filler(6));
    for (const fact of facts) {
      pdf.para(`${filler(2)} ${fact} ${filler(2)}`);
    }
    pdf.para(filler(7));
    pdf.para(filler(6));
  };

  section("1. Purpose and scope");
  section("2. Driving hours", [
    "Drivers mustn’t drive more than 9 hours in a day — this may be extended to 10 hours at most twice a week.",
  ]);
  section("3. Expenses", [
    "Fuel reimburse|ment is 0.42 EUR per kilometre for approved private vehicles.",
    "Drivers on overnight routes receive an accommo|dation allowance of 95 EUR per night.",
  ]);
  section("4. Licences and training", [
    "The ADR certiﬁcate for dangerous goods must be renewed every 5 years.",
  ]);
  section("5. Vehicle checks");
  section("6. Incidents and damage", [
    "Every incident must be reported to the planner on duty within 2 hours – even when nobody is hurt.",
  ]);
  section("7. Rest areas and parking");

  pdf.heading("8. Depots");
  pdf.para("The table lists each depot, its manager and the number of loading docks.");
  const xs = [72, 200, 340, 470];
  pdf.row(["Depot", "City", "Manager", "Docks"], xs, true);
  pdf.row(["North Gate", "Leeds", "Aoife O’Brien", "14"], xs);
  pdf.row(["Riverside", "Bristol", "Tomasz Nowak", "9"], xs);
  pdf.row(["Harbour Road", "Southampton", "Grace Mensah", "22"], xs);
  pdf.row(["Midlands Hub", "Coventry", "Ravi Patel", "31"], xs);

  section("9. Customer deliveries");
  section("10. Weather and road closures");
  section("11. Security of loads");
  section("12. Use of phones and devices");
  section("13. Uniforms and equipment");
  section("14. Complaints");

  pdf.twoColumnPage(
    "15. Frequently asked questions",
    [filler(4), "What if a pallet goes missing? See the answer in the next column.", filler(5)],
    [
      "Lost pallets must be reported within 48 hours using form LP-7, signed by the depot manager.",
      filler(5),
      filler(4),
    ],
  );
  pdf.twoColumnPage("15. Frequently asked questions (continued)", [filler(5), filler(5)], [filler(5), filler(5)]);

  const later = [
    "Planning", "Fleet renewal", "Environment", "Data protection", "Subcontractors", "Audits", "Holidays",
    "Sickness", "Night shifts", "Cross-border work", "Tolls", "Cash handling", "First aid", "Reviews",
    "Apprentices", "Mentoring", "Fuel cards", "Tyres", "Loading bays", "Forklifts", "Cold chain",
    "Customs paperwork", "Lone working", "Fatigue", "Alcohol and drugs", "Social media", "Gifts",
    "Conflicts of interest", "Whistleblowing", "Contacts",
  ];
  later.forEach((title, k) => section(`${16 + k}. ${title}`));
  return pdf.build();
}

writeFileSync(`${OUT}/lakeshore-bulletin.pdf`, bulletin());
writeFileSync(`${OUT}/meridian-policy.pdf`, policy());
console.log("wrote lakeshore-bulletin.pdf and meridian-policy.pdf");
