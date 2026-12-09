import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isSafeHref, parseInline } from "../src/document/richtext";

// The regex parseInline used before the linear scanner (CodeQL js/polynomial-redos). Kept here as the reference.
const LEGACY = /\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
function legacyParseInline(src: string) {
  const out: { text: string; bold?: true; italic?: true; href?: string }[] = [];
  let last = 0;
  const push = (text: string, extra: object = {}) => {
    if (text) out.push({ text, ...extra });
  };
  for (const m of src.matchAll(LEGACY)) {
    push(src.slice(last, m.index));
    if (m[1] !== undefined) push(m[1], { bold: true });
    else if (m[2] !== undefined) push(m[2], { italic: true });
    else if (m[3] !== undefined && m[4] !== undefined) {
      if (isSafeHref(m[4])) push(m[3], { href: m[4] });
      else push(m[3]);
    }
    last = (m.index ?? 0) + m[0].length;
  }
  push(src.slice(last));
  return out.length ? out : [{ text: src || " " }];
}

describe("parseInline linear scanner", () => {
  it("matches the legacy regex on random markup soup", () => {
    const piece = fc.constantFrom("*", "**", "[", "]", "(", ")", " ", "a", "https://x.in/p", "\n", "\\");
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 30 }), (parts) => {
        const s = parts.join("");
        expect(parseInline(s)).toEqual(legacyParseInline(s));
      }),
      { numRuns: 3000 },
    );
  });

  it("stays fast on unclosed links and emphasis", () => {
    const t0 = performance.now();
    parseInline("[\\".repeat(30_000));
    parseInline(`[\\](${"[!](!".repeat(20_000)}`);
    parseInline("[a](x".repeat(20_000));
    parseInline("**a".repeat(20_000));
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
