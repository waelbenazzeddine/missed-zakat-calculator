import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  candidateDates,
  dateWindowText,
  parseDateWindow,
  reviewStart,
  workingDate,
} from "../../src/approximate-date";
import { annualDates, newAnnualRow } from "../../src/annual";
import { COST_SCALE, SCALE } from "../../src/quantity";
import {
  asDecimal,
  centralChoices,
  defaultAssistance,
  projectWealth,
} from "../../src/reconstruction";
import { compareAnnual, differences } from "../../src/scenarios";
import { saveSchema, type AnnualRow, type Save } from "../../src/schema";
import { readSave } from "../../src/storage";
import { bundled, credit, DUE, example, fixed, START } from "./fixtures";

const second = "2026-06-17";
const eur = (amount: number) => BigInt(amount) * COST_SCALE;
const balance = (date: string, value: string, known = false): AnnualRow => ({
  ...newAnnualRow(date, known),
  wealth: { kind: "exact", value: fixed(value) },
});
function model(from = START, to = second, known = false): Save {
  const input = example(undefined, from, to);
  input.annual = {
    started: true,
    schedule: known ? "known" : "estimate",
    rows: [],
    interruptions: [],
    assistance: structuredClone(defaultAssistance),
  };
  return input;
}
function event(
  id: string,
  when: string,
  kind: NonNullable<
    NonNullable<Save["annual"]>["assistance"]
  >["events"][number]["kind"],
  value: string,
) {
  return {
    id,
    when: parseDateWindow(when),
    kind,
    value: fixed(value),
    note: "",
  };
}

describe("historical date uncertainty", () => {
  it("preserves Gregorian, Hijri, month, year and arbitrary range inputs", () => {
    expect(parseDateWindow("2024-07-08").kind).toBe("gregorian");
    const hijri = parseDateWindow("AH 1446-01-01");
    expect(hijri.from).toBe(START);
    expect(dateWindowText(hijri)).toBe("AH 1446-01-01");
    expect(parseDateWindow("2024-02").to).toBe("2024-02-29");
    expect(workingDate(parseDateWindow("2019"))).toBe("2019-07-02");
    expect(
      workingDate(parseDateWindow("2019-04-04 to 2019-04-15", "2019-04-08")),
    ).toBe("2019-04-08");
    expect(reviewStart(parseDateWindow("2025"), "2025-02-05")).toBe(
      "2025-01-18",
    );
    expect(candidateDates(parseDateWindow("2024"))).toMatchObject({
      exhaustive: true,
      dates: expect.arrayContaining(["2024-02-29"]),
    });
    expect(
      candidateDates(parseDateWindow("2019-01-01 to 2023-01-01")).exhaustive,
    ).toBe(false);
    for (const bad of [
      "2025-02-29",
      "2024-13",
      "AH 1446-12-30",
      "2024-03-01 to 2024-01-01",
    ])
      expect(() => parseDateWindow(bad)).toThrow();
    expect(() => parseDateWindow("2019", "2020-01-01")).toThrow();
  });

  it("keeps the original 30th of Dhu al-Hijjah after a clipped anniversary", () => {
    const start = parseDateWindow("AH 1445-12-30");
    const input = model(start.from, "2026-12-31");
    expect(annualDates(input)).toEqual([
      parseDateWindow("AH 1446-12-29").from,
      parseDateWindow("AH 1447-12-30").from,
    ]);
  });

  it("evaluates every day in a short range and finds a non-monotone maximum", () => {
    const input = model("2024-07-09", "2025-06-29");
    input.annual!.start = parseDateWindow("2024-07-08 to 2024-07-10");
    input.annual!.rows = [
      balance("2025-06-27", "8000"),
      balance("2025-06-28", "20000"),
      balance("2025-06-29", "10000"),
    ];
    const comparison = compareAnnual(input, bundled);
    expect(comparison.schedules).toEqual({
      evaluated: 3,
      complete: 3,
      exhaustive: true,
      minCount: 1,
      maxCount: 1,
    });
    expect(comparison.higher?.start).toBe("2024-07-09");
    expect(comparison.lower?.report.total).toBe(eur(200));
    expect(comparison.higher?.report.total).toBe(eur(500));
    expect(differences(comparison.central, comparison.lower!)).toEqual([
      {
        date: "2025-06-27",
        reason: "Only on this schedule",
        change: undefined,
      },
      {
        date: "2025-06-28",
        reason: "Only on the central schedule",
        change: undefined,
      },
    ]);
  });

  it("counts alternative schedules that have different numbers of completed Hawls", () => {
    const input = model("2024-07-09", DUE);
    input.annual!.start = parseDateWindow("2024-07-08 to 2024-07-10");
    input.annual!.rows = [balance(DUE, "8000")];
    const comparison = compareAnnual(input, bundled);
    expect(comparison.schedules).toMatchObject({
      complete: 3,
      minCount: 0,
      maxCount: 1,
    });
    expect(comparison.impacts[0].impact).toBe(eur(200));
  });

  it("rejects shifted schedules that would replace or duplicate an established Hawl", () => {
    const input = model(START, "2025-06-29");
    input.annual!.start = parseDateWindow("2024-07-07 to 2024-07-09");
    input.annual!.rows = [
      balance(DUE, "8000", true),
      balance("2025-06-28", "12000"),
    ];
    input.annual!.assistance!.custom = { ...centralChoices, start: "late" };
    input.payments = [credit(fixed("35"))];

    const comparison = compareAnnual(input, bundled);
    expect(comparison.central.report.total).toBe(eur(165));
    expect(comparison.central.report.rows).toHaveLength(1);
    expect(comparison.central.report.rows[0].credit).toBe(eur(35));
    expect(comparison.custom?.report).toMatchObject({
      status: "insufficient",
      rows: [],
      issues: [expect.stringContaining(DUE)],
    });
    expect(comparison.schedules).toMatchObject({ evaluated: 3, complete: 1 });
    expect(comparison.lower).toBeUndefined();
    expect(comparison.confirmed.report.total).toBe(eur(165));
  });

  it("accepts different starts with the same reported recovery and keeps its linked credit", () => {
    const input = model();
    input.annual!.start = parseDateWindow("2024-07-07 to 2024-07-09");
    input.annual!.interruptions = [{ from: "2024-12-01", resumed: DUE }];
    input.annual!.rows = [balance(second, "8000", true)];
    input.payments = [{ ...credit(fixed("35"), second), due: second }];
    const comparison = compareAnnual(input, bundled);
    expect(comparison.schedules).toMatchObject({ evaluated: 3, complete: 3 });
    expect(comparison.lower?.report.rows.map((row) => row.date)).toEqual([
      second,
    ]);
    expect(comparison.higher?.report.total).toBe(eur(165));
  });
});

describe("reconstruction and input dependencies", () => {
  it("uses elapsed days, preserves exact observations and declines extrapolation", () => {
    const input = model("2019-01-01", "2025-12-31");
    input.annual!.rows = [
      balance("2019-01-01", "2000"),
      balance("2022-01-01", "5000"),
      balance("2025-01-01", "10000"),
    ];
    input.annual!.assistance!.method = "linear";
    const line = projectWealth(input);
    expect(asDecimal(line.at("2020-01-01").amount!.lo)).toBe("2999.08759124"); // 365 / 1096 of EUR 3,000
    expect(line.at("2022-01-01").amount?.lo).toBe(5000n * SCALE);
    expect(line.at("2025-01-02").amount).toBeUndefined();
    expect(line.at("1900-01-01").amount).toBeUndefined();
    expect(
      projectWealth(input, { ...centralChoices, method: "stable" }).at(
        "2020-01-01",
      ).amount?.lo,
    ).toBe(2000n * SCALE);
  });

  it("retains reported ranges and detects conflicts with exact balances", () => {
    const input = model();
    input.annual!.assistance!.limits = [
      {
        id: "limit",
        from: START,
        to: DUE,
        value: { min: "6500", max: "8500" },
        note: "",
      },
    ];
    expect(projectWealth(input).at(DUE).amount).toEqual({
      lo: 6500n * SCALE,
      hi: 8500n * SCALE,
    });
    input.annual!.rows = [balance(DUE, "10000")];
    expect(projectWealth(input).issues.join(" ")).toContain(
      "disagrees on 2025-06-27",
    );
    expect(compareAnnual(input, bundled).central.report.status).toBe(
      "insufficient",
    );
  });

  it("accounts for income saved, net movements, dates, transfers and independent wealth", () => {
    const input = model("2025-01-01");
    input.annual!.rows = [balance("2025-01-31", "10000")];
    const help = input.annual!.assistance!;
    help.method = "flows";
    help.coverage = { from: "2025-02-01", to: "2025-02-28" };
    help.events = [
      {
        ...event("salary", "2025-02-01", "monthly-income", "4000"),
        savingsRate: 25,
        through: "2025-02-28",
      },
      event("one", "2025-02-05", "gift", "500"),
      event("two", "2025-02-06", "expense", "250"),
      event("move", "2025-02-08", "transfer", "8000"),
      event("shares", "2025-02-09", "eligible-purchase", "3000"),
      event("independent", "2025-02-25", "inheritance", "28000"),
    ];
    expect(projectWealth(input).at("2025-02-28").amount?.lo).toBe(
      11250n * SCALE,
    );
    expect(projectWealth(input).at("2025-03-01").amount).toBeUndefined();
    help.events.push(event("loss", "2025-02-27", "expense", "20000"));
    expect(projectWealth(input).at("2025-02-28").issue).toContain("negative");
    input.annual!.rows.push(balance("2025-02-28", "11250"));
    expect(projectWealth(input).issues.join(" ")).toContain("do not reconcile");
    help.events.push({
      ...event("duplicate", "2025-02-01", "monthly-savings", "1000"),
      through: "2025-02-28",
    });
    expect(projectWealth(input).issues.join(" ")).toContain("overlap");
  });

  it("adjusts interpolation for a dated event without altering actual endpoints", () => {
    const input = model("2025-01-01");
    input.annual!.rows = [
      balance("2025-01-01", "10000"),
      balance("2025-07-01", "16000"),
    ];
    input.annual!.assistance!.method = "events";
    input.annual!.assistance!.events = [
      event("gift", "2025-04-01", "gift", "2000"),
    ];
    const line = projectWealth(input);
    expect(line.at("2025-05-01").amount?.lo).toBe(
      12000n * SCALE + (4000n * SCALE * 120n) / 181n,
    );
    expect(line.at("2025-07-01").amount?.lo).toBe(16000n * SCALE);
  });

  it("requires review or opt-in, honors rejection and restores edited scenarios", () => {
    const input = model();
    input.annual!.rows = [balance(START, "6000"), balance(second, "8000")];
    const help = input.annual!.assistance!;
    help.method = "linear";
    expect(compareAnnual(input, bundled).central.report.status).toBe("partial");
    help.reviews = [{ date: DUE, decision: "accepted" }];
    expect(compareAnnual(input, bundled).central.report.status).toBe(
      "estimate",
    );
    help.useProposals = true;
    help.reviews[0] = { date: DUE, decision: "rejected" };
    expect(compareAnnual(input, bundled).central.report.status).toBe("partial");
    help.reviews[0] = {
      date: DUE,
      decision: "edited",
      value: { min: "7200", max: "7600" },
    };
    help.custom = { ...centralChoices, wealth: "high" };
    const comparison = compareAnnual(input, bundled);
    expect(comparison.central.report.total).toBe(eur(385));
    expect(comparison.custom?.report.total).toBe(eur(390));
    expect(compareAnnual(readSave(JSON.stringify(input)), bundled)).toEqual(
      comparison,
    );
  });
});

describe("payment scenarios and sensitivity", () => {
  it("credits a possible payment at most once and only in the alternative", () => {
    const input = model(START, second, true);
    input.annual!.rows = [
      balance(DUE, "3200", true),
      balance(second, "8000", true),
    ];
    input.payments = [
      {
        ...credit({ min: "140", max: "150" }),
        kind: "unallocated",
        confirmed: false,
        due: undefined,
        from: undefined,
        to: undefined,
      },
    ];
    input.annual!.assistance!.custom = {
      ...centralChoices,
      payments: "earliest",
      paymentAmount: "high",
    };
    const result = compareAnnual(input, bundled);
    expect(result.central.report.total).toBe(eur(280));
    expect(result.custom?.possibleCredits).toMatchObject([
      { amount: eur(80), date: DUE },
    ]);
    expect(result.custom?.report.total).toBe(eur(200));
    expect(result.lower?.possibleCredits).toMatchObject([
      { amount: eur(150), date: second },
    ]);
    expect(result.lower?.report.total).toBe(eur(130));
    expect(
      result.impacts.find((row) => row.label === "Possible historical payments")
        ?.impact,
    ).toBe(eur(150));
  });

  it("uses at most one obligation's available balance for an unallocated receipt", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 200 }),
        fc.integer({ min: 1, max: 200 }),
        fc.integer({ min: 1, max: 300 }),
        (a, b, paid) => {
          const input = model(START, second, true);
          input.annual!.rows = [
            balance(DUE, String(a * 40), true),
            balance(second, String(b * 40), true),
          ];
          input.payments = [
            {
              ...credit(fixed(String(paid))),
              kind: "unallocated",
              confirmed: false,
              due: undefined,
              from: undefined,
              to: undefined,
            },
          ];
          const result = compareAnnual(input, bundled);
          expect(result.central.report.total).toBe(eur(a + b));
          expect(result.lower?.possibleCredits).toHaveLength(1);
          expect(result.lower?.report.total).toBe(
            eur(a + b - Math.min(paid, Math.max(a, b))),
          );
        },
      ),
      { numRuns: 20 },
    );
  });

  it("keeps linked and cutoff rules and flags incompatible units", () => {
    const input = model(START, second, true);
    input.annual!.rows = [
      balance(DUE, "8000", true),
      balance(second, "8000", true),
    ];
    input.payments = [
      { ...credit(fixed("40")), id: "confirmed" },
      {
        ...credit(fixed("99"), "2025-06-03"),
        id: "too-early",
        confirmed: false,
      },
      {
        ...credit(fixed("200"), "2026-06-18"),
        id: "too-late",
        confirmed: false,
      },
      { ...credit(fixed("100")), id: "metal", unit: "gold", confirmed: false },
      {
        ...credit(fixed("500")),
        id: "charity",
        kind: "charity",
        confirmed: false,
      },
    ];
    input.annual!.assistance!.custom = {
      ...centralChoices,
      payments: "latest",
    };
    const result = compareAnnual(input, bundled);
    expect(result.custom?.possibleCredits).toEqual([]);
    expect(result.custom?.report.total).toBe(eur(360));
    expect(result.custom?.report.issues.join(" ")).toContain("cross-unit");
  });

  it("ranks independent financial effects and captures a threshold discontinuity", () => {
    const input = model(START, DUE);
    input.annual!.rows = [
      {
        ...balance(DUE, "8000"),
        wealth: { kind: "range", value: { min: "8000", max: "9000" } },
      },
    ];
    input.payments = [credit({ min: "0", max: "50" })];
    const result = compareAnnual(input, bundled);
    expect(result.impacts.map((row) => row.impact)).toEqual([eur(50), eur(25)]);
    input.annual!.rows[0].wealth!.value = { min: "4200", max: "4300" };
    input.payments = [];
    expect(compareAnnual(input, bundled).impacts[0].impact).toBe(4300n * SCALE);
  });

  it("compares supplied monthly assumptions with dated valuation using the same Nisab policy", () => {
    const input = model(START, DUE);
    input.annual!.rows = [balance(DUE, "4300")];
    input.prices.push({
      id: "monthly",
      kind: "gold",
      from: "2025-06-01",
      to: "2025-06-30",
      source: "User-specified monthly estimate",
      basis: "monthly-average",
      value: fixed("60"),
    });
    const comparison = compareAnnual(input, bundled);
    expect(comparison.central.report.total).toBe(4300n * SCALE);
    expect(comparison.lower?.report.total).toBe(0n);
    expect(
      comparison.impacts.find(
        (row) => row.label === "Dated and monthly valuations",
      )?.impact,
    ).toBe(4300n * SCALE);
  });

  it("recalculates the schedule after recovery and keeps missing effects unresolved", () => {
    const input = model(START, "2026-03-21");
    input.annual!.rows = [balance("2026-03-21", "8000")];
    input.annual!.interruptions = [
      {
        from: "2025-03-01",
        resumed: "2025-04-01",
        recovery: parseDateWindow("2025-04-01 to 2025-04-02", "2025-04-01"),
      },
    ];
    const result = compareAnnual(input, bundled);
    expect(result.central.report.total).toBe(eur(200));
    expect(
      result.impacts.find((row) => row.label.startsWith("Savings recovery"))
        ?.impact,
    ).toBe(eur(200));
    input.annual!.rows = [];
    expect(
      compareAnnual(input, bundled).impacts.some(
        (row) => row.impact === undefined,
      ),
    ).toBe(true);
  });

  it("preserves an earlier V2.1 convention as an explicit assumption and rejects tampered windows", () => {
    const input = model("2019-01-01", "2024-01-01");
    input.annual!.yearOnly = true;
    const migrated = readSave(JSON.stringify(input));
    expect(migrated.annual!.start).toMatchObject({
      kind: "year",
      preferred: "2019-01-01",
    });
    expect(migrated.period.from).toBe("2019-01-01");
    migrated.annual!.start!.to = "2020-04-01";
    expect(saveSchema.safeParse(migrated).success).toBe(false);
  });

  it("preserves the recovery question from an imported V2.1 balance range crossing Nisab", () => {
    const input = model();
    delete input.annual!.assistance;
    input.annual!.rows = [
      {
        ...balance(DUE, "4300"),
        wealth: { kind: "range", value: { min: "4200", max: "4400" } },
      },
      balance(second, "8000"),
    ];
    const result = compareAnnual(readSave(JSON.stringify(input)), bundled);
    expect(result.central.report.status).toBe("partial");
    expect(result.central.report.rows[1].issue).toContain(
      "reached Nisab again",
    );
    expect(result.central.report.total).toBe(4300n * SCALE);
  });
});
