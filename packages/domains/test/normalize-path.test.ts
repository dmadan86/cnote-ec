import { describe, expect, it } from "vitest";
import { normalizePath } from "../src/metering";

describe("normalizePath trailing slashes (CodeQL js/polynomial-redos)", () => {
  it("collapses trailing slashes and keeps the root", () => {
    expect(normalizePath("/products///")).toBe("/products");
    expect(normalizePath("////")).toBe("/");
    expect(normalizePath("/a//b/")).toBe("/a//b");
    expect(normalizePath("x/?q=1")).toBe("/x");
  });
  it("stays fast on a long run of slashes", () => {
    const t0 = performance.now();
    normalizePath(`${"/".repeat(100_000)}x`);
    normalizePath("/".repeat(100_000));
    expect(performance.now() - t0).toBeLessThan(500);
  });
});
