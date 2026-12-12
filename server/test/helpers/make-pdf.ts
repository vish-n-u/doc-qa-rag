// Builds a small, real PDF in memory for tests, so we don't need binary test files.
// Each page is a list of lines:
//   size         font size (bigger = heading); default 11
//   bold         use Helvetica-Bold
//   newParagraph leave a gap before the line
//   cells        table cells, placed in columns 150 points apart
//   columns      one line of a two-column page: left text at x=72, right at x=320,
//                written row by row (the order that mixes columns up)
//   shape        draw a filled box instead of text (a stand-in for a scanned image)

export type PdfLine = {
  text?: string;
  size?: number;
  bold?: boolean;
  newParagraph?: boolean;
  cells?: string[];
  columns?: [string, string];
  shape?: boolean;
};

export function makePdf(pages: PdfLine[][]): Uint8Array {
  const objects: string[] = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>";

  const kids: string[] = [];
  let nextObject = 5;
  for (const lines of pages) {
    const pageObject = nextObject++;
    const contentObject = nextObject++;
    kids.push(`${pageObject} 0 R`);

    let y = 740;
    const commands = lines.map((line) => {
      const size = line.size ?? 11;
      y -= size * (line.newParagraph ? 2.6 : 1.3);
      if (line.shape) return `0.3 g 72 ${(y - 200).toFixed(1)} 400 200 re f 0 g`;
      const font = line.bold ? "/F2" : "/F1";
      if (line.columns) {
        return line.columns
          .map((text, i) => `BT ${font} ${size} Tf ${i === 0 ? 72 : 320} ${y.toFixed(1)} Td (${escapePdfText(text)}) Tj ET`)
          .join("\n");
      }
      if (line.cells) {
        return line.cells
          .map((cell, i) => `BT ${font} ${size} Tf ${72 + i * 150} ${y.toFixed(1)} Td (${escapePdfText(cell)}) Tj ET`)
          .join("\n");
      }
      return `BT ${font} ${size} Tf 72 ${y.toFixed(1)} Td (${escapePdfText(line.text ?? "")}) Tj ET`;
    });
    const stream = commands.join("\n");
    objects[pageObject] =
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObject} 0 R >>`;
    objects[contentObject] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  }
  objects[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;

  // Write the objects and remember where each starts, for the cross-reference table.
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = pdf.length;
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return new TextEncoder().encode(pdf); // ASCII only, so characters = bytes
}

function escapePdfText(text: string): string {
  return text.replace(/[\\()]/g, (c) => `\\${c}`);
}
