import { describe, expect, it } from "vitest";
import { isHttpLoopback, secureCookies } from "../src/transport";

describe("transport", () => {
  it("recognises only plain-http loopback URLs", () => {
    for (const u of ["http://localhost:3000", "http://127.0.0.1", "http://[::1]:3000/x"]) expect(isHttpLoopback(u)).toBe(true);
    for (const u of [undefined, "", "not a url", "https://localhost:3000", "http://example.in", "https://example.in", "http://localhost.example.in"]) expect(isHttpLoopback(u)).toBe(false);
  });
  it("cookies are Secure in production unless APP_URL is http loopback", () => {
    expect(secureCookies({ NODE_ENV: "production" })).toBe(true);
    expect(secureCookies({ NODE_ENV: "production", APP_URL: "https://example.in" })).toBe(true);
    expect(secureCookies({ NODE_ENV: "production", APP_URL: "http://localhost:3000" })).toBe(false);
    expect(secureCookies({ NODE_ENV: "development", APP_URL: "https://example.in" })).toBe(false);
    expect(secureCookies({ NODE_ENV: "test" })).toBe(false);
  });
});
