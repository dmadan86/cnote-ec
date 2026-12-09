import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isEmailAddress, maskEmailsInText, stripTrailingPunctuation } from "../src/text";

// The regexes these helpers replaced (CodeQL js/polynomial-redos), kept as the reference behaviour.
const LEGACY_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LEGACY_MASK = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const LEGACY_PUNCT = /[.,;:!?)\]]+$/;
const soup = (chars: string[]) => fc.array(fc.constantFrom(...chars), { maxLength: 30 }).map((a) => a.join(""));

describe("email text helpers", () => {
  it("isEmailAddress accepts exactly what the old regex accepted", () => {
    fc.assert(fc.property(soup(["a", "@", ".", " ", "!", "\t", "b"]), (s) => { expect(isEmailAddress(s)).toBe(LEGACY_ADDRESS.test(s)); }), { numRuns: 5000 });
    expect(isEmailAddress("asha@gmail.com")).toBe(true);
    expect(isEmailAddress("asha@gmail")).toBe(false);
    expect(isEmailAddress("a b@x.in")).toBe(false);
  });

  it("maskEmailsInText masks like the old regex", () => {
    fc.assert(fc.property(soup(["a", "Z", "@", ".", "%", "-", " ", "in", "x", "!"]), (s) => { expect(maskEmailsInText(s)).toBe(s.replace(LEGACY_MASK, "$1***$2")); }), { numRuns: 5000 });
    expect(maskEmailsInText("to a.b@x.in and c@y.co.in failed")).toBe("to a***@x.in and c***@y.co.in failed");
  });

  it("stripTrailingPunctuation matches the old regex", () => {
    fc.assert(fc.property(soup(["a", ".", ")", "]", "!", "/", "?"]), (s) => { expect(stripTrailingPunctuation(s)).toBe(s.replace(LEGACY_PUNCT, "")); }), { numRuns: 3000 });
  });

  it("all three stay fast on adversarial input", () => {
    const t0 = performance.now();
    isEmailAddress(`!@!.${"!.".repeat(50_000)}\n`);
    maskEmailsInText("%".repeat(100_000));
    stripTrailingPunctuation(`${"!".repeat(100_000)}a`);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
