import { describe, expect, it } from "vitest";
import { civil, ordinal } from "../../src/calendar";
import { bundled, bundledMetals } from "../../src/dataset";
import { market } from "../../src/market";
import { makeMetals } from "../../src/metal-files";
import { ticks } from "../../src/quantity";
import { DUE, example, fixed } from "./fixtures";

describe("market snapshots", () => {
  it("indexes and hashes more than 30 years of daily two-metal data", async () => {
    const observations = Array.from({ length: 11_000 }, (_, i) => [
      civil(ordinal("1995-01-01") + i),
      "53.2",
      "0.61",
    ]);
    const data = {
      source: "Test",
      frequency: "daily",
      unit: "eur-gram",
      observations,
    };
    const snapshot = await makeMetals(data);
    const reversed = await makeMetals({
      ...data,
      observations: observations.slice().reverse(),
    });
    expect(snapshot.version).toBe(reversed.version);
    const model = example();
    model.prices = [];
    const price = market(model, bundled, snapshot);
    expect(price.quote("silver", observations[10_985][0]).band.lo).toBe(
      ticks("0.61"),
    );
    expect(price.quote("silver", "2030-01-01").missing).toBe(true);
    expect(price.nisab(observations[10_985][0], true).continuous).toBe(false);
  });

  it("distinguishes monthly USD per ounce calculations from daily evidence", async () => {
    const snapshot = await makeMetals({
      source: "Monthly test",
      unit: "usd-ounce",
      frequency: "monthly",
      observations: [["2025-06", "3110.34768", "31.1034768"]],
    });
    const model = example();
    model.prices = [
      {
        ...model.prices[0],
        kind: "usd",
        from: DUE,
        to: DUE,
        basis: "dated",
        value: fixed("1.25"),
      },
    ];
    const quotes = market(model, bundled, snapshot);
    expect(quotes.quote("gold", DUE).missing).toBe(true);
    expect(quotes.nisab(DUE, false, true)).toMatchObject({
      band: { lo: ticks("6800"), hi: ticks("6800") },
      approximate: true,
    });
    expect(quotes.nisab("2025-07-01", false, true).missing).toBe(true);
  });

  it.each([
    [["2025-02-29", "60", "1"]],
    [[DUE, "0", "1"]],
    [
      [DUE, "60", "1"],
      [DUE, "50", "1"],
    ],
    [[DUE, "60", "1", "59"]],
  ])(
    "rejects malformed or contradictory market observations %j",
    async (...observations) => {
      await expect(
        makeMetals({
          source: "Test",
          frequency: "daily",
          unit: "eur-gram",
          observations,
        }),
      ).rejects.toThrow();
    },
  );

  it("uses the effective NBU day, respects archive gaps and allows a dated manual override", () => {
    const model = example();
    model.prices = [];
    const original = market(model, bundled, bundledMetals);
    expect(original.quote("gold", "2000-09-10").missing).toBe(true);
    expect(original.quote("gold", "2026-12-07").missing).toBe(true);
    // The source publishes 2084.16 UAH/oz and 49.0608 UAH/EUR on this effective day.
    expect(original.quote("silver", "2026-12-06").band).toEqual({
      lo: ticks("1.36580120"),
      hi: ticks("1.36580121"),
    });
    model.prices = [
      {
        id: "own-source",
        kind: "silver",
        from: DUE,
        to: DUE,
        value: fixed("2"),
        source: "Manual",
        basis: "dated",
      },
    ];
    expect(
      market(model, bundled, bundledMetals).quote("silver", DUE).band.lo,
    ).toBe(ticks("2"));
  });
});
