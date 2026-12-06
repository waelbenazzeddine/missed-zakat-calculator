import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { civil, ordinal } from "../../src/calendar";
import { calculate } from "../../src/engine";
import {
  COST_SCALE,
  displayAmount,
  point,
  SCALE,
  ticks,
} from "../../src/quantity";
import { saveSchema } from "../../src/schema";
import { unknownRange } from "../../src/storage";
import {
  bundled,
  credit,
  DUE,
  example,
  fixed,
  observation,
  START,
} from "./fixtures";

describe("wealth, eligibility and valuation", () => {
  it("keeps a EUR 595 dated threshold separate from a EUR 1,190 continuous ceiling", () => {
    const model = example(fixed("800"));
    model.policy.nisab = "silver";
    model.prices[0] = {
      ...model.prices[0],
      kind: "silver",
      value: { min: "1", max: "2" },
    };
    model.prices.push({
      ...model.prices[0],
      id: "daily",
      from: DUE,
      to: DUE,
      basis: "dated",
      value: fixed("1"),
    });
    model.continuity = [
      {
        id: "known",
        poolId: "main",
        from: START,
        to: civil(ordinal(DUE) - 1),
        note: "",
      },
    ];
    const result = calculate(model, bundled);
    const row = result.pools[0].audit[0];
    expect(row.evidence.threshold.band).toEqual(point(595n * SCALE));
    expect(row.evidence.periodThreshold?.band.hi).toBe(1190n * SCALE);
    expect(row.evidence.continuous).toBe(false);
    expect(result.pools[0].totals.outstanding).toEqual({
      lo: 0n,
      hi: 20n * COST_SCALE,
    });
  });

  it("withholds exactness when linked ranges are relaxed even if the outstanding interval collapses", () => {
    const model = example({ min: "10", max: "30" });
    model.flows = [
      {
        id: "flow",
        poolId: "main",
        date: civil(ordinal(START) + 1),
        kind: "income",
        value: fixed("1"),
        note: "",
      },
    ];
    const result = calculate(model, bundled);
    expect(result.status).toBe("conditional");
    expect(result.pools[0].totals.outstanding).toEqual(point(0n));
  });
  it.each([
    ["0", 0n],
    ["4249.99999999", 0n],
    ["4250", 425_000_000_000n],
    ["5000", 500_000_000_000n],
  ])(
    "compares exact monetary wealth %s to Nisab inclusively",
    (wealth, paid) => {
      const result = calculate(example(fixed(wealth)), bundled);
      expect(result.status).toBe("exact");
      expect(result.pools[0].totals.outstanding).toEqual(point(paid));
    },
  );

  it("uses the chosen monetary threshold, regardless of available data", () => {
    const model = example(fixed("1000"));
    model.prices.push({
      ...model.prices[0],
      id: "silver",
      kind: "silver",
      value: fixed("1"),
    });
    expect(calculate(model, bundled).pools[0].totals.assessed).toEqual(
      point(0n),
    );
    for (const nisab of ["silver", "lower"] as const) {
      model.policy.nisab = nisab;
      expect(calculate(model, bundled).pools[0].totals.assessed).toEqual(
        point(25n * COST_SCALE),
      );
    }
  });

  it("uses fine mass for 18-karat gold, keeps gram liabilities and values settlement separately", () => {
    const model = example();
    model.pools[0].unit = "gold";
    model.continuity = [
      { id: "continuous", poolId: "main", from: START, to: DUE, note: "" },
    ];
    model.observations = [
      {
        ...observation(DUE, unknownRange()),
        complete: true,
        assets: [
          {
            category: "gold",
            treatment: "include",
            unit: "g",
            value: fixed("120"),
            fineness: 7500,
            note: "18 karat",
          },
        ],
      },
    ];
    const result = calculate(model, bundled).pools[0];
    expect(result.totals.assessed).toEqual(point(90n * SCALE));
    expect(result.settlementEur).toEqual(point((1125n * COST_SCALE) / 10n));
    expect(result.audit[0].historicalEur).toEqual(result.settlementEur);
  });

  it("implements the 595 g physical silver threshold independently of EUR quotes", () => {
    const model = example(fixed("595"));
    model.pools[0].unit = "silver";
    model.prices = [];
    const result = calculate(model, bundled);
    expect(result.status).toBe("exact");
    expect(result.pools[0].totals.assessed).toEqual(point(595n * SCALE));
    expect(result.pools[0].settlementEur).toBeUndefined();
  });

  it("values only explicitly included portions across categories and leaves unresolved assets unresolved", () => {
    const model = example({ min: "4250", max: "20000" });
    model.observations = [
      {
        ...observation(DUE, unknownRange()),
        complete: true,
        assets: [
          {
            category: "gold",
            treatment: "include",
            unit: "g",
            value: fixed("100"),
            fineness: 7500,
            note: "",
          },
          {
            category: "cash",
            treatment: "include",
            unit: "EUR",
            value: fixed("2000"),
            fineness: 10000,
            note: "",
          },
          {
            category: "shares",
            treatment: "include",
            unit: "EUR",
            value: fixed("1000"),
            fineness: 10000,
            note: "Confirmed eligible portion",
          },
          {
            category: "interest",
            treatment: "exclude",
            unit: "EUR",
            value: fixed("500"),
            fineness: 10000,
            note: "",
          },
          {
            category: "crypto",
            treatment: "exclude",
            unit: "EUR",
            value: fixed("900"),
            fineness: 10000,
            note: "",
          },
        ],
      },
    ];
    expect(calculate(model, bundled).pools[0].totals.assessed).toEqual(
      point(6750n * SCALE),
    );
    model.observations[0].assets[4].treatment = "unresolved";
    expect(calculate(model, bundled).status).toBe("unresolved");
  });

  it("does not apply an unpaid-debt offset or silently accept already-netted debt", () => {
    const model = example(fixed("8000"));
    model.observations = [
      { ...observation(DUE, fixed("8000")), principalDebt: "6000" },
    ];
    expect(calculate(model, bundled).pools[0].totals.assessed).toEqual(
      point(200n * COST_SCALE),
    );
    model.observations[0].nettedDebt = true;
    expect(calculate(model, bundled).status).toBe("unresolved");
  });
});

describe("Hawl histories and conservative bounds", () => {
  it("honors exact observations and rejects contradictory or duplicated evidence", () => {
    const model = example({ min: "5000", max: "10000" });
    model.observations.push(observation(DUE, fixed("6400")));
    expect(calculate(model, bundled).pools[0].totals.assessed).toEqual(
      point(160n * COST_SCALE),
    );
    model.observations[0].total = fixed("4000");
    expect(calculate(model, bundled).status).toBe("infeasible");
    model.observations.push(observation(DUE, fixed("8000"), "duplicate-day"));
    expect(saveSchema.safeParse(model).success).toBe(false);
  });

  it("tracks resets after temporary decreases and complete depletion", () => {
    for (const low of ["0", "4200"]) {
      const model = example();
      model.constraints = [
        {
          id: "early",
          poolId: "main",
          from: START,
          to: "2025-01-01",
          total: fixed("5000"),
          note: "",
        },
        {
          id: "break",
          poolId: "main",
          from: "2025-01-02",
          to: "2025-01-02",
          total: fixed(low),
          note: "",
        },
        {
          id: "restart",
          poolId: "main",
          from: "2025-01-03",
          to: DUE,
          total: fixed("5000"),
          note: "",
        },
      ];
      expect(calculate(model, bundled).pools[0].totals.assessed).toEqual(
        point(0n),
      );
    }
  });

  it("charges repeated cycles and does not infer a puberty date or discharge unpaid Zakat", () => {
    const model = example(fixed("8000"), START, "2026-06-17");
    expect(
      calculate(model, bundled).pools[0].audit.map((entry) => entry.date),
    ).toEqual([DUE, "2026-06-17"]);
    expect(calculate(model, bundled).pools[0].totals.outstanding).toEqual(
      point(400n * COST_SCALE),
    );
    const earlier = example(fixed("8000"), "1990-01-01", "1991-01-01");
    expect(calculate(earlier, bundled).pools[0].totals.outstanding).toEqual(
      point(200n * COST_SCALE),
    );
  });

  it("accepts a calendar correction and a confirmed due event only when reachable", () => {
    const model = example(fixed("8000"), START, "2025-06-28");
    model.events = [
      {
        id: "corrected",
        poolId: "main",
        date: "2025-06-28",
        nominal: DUE,
        note: "",
      },
    ];
    expect(
      calculate(model, bundled).pools[0].audit.map((entry) => entry.date),
    ).toEqual(["2025-06-28"]);
    delete model.events[0].nominal;
    expect(calculate(model, bundled).status).toBe("infeasible");
  });

  it("preserves independently acquired pools with separate Hawl starts", () => {
    const model = example(fixed("8000"));
    model.pools.push({
      id: "later",
      name: "Separate property",
      unit: "EUR",
      opening: "fresh",
    });
    model.constraints.push(
      {
        id: "before",
        poolId: "later",
        from: START,
        to: "2024-12-31",
        total: fixed("0"),
        note: "",
      },
      {
        id: "after",
        poolId: "later",
        from: "2025-01-01",
        to: DUE,
        total: fixed("5500"),
        note: "",
      },
    );
    expect(calculate(model, bundled).status).toBe("unresolved");
    model.policy.independent = true;
    expect(
      calculate(model, bundled).pools.map((entry) => entry.totals.assessed.lo),
    ).toEqual([200n * COST_SCALE, 0n]);
  });

  it("allows unknown opening ages and no continuity from two below-Nisab points", () => {
    const model = example(undefined, START, "2026-06-17");
    model.observations = [
      observation(START, fixed("500"), "first"),
      observation("2026-06-17", fixed("500"), "last"),
    ];
    const result = calculate(model, bundled);
    expect(result.status).toBe("unbounded");
    expect(result.pools[0].totals.outstanding).toEqual({ lo: 0n, hi: null });
    model.period.to = START;
    model.pools[0].opening = "unknown";
    model.observations = [observation(START, fixed("8000"))];
    expect(calculate(model, bundled).pools[0].totals.outstanding).toEqual({
      lo: 0n,
      hi: 200n * COST_SCALE,
    });
  });

  it("does not extrapolate or add category maxima from different observations", () => {
    const model = example();
    model.observations = [
      observation(START, fixed("10000"), "opening"),
      observation(DUE, fixed("10000"), "closing"),
    ];
    const result = calculate(model, bundled);
    expect(result.pools[0].totals.outstanding).toEqual({
      lo: 0n,
      hi: 250n * COST_SCALE,
    });
    model.period.to = "2025-06-28";
    model.prices[0].to = model.period.to;
    expect(calculate(model, bundled).status).toBe("unbounded");
  });

  it("distinguishes point evidence from a continuous coverage assertion", () => {
    const model = example();
    for (let day = ordinal(START); day <= ordinal(DUE); day++)
      model.observations.push(
        observation(civil(day), fixed("8000"), "o" + day),
      );
    expect(calculate(model, bundled).pools[0].totals.outstanding).toEqual({
      lo: 0n,
      hi: 200n * COST_SCALE,
    });
    model.continuity = [
      { id: "attestation", poolId: "main", from: START, to: DUE, note: "" },
    ];
    expect(calculate(model, bundled).pools[0].totals.outstanding).toEqual(
      point(200n * COST_SCALE),
    );
  });

  it("keeps historical prices missing and distinguishes finite partial results", () => {
    const model = example(fixed("8000"));
    model.prices = [];
    expect(calculate(model, bundled).status).toBe("insufficient");
    expect(calculate(model, bundled).pools[0].totals.outstanding).toEqual({
      lo: 0n,
      hi: 200n * COST_SCALE,
    });
  });

  it("validates a zero-net internal transfer and rejects inconsistent reconstructed balances", () => {
    const model = example();
    model.observations = [observation(START, fixed("10000"))];
    model.flows = [
      {
        id: "transfer",
        poolId: "main",
        date: "2024-07-09",
        kind: "transfer",
        value: fixed("10000"),
        note: "",
      },
    ];
    model.period.to = "2024-07-09";
    model.observations.push(
      observation(model.period.to, fixed("10000"), "next"),
    );
    expect(calculate(model, bundled).status).toBe("exact");
    model.observations[1].total = fixed("20000");
    expect(calculate(model, bundled).status).toBe("infeasible");
  });
});

describe("payment allocation", () => {
  it("keeps explicitly incomplete historical payment records from becoming a confirmed zero", () => {
    const model = example(fixed("8000"));
    model.policy.paymentsComplete = false;
    const result = calculate(model, bundled);
    expect(result.pools[0].totals.outstanding).toEqual({
      lo: 0n,
      hi: 200n * COST_SCALE,
    });
    expect(result.pools[0].totals.assessed).toEqual(point(200n * COST_SCALE));
  });

  it("handles partial, full, excess, charity and verified advances without double deductions", () => {
    const model = example(fixed("8000"), START, "2026-06-17");
    model.payments = [
      credit(fixed("70")),
      { ...credit(fixed("500")), id: "gift", kind: "charity" },
    ];
    expect(calculate(model, bundled).pools[0].totals.outstanding).toEqual(
      point(330n * COST_SCALE),
    );
    model.payments[0].value = fixed("200");
    expect(calculate(model, bundled).pools[0].totals.outstanding).toEqual(
      point(200n * COST_SCALE),
    );
    model.payments[0].value = fixed("300");
    expect(calculate(model, bundled).pools[0].totals.outstanding).toEqual(
      point(200n * COST_SCALE),
    );
    model.payments[0] = {
      ...credit(fixed("30"), "2025-06-01"),
      kind: "advance",
    };
    expect(calculate(model, bundled).pools[0].totals.outstanding).toEqual(
      point(370n * COST_SCALE),
    );
    model.payments[0].confirmed = false;
    expect(calculate(model, bundled).pools[0].totals.outstanding).toEqual({
      lo: 370n * COST_SCALE,
      hi: 400n * COST_SCALE,
    });
  });

  it("handles date intervals and unallocated payments as possible credit only", () => {
    const model = example(fixed("8000"));
    model.payments = [{ ...credit(fixed("20")), to: "2025-06-28" }];
    expect(calculate(model, bundled).pools[0].totals.outstanding).toEqual({
      lo: 180n * COST_SCALE,
      hi: 200n * COST_SCALE,
    });
    model.payments[0] = {
      ...credit(fixed("20")),
      kind: "unallocated",
      from: undefined,
      to: undefined,
      due: undefined,
    };
    const pool = calculate(model, bundled).pools[0];
    expect(pool.totals.outstanding).toEqual({
      lo: 180n * COST_SCALE,
      hi: 200n * COST_SCALE,
    });
    expect(pool.totals.credited).toEqual(point(0n));
  });
});

describe("independent exhaustive oracle", () => {
  it("encloses and attains extrema in small daily wealth problems", () => {
    const chain = (steps: number[][], payment: number) => {
      let lo = Number.POSITIVE_INFINITY;
      let hi = 0;
      const days = 359;
      function visit(index: number, anchor: number, total: number) {
        if (index === days) {
          lo = Math.min(lo, total);
          hi = Math.max(hi, total);
          return;
        }
        const options = steps[index] ?? [86];
        for (const wealth of options) {
          if (wealth < 85) visit(index + 1, -1, total);
          else if (anchor < 0) visit(index + 1, index, total);
          else {
            // First Muharram 1446 to first Muharram 1447 is 354 days per USNO.
            // Every possible first crossing here is in that same week.
            const due = index - anchor === 354;
            visit(
              index + 1,
              anchor,
              total +
                (due ? Math.max(0, wealth - (index === 354 ? payment : 0)) : 0),
            );
          }
        }
      }
      visit(0, -1, 0);
      return [lo, hi];
    };
    const ranges = fc
      .tuple(fc.integer({ min: 84, max: 86 }), fc.integer({ min: 84, max: 86 }))
      .map((pair) => [Math.min(...pair), Math.max(...pair)] as const);
    fc.assert(
      fc.property(
        fc.array(ranges, { minLength: 7, maxLength: 7 }),
        fc.integer({ min: 0, max: 5 }),
        (values, payment) => {
          const end = civil(ordinal(START) + 358);
          const model = example({ min: "84", max: "86" }, START, end);
          model.pools[0].unit = "gold";
          model.policy.basis = "daily";
          const chosen = [0, 1, 2, 3, 354, 355, 356];
          const steps: number[][] = [];
          const date = (index: number) => civil(ordinal(START) + index);
          for (let i = 0; i <= 358; i++) {
            const [min, max] = values[chosen.indexOf(i)] ?? [86, 86];
            model.observations.push(
              observation(
                date(i),
                { min: String(min), max: String(max) },
                "day" + i,
              ),
            );
            steps[i] = Array.from({ length: max - min + 1 }, (_, j) => min + j);
          }
          model.payments = [
            { ...credit(fixed(String(payment / 40))), unit: "gold" },
          ];
          const answer = calculate(model, bundled);
          const [lo, hi] = chain(steps, payment);
          expect(answer.pools[0].totals.outstanding).toEqual({
            lo: BigInt(lo) * SCALE,
            hi: BigInt(hi) * SCALE,
          });
          model.observations.reverse();
          expect(calculate(model, bundled)).toEqual(answer);
        },
      ),
      { numRuns: 55 },
    );
  });

  it("rounds endpoints outward without losing fractional cents", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 20n }), (value) => {
        const parse = (input: string) => ticks(input.replaceAll(",", "")) * 40n;
        expect(parse(displayAmount(value, COST_SCALE, 2))).toBeLessThanOrEqual(
          value,
        );
        expect(
          parse(displayAmount(value, COST_SCALE, 2, true)),
        ).toBeGreaterThanOrEqual(value);
      }),
    );
  });
});
