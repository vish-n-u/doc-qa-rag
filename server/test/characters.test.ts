// Look-alike and invisible characters (src/ingest/characters.ts).
import { describe, expect, it } from "vitest";
import { fixInvisible, sameLooking } from "../src/ingest/characters.js";

describe("fixInvisible", () => {
  it("spells out ligatures so word search finds the word", () => {
    expect(fixInvisible("ﬁrst ofﬁce aﬀect")).toBe("first office affect");
  });

  it("removes soft hyphens and zero-width spaces", () => {
    expect(fixInvisible("employ­ment pay​roll")).toBe("employment payroll");
  });

  it("keeps the visible quote marks and dashes as printed", () => {
    expect(fixInvisible("isn’t “so” — yes")).toBe("isn’t “so” — yes");
  });

  it("never invents digits from symbols like ² or ½", () => {
    expect(fixInvisible("12 m², ½ day")).toBe("12 m², ½ day");
    expect(sameLooking("12 m², ½ day")).toBe("12 m², ½ day");
  });
});

describe("sameLooking", () => {
  it("turns curly quotes and dashes into plain ones", () => {
    expect(sameLooking("isn’t “so” — 1–2")).toBe(`isn't "so" - 1-2`);
  });
});
