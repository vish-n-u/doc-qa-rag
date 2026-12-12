// Characters that look the same (or are invisible) but are stored differently.
//
// Two levels, on purpose:
//   - fixInvisible: run on every file's text before it is stored. It only
//     changes things a reader can't see: "ﬁ" stored as one character becomes
//     "fi", and soft hyphens and zero-width spaces are removed. This makes word
//     search find "first" in a PDF that stores it as "ﬁrst". What the user sees
//     under "Show source" still matches the file.
//   - sameLooking: used only when comparing a quote with its passage. It also
//     treats curly and straight quote marks, and the different dashes, as
//     equal, because the model often writes the plain version. The stored text
//     keeps the file's own marks.
// Neither touches letters or digits, so words and numbers must still match
// exactly. (Unicode's general normalisation is deliberately not used: it turns
// "m²" into "m2" and "½" into "1⁄2", which would invent numbers.)

const LIGATURES: Record<string, string> = {
  "ﬀ": "ff",
  "ﬁ": "fi",
  "ﬂ": "fl",
  "ﬃ": "ffi",
  "ﬄ": "ffl",
  "ﬅ": "st",
  "ﬆ": "st",
};

// Soft hyphen, zero-width space / joiner / non-joiner, word joiner, byte-order mark.
const INVISIBLE = /[­​‌‍⁠﻿]/g;

export function fixInvisible(text: string): string {
  return text.replace(INVISIBLE, "").replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c] ?? c);
}

export function sameLooking(text: string): string {
  return fixInvisible(text)
    .replace(/[‘’‚‛′ʼ]/g, "'") // ‘ ’ ‚ ‛ ′ ʼ
    .replace(/[“”„‟″]/g, '"') // “ ” „ ‟ ″
    .replace(/[‐‑‒–—―−]/g, "-"); // hyphens, dashes, minus sign
}
