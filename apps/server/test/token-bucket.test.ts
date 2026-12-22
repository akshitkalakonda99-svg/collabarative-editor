import { describe, expect, it } from "vitest";
import { TokenBucket } from "../src/token-bucket.js";

describe("TokenBucket", () => {
  it("allows a burst up to capacity, then refuses", () => {
    let t = 0;
    const b = new TokenBucket(5, 1, () => t);
    for (let i = 0; i < 5; i++) expect(b.take()).toBe(true);
    expect(b.take()).toBe(false);
  });

  it("refills over time, never beyond capacity", () => {
    let t = 0;
    const b = new TokenBucket(3, 2, () => t);
    for (let i = 0; i < 3; i++) b.take();
    t = 500; // half a second at 2/s = 1 token
    expect(b.take()).toBe(true);
    expect(b.take()).toBe(false);
    t = 100_000; // a long time: capped at 3
    for (let i = 0; i < 3; i++) expect(b.take()).toBe(true);
    expect(b.take()).toBe(false);
  });
});
