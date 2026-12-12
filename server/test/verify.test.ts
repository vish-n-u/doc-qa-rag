// The code checks that stand between the model and the user.
import { describe, expect, it } from "vitest";
import { checkClaim, numbersIn } from "../src/answer/verify.js";

const chunks = new Map([
  ["S1", "Invoices\n\nInvoice 4471 from Northwind Supplies was approved on 3 March 2026\nfor 12,480 dollars."],
  ["S2", "Time off\n\nNew parents receive 16 weeks of paid parental leave. Employees accrue 1.5 days per month."],
]);

describe("checkClaim", () => {
  it("accepts a real quote from the chunk it cites", () => {
    expect(
      checkClaim({ claim: "New parents get 16 weeks of paid leave.", quote: "New parents receive 16 weeks of paid parental leave.", source: "S2" }, chunks),
    ).toBeNull();
  });

  it("blocks a made-up quote", () => {
    expect(
      checkClaim({ claim: "Parents get 16 weeks.", quote: "Parents may take 16 weeks off at any time.", source: "S2" }, chunks),
    ).toBe("quote_not_in_source");
  });

  it("blocks a real quote with a changed number", () => {
    expect(
      checkClaim({ claim: "New parents get 18 weeks.", quote: "New parents receive 18 weeks of paid parental leave.", source: "S2" }, chunks),
    ).toBe("quote_not_in_source");
  });

  it("blocks a real quote attributed to the wrong chunk", () => {
    expect(
      checkClaim({ claim: "New parents get 16 weeks.", quote: "New parents receive 16 weeks of paid parental leave.", source: "S1" }, chunks),
    ).toBe("quote_not_in_source");
  });

  it("blocks a chunk we never sent", () => {
    expect(checkClaim({ claim: "x", quote: "Invoice 4471", source: "S9" }, chunks)).toBe("unknown_source");
  });

  it("blocks an empty quote", () => {
    expect(checkClaim({ claim: "Nothing.", quote: "  \n ", source: "S1" }, chunks)).toBe("empty_quote");
  });

  it("forgives differences in spacing and line breaks only", () => {
    expect(
      checkClaim({ claim: "It was approved for 12,480 dollars.", quote: "approved on 3 March 2026 for   12,480 dollars.", source: "S1" }, chunks),
    ).toBeNull();
    // Case or punctuation differences are not forgiven.
    expect(
      checkClaim({ claim: "It was approved.", quote: "invoice 4471 from northwind supplies", source: "S1" }, chunks),
    ).toBe("quote_not_in_source");
  });

  it("blocks a claim with a number its quote doesn't contain", () => {
    // Real quote, but the claim adds a number.
    expect(
      checkClaim({ claim: "New parents get 16 weeks, or 20 weeks for twins.", quote: "New parents receive 16 weeks of paid parental leave.", source: "S2" }, chunks),
    ).toBe("number_not_in_quote");
    // A near match is not a match.
    expect(
      checkClaim({ claim: "Employees accrue 15 days per month.", quote: "Employees accrue 1.5 days per month.", source: "S2" }, chunks),
    ).toBe("number_not_in_quote");
    expect(
      checkClaim({ claim: "Invoice 447 was approved.", quote: "Invoice 4471 from Northwind Supplies was approved", source: "S1" }, chunks),
    ).toBe("number_not_in_quote");
  });
});

describe("numbersIn", () => {
  it("treats thousands separators as the same number and nothing else", () => {
    expect(numbersIn("12,480 and 12480 and 1.5 and 3")).toEqual(["12480", "12480", "1.5", "3"]);
    expect(numbersIn("1,5")).toEqual(["1,5"]);
  });
});

describe("checkClaim with look-alike characters", () => {
  // As PDFs often store them: curly apostrophe and quotes, a long dash, and "ﬁ" as one character.
  const typeset = new Map([
    ["S1", "The employee isn’t required to work “on call” — except during the ﬁrst 30 days."],
  ]);
  const quoteOf = (quote: string, claim = "Employees work on call only in the first 30 days.") =>
    checkClaim({ claim, quote, source: "S1" }, typeset);

  it("accepts a quote written with straight quotes, a plain dash and a plain fi", () => {
    expect(quoteOf(`The employee isn't required to work "on call" - except during the first 30 days.`)).toBeNull();
  });

  it("accepts a quote copied with the document's own characters", () => {
    expect(quoteOf("isn’t required to work “on call” — except during the ﬁrst 30 days")).toBeNull();
  });

  it("still blocks a changed word", () => {
    expect(quoteOf(`The employee is required to work "on call"`)).toBe("quote_not_in_source");
    expect(quoteOf(`The employee is not required to work "on call"`)).toBe("quote_not_in_source");
  });

  it("still blocks a changed number", () => {
    expect(quoteOf("except during the first 31 days", "Only in the first 31 days.")).toBe("quote_not_in_source");
    expect(quoteOf("except during the first 30 days", "Only in the first 31 days.")).toBe("number_not_in_quote");
  });
});
