import { describe, expect, it } from "vitest";
import { compareIds, idKey, idsEqual } from "../src/index.js";

describe("compareIds", () => {
  it("orders by counter first", () => {
    expect(compareIds({ counter: 1, site: "z" }, { counter: 2, site: "a" })).toBeLessThan(0);
    expect(compareIds({ counter: 3, site: "a" }, { counter: 2, site: "z" })).toBeGreaterThan(0);
  });

  it("breaks counter ties by site", () => {
    expect(compareIds({ counter: 5, site: "alice" }, { counter: 5, site: "bob" })).toBeLessThan(0);
    expect(compareIds({ counter: 5, site: "bob" }, { counter: 5, site: "alice" })).toBeGreaterThan(0);
  });

  it("is zero only for identical ids", () => {
    expect(compareIds({ counter: 5, site: "a" }, { counter: 5, site: "a" })).toBe(0);
  });

  it("is antisymmetric", () => {
    const a = { counter: 4, site: "x" };
    const b = { counter: 4, site: "y" };
    expect(Math.sign(compareIds(a, b))).toBe(-Math.sign(compareIds(b, a)));
  });
});

describe("idKey / idsEqual", () => {
  it("gives a stable key", () => {
    expect(idKey({ counter: 7, site: "s1" })).toBe("7@s1");
  });

  it("compares ids and nulls", () => {
    expect(idsEqual({ counter: 1, site: "a" }, { counter: 1, site: "a" })).toBe(true);
    expect(idsEqual({ counter: 1, site: "a" }, { counter: 1, site: "b" })).toBe(false);
    expect(idsEqual(null, null)).toBe(true);
    expect(idsEqual(null, { counter: 1, site: "a" })).toBe(false);
  });
});
