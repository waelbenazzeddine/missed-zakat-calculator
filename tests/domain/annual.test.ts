import { describe, expect, it } from "vitest";
import { annualDates, estimateAnnual, newAnnualRow } from "../../src/annual";
import { bundled, bundledMetals } from "../../src/dataset";
import { COST_SCALE, SCALE } from "../../src/quantity";
import type { AnnualRow, Save } from "../../src/schema";
import { credit, DUE, example, fixed, START } from "./fixtures";

const NEXT = "2026-06-17";
const euros = (whole: bigint) => whole * COST_SCALE;
const wealth = (
  date: string,
  value: string,
  kind: "exact" | "estimate" = "exact",
  known = true,
): AnnualRow => ({
  ...newAnnualRow(date, known),
  wealth: { kind, value: fixed(value) },
});
function plan(rows: AnnualRow[], known = false, end = DUE): Save {
  const model = example(undefined, START, end);
  model.annual = {
    started: true,
    schedule: known ? "known" : "estimate",
    rows,
    interruptions: [],
  };
  return model;
}

describe("retrospective monetary assessments", () => {
  it("uses each actual due-date balance at 1/40 without subtracting unpaid earlier liability", () => {
    // Ibn Uthaymin 7920: the same retained cash is assessed independently in each completed year.
    const model = plan(
      [wealth(DUE, "10000"), wealth(NEXT, "10000")],
      true,
      NEXT,
    );
    model.prices = [];
    expect(estimateAnnual(model, bundled)).toMatchObject({
      status: "exact",
      total: euros(500n),
    });
  });

  it("estimates what is remembered without promoting an exact observation to an exact schedule", () => {
    const model = plan(
      [
        wealth(DUE, "8000", "estimate", false),
        wealth(NEXT, "10000", "exact", false),
      ],
      false,
      NEXT,
    );
    expect(estimateAnnual(model, bundled)).toMatchObject({
      status: "estimate",
      total: euros(450n),
    });
    expect(annualDates(model)).toEqual([DUE, NEXT]);
    // Ibn Baz 11692: use the period the payer reasonably believes applies.
    const shortened = plan([wealth(DUE, "8000", "estimate", false)]);
    expect(estimateAnnual(shortened, bundled).total).toEqual(euros(200n));
  });

  it("uses savings remaining from salaries and excludes a known younger portion", () => {
    // Ibn Baz 17661 and 5787: assess retained savings at their own Hawl.
    const model = plan([{ ...wealth(DUE, "12000"), recent: "4000" }], true);
    expect(estimateAnnual(model, bundled).total).toEqual(euros(200n));
  });

  it("leaves a temporary independent windfall out of the parent Hawl", () => {
    // A one-day independent acquisition does not reach its own anniversary.
    const opening = plan([wealth(DUE, "5000")], true);
    const peakOnAssessment = plan(
      [{ ...wealth(DUE, "400005000"), recent: "400000000" }],
      true,
    );
    for (const model of [opening, peakOnAssessment])
      expect(estimateAnnual(model, bundled).total).toEqual(euros(125n));
  });

  it("restarts the year after a true decrease below Nisab and retains only later anniversaries", () => {
    const model = plan([], false, "2026-12-01");
    model.annual!.interruptions = [
      { from: "2025-03-01", resumed: "2025-04-01" },
    ];
    const [due] = annualDates(model);
    expect(due).toBe("2026-03-21");
    expect(annualDates(model)).toHaveLength(1);
    model.annual!.rows = [wealth(due, "8000", "estimate", false)];
    expect(estimateAnnual(model, bundled).total).toEqual(euros(200n));
    model.annual!.interruptions = [{ from: "2025-03-01" }];
    expect(annualDates(model)).toEqual([]);
    const unresolved = estimateAnnual(model, bundled);
    expect(unresolved.status).toBe("insufficient");
    expect(unresolved.total).toBeUndefined();
    expect(unresolved.issues.join(" ")).toContain(
      "reached Nisab again after 2025-03-01",
    );
    model.annual!.rows = [];
    model.annual!.interruptions = [
      { from: "2025-03-01", belowThrough: model.period.to },
    ];
    expect(estimateAnnual(model, bundled)).toMatchObject({
      status: "estimate",
      total: 0n,
    });
  });

  it("retains the same assessment when the same cash moves between the user's accounts", () => {
    // EUR 5,000 across two accounts remains EUR 5,000 after moving EUR 3,000 internally.
    const model = plan([wealth(DUE, "5000")], true);
    expect(estimateAnnual(model, bundled).total).toEqual(euros(125n));
  });

  it("reports a partial subtotal when the recovery date remains unknown after an assessed year", () => {
    const model = plan([wealth(DUE, "8000", "estimate", false)], false, NEXT);
    model.annual!.interruptions = [{ from: "2025-08-01" }];
    expect(estimateAnnual(model, bundled)).toMatchObject({
      status: "partial",
      total: euros(200n),
    });
  });

  it("caps confirmed credit on the linked date and leaves unallocated and charity amounts out", () => {
    const model = plan([wealth(DUE, "6000"), wealth(NEXT, "6000")], true, NEXT);
    model.annual!.paymentsThrough = "2026-10-01";
    model.payments = [
      credit(fixed("200"), "2026-08-01"),
      { ...credit(fixed("30")), id: "unclear", kind: "unallocated" },
      { ...credit(fixed("80")), id: "voluntary", kind: "charity" },
    ];
    const result = estimateAnnual(model, bundled);
    expect(result).toMatchObject({ total: euros(150n), status: "estimate" });
    expect(result.rows.map((row) => row.credit)).toEqual([euros(150n), 0n]);
  });

  it("uses the midpoint for a payment range and keeps the remaining endpoints separate", () => {
    const model = plan([wealth(DUE, "8000")], true);
    model.payments = [credit({ min: "30", max: "50" })];
    expect(estimateAnnual(model, bundled)).toMatchObject({
      status: "estimate",
      total: euros(160n),
      range: [euros(150n), euros(170n)],
    });
  });

  it("shows meaningful scenarios when the balance can fall on either side of the threshold", () => {
    const model = plan([
      {
        ...newAnnualRow(DUE, false),
        wealth: { kind: "range", value: { min: "4100", max: "4500" } },
      },
    ]);
    const result = estimateAnnual(model, bundled);
    expect(result.status).toBe("estimate");
    expect(result.total).toBe(4300n * SCALE);
    expect(result.range).toEqual([0n, 4500n * SCALE]);
    expect(result.rows[0].sensitivity).toBe(true);
  });

  it("does not extrapolate a missing balance or keep estimating after a possible unresolved interruption", () => {
    const unknown = plan([], false, NEXT);
    expect(estimateAnnual(unknown, bundled).status).toBe("insufficient");
    expect(estimateAnnual(unknown, bundled).total).toBeUndefined();
    const model = plan(
      [
        wealth(DUE, "10", "exact", false),
        wealth(NEXT, "5000", "estimate", false),
      ],
      false,
      NEXT,
    );
    expect(estimateAnnual(model, bundled)).toMatchObject({
      status: "partial",
      total: 0n,
    });
    expect(estimateAnnual(model, bundled).rows[1].issue).toContain(
      "reached Nisab again",
    );
  });

  it("uses dated bundled metal quotes automatically and keeps the market snapshot pinned", () => {
    const model = plan([wealth(DUE, "8000", "estimate", false)]);
    model.prices = [];
    model.policy.nisab = "lower";
    model.metalDataset = bundledMetals.version;
    expect(estimateAnnual(model, bundled).status).toBe("insufficient");
    const result = estimateAnnual(model, bundled, bundledMetals);
    expect(result.total).toBe(euros(200n));
    expect(result.rows[0].threshold?.provenance.join(" ")).toContain(
      "2025-06-27",
    );
  });
});
