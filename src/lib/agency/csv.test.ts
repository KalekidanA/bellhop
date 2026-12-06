import { describe, expect, it } from "vitest";
import { toCsv } from "./csv";

describe("CSV export", () => {
  it("quotes, escapes and blocks formulas", () => {
    expect(toCsv([["a", 'say "hi"', "x,y", "line\nbreak", null], ["=SUM(A1)", "-1", "@x", 2]])).toBe(
      'a,"say ""hi""","x,y","line\nbreak",\r\n\'=SUM(A1),\'-1,\'@x,2\r\n',
    );
  });
});
