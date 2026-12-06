import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { importPrices, importTransactions, parseCsv } from "../../src/csv";
import { calculate } from "../../src/engine";
import { market } from "../../src/market";
import { point, SCALE, ticks, UNKNOWN } from "../../src/quantity";
import { saveSchema } from "../../src/schema";
import { FILE_LIMIT, readSave } from "../../src/storage";
import {
  bundled,
  credit,
  DUE,
  example,
  fixed,
  observation,
  START,
} from "./fixtures";

describe("bundled financial data", () => {
  it("uses ECB daily observations with no generated weekend records or pre-EUR extrapolation", () => {
    const model = example();
    const prices = market(model, bundled);
    expect(bundled.metadata.first).toBe("1999-01-04");
    expect(prices.quote("usd", "1999-01-04").band).toEqual(
      point(ticks("1.1789")),
    );
    for (const date of ["1998-12-31", "2025-01-05", "2050-06-07"]) {
      expect(prices.quote("usd", date).band).toEqual(UNKNOWN);
    }
    expect(prices.quote("gold", "1990-01-01").band).toEqual(UNKNOWN);
  });

  it("preserves the source date on weekend and ECB-designated closures within a bounded age", () => {
    const model = example();
    model.policy.fx = "closure-reference";
    const prices = market(model, bundled);
    expect(prices.quote("usd", "2025-01-05").provenance.join(" ")).toContain(
      "2025-01-03",
    );
    expect(prices.quote("usd", "2000-12-25").provenance.join(" ")).toContain(
      "2000-12-22",
    );
    const gap = {
      ...bundled,
      observations: [["2024-12-20", "1.1"]],
      closures: ["2024-12-23", "2024-12-24", "2024-12-25"],
    };
    expect(market(model, gap).quote("usd", "2024-12-25").missing).toBe(true);
    expect(market(model, gap).quote("usd", "2024-12-26").missing).toBe(true);
  });

  it("ignores monthly averages for daily valuation and never applies a manual quote to another date", () => {
    const model = example();
    const sample = model.prices[0];
    model.prices = [
      { ...sample, basis: "monthly-average" },
      {
        ...sample,
        id: "dated",
        basis: "dated",
        from: DUE,
        to: DUE,
        value: fixed("65"),
      },
    ];
    const prices = market(model, bundled);
    expect(prices.quote("gold", DUE).band).toEqual(point(ticks("65")));
    expect(prices.quote("gold", DUE).provenance.join(" ")).toContain(
      "manual quote",
    );
    expect(prices.quote("gold", START).band).toEqual(UNKNOWN);
  });

  it("does not allow overlapping historical quote ranges to contradict each other", () => {
    const model = example();
    model.prices.push({
      ...model.prices[0],
      id: "bad",
      from: DUE,
      to: DUE,
      basis: "dated",
      value: fixed("60"),
    });
    expect(calculate(model, bundled).status).toBe("infeasible");
  });

  it("outward-rounds reciprocal exchange valuations", () => {
    const model = example();
    const prices = market(model, { ...bundled, observations: [[DUE, "3"]] });
    expect(prices.dollarsToEur(point(SCALE), DUE).band).toEqual({
      lo: 33_333_333n,
      hi: 33_333_334n,
    });
  });

  it("imports dated metal ranges with provenance and rejects duplicate observations", () => {
    const model = example();
    model.prices = [];
    const rows = parseCsv(
      "date,benchmark,value,upper\n2025-06-27,silver,1.12345678,1.12345679",
    );
    const imported = importPrices(model, rows, "Local source", "2025-06-28");
    const quote = market(imported, bundled).quote("silver", DUE);
    expect(quote.band).toEqual({ lo: 112345678n, hi: 112345679n });
    expect(quote.provenance.join(" ")).toContain("retrieved 2025-06-28");
    expect(() => importPrices(imported, rows, "Duplicate")).toThrow();
    expect(() =>
      importPrices(model, rows, "Incorrect date", "2025-06-26"),
    ).toThrow();
    expect(model.prices).toEqual([]);
  });
});

describe("reproducible, validated local saves", () => {
  it("round-trips constraints, prices, payment allocations, calendar settings and results", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 5000, max: 30_000 }),
        fc.integer({ min: 0, max: 200 }),
        (wealth, paid) => {
          const model = example(fixed(String(wealth)));
          model.payments.push(credit(fixed(String(paid))));
          model.policy.offsets = [0, -1, 1];
          const saved = readSave(JSON.stringify(model));
          expect(saved).toEqual(model);
          expect(calculate(saved, bundled)).toEqual(calculate(model, bundled));
        },
      ),
      { numRuns: 20 },
    );
  });

  it("rejects malformed, oversized, malicious and incompatible imported structures", () => {
    const base = example();
    expect(() => readSave("{<script>")).toThrow();
    expect(() => readSave(" ".repeat(FILE_LIMIT + 1))).toThrow(/4 MB/);
    expect(() => readSave(JSON.stringify({ ...base, version: 300 }))).toThrow();
    expect(() =>
      readSave(
        JSON.stringify({
          ...base,
          config: { script: "<img onerror=alert(1)>" },
        }),
      ),
    ).toThrow();
    expect(() =>
      readSave(
        JSON.stringify({
          ...base,
          pools: [{ ...base.pools[0], id: "';alert(1)//" }],
        }),
      ),
    ).toThrow();
    expect(() =>
      readSave(
        JSON.stringify({
          ...base,
          observations: [observation("2025-02-31", fixed("5000"))],
        }),
      ),
    ).toThrow();
    expect(() =>
      readSave(JSON.stringify({ ...base, payments: [credit(fixed("-1"))] })),
    ).toThrow();
    expect(() =>
      readSave(
        JSON.stringify({
          ...base,
          payments: [{ ...credit(fixed("5")), poolId: "unknown" }],
        }),
      ),
    ).toThrow();
    const saved = JSON.stringify(base).replace(
      /"version":2/,
      '"version":2,"__proto__":{"polluted":true}',
    );
    expect(() => readSave(saved)).toThrow();
    expect(Object.prototype).not.toHaveProperty("polluted");
  });

  it("migrates only known legacy evidence and keeps previous payments unallocated", () => {
    const legacy = {
      version: "1.0",
      saved_at: "2025-07-01T10:00:00Z",
      config: {
        puberty_date_gregorian: START,
        total_zakat_already_paid: 20,
        manual_gold_price: 70,
      },
      data_points: [
        {
          id: "dp_001",
          date_gregorian: DUE,
          assets_min: {
            liquidity: 0,
            gold_grams: 10,
            investments: 0,
            other: 0,
          },
          assets_max: {
            liquidity: 8000,
            gold_grams: 20,
            investments: 0,
            other: 0,
          },
          debts_max: 200,
          debts_min: 0,
        },
      ],
      intervals: [{ mode: "max" }],
    };
    const migrated = readSave(JSON.stringify(legacy));
    expect(migrated.period).toEqual({ from: START, to: "2025-07-01" });
    expect(migrated.prices).toEqual([]);
    expect(migrated.pools[0].opening).toBe("unknown");
    expect(migrated.observations[0].assets[1].treatment).toBe("unresolved");
    expect(migrated.payments[0].kind).toBe("unallocated");
    expect(migrated.payments[0].due).toBeUndefined();
  });

  it("refuses a calculation using a different market snapshot", () => {
    const model = example();
    model.dataset = "ecb-usd-" + "0".repeat(64);
    expect(saveSchema.safeParse(model).success).toBe(true);
    expect(calculate(model, bundled).pools).toEqual([]);
  });
});

describe("local transaction reconstruction", () => {
  const settings = {
    poolId: "main",
    date: "Posted",
    amount: "Amount",
    category: "Class",
    from: "2024-07-09",
    to: "2024-07-11",
    opening: "10000",
  };
  it("conserves paired internal transfers, aggregates net movements, and includes zero-change days", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), (transfer) => {
        const input =
          'Posted,Amount,Class\r\n"2024-07-09",-' +
          transfer +
          ",transfer\n2024-07-09," +
          transfer +
          ",transfer\n2024-07-09,100,income\n2024-07-11,-55,expense";
        const model = importTransactions(example(), parseCsv(input), settings);
        expect(model.flows.map(({ value }) => value.min)).toEqual([
          "100.00000000",
          "0.00000000",
          "55.00000000",
        ]);
        expect(model.observations[0].total).toEqual(fixed("10000"));
      }),
    );
  });

  it("rejects incomplete or unclassified records transactionally", () => {
    const model = example();
    expect(() =>
      importTransactions(
        model,
        parseCsv("Posted,Amount,Class\n2024-07-09,-500,transfer"),
        settings,
      ),
    ).toThrow(/do not balance/);
    expect(() =>
      importTransactions(
        model,
        parseCsv("Posted,Amount,Class\n2024-07-09,-500,other"),
        settings,
      ),
    ).toThrow(/Unclassified/);
    expect(() =>
      parseCsv('Posted,Amount,Class\n"2024-07-09,500,transfer'),
    ).toThrow();
    expect(model.observations).toEqual([]);
    expect(model.flows).toEqual([]);
  });
});
