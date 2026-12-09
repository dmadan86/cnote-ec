import { describe, expect, it } from "vitest";
import { productKeyOf } from "../src/relevance/format";

describe("productKeyOf (CodeQL js/polynomial-redos)", () => {
  it("slugs titles and trims edge dashes", () => {
    expect(productKeyOf("  Kraft Boxes -- 3 Ply! ")).toBe("kraft-boxes-3-ply");
    expect(productKeyOf("---")).toBe("");
    expect(productKeyOf("कपास धागा")).toBe("कपास-धागा");
  });
  it("stays fast on long separator runs", () => {
    const t0 = performance.now();
    productKeyOf(`${"-".repeat(100_000)}a`);
    productKeyOf(`a${" !".repeat(50_000)}`);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});
