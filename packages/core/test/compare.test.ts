import { describe, expect, it } from "vitest";
import { compareCodeUnits } from "../src/compare";

describe("compareCodeUnits", () => {
  it("orders like the default sort, including case and non-BMP code units", () => {
    const input = ["b", "B", "a", "", "aa", "\u{1F600}", "z", "Z", "é"];
    expect([...input].sort(compareCodeUnits)).toEqual([...input].sort());
  });

  it("returns -1, 1 and 0", () => {
    expect(compareCodeUnits("a", "b")).toBe(-1);
    expect(compareCodeUnits("b", "a")).toBe(1);
    expect(compareCodeUnits("a", "a")).toBe(0);
  });
});
