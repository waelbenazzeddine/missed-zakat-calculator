import { anniversary, civil, ordinal, toHijri } from "./calendar";
import {
  market,
  priceConflict,
  type FxDataset,
  type MetalDataset,
  type Quote,
} from "./market";
import { ledger, paymentAssessment } from "./payments";
import { band, ticks, ZERO } from "./quantity";
import type { AnnualRow, Payment, Save } from "./schema";

export function annualScope(model: Save): Save {
  return model.annual?.reviewPeriod
    ? { ...model, period: model.annual.reviewPeriod }
    : model;
}

export function annualDates(model: Save): string[] {
  const plan = model.annual!;
  if (!plan.started) return [];
  const { from, to } = model.period;
  if (plan.schedule === "known")
    return plan.rows
      .map((row) => row.date)
      .filter((date) => date >= from && date <= to)
      .sort();

  const dates: string[] = [];
  let start: string | undefined = from;
  const offset = model.policy.offsets[0];
  for (const window of [...plan.interruptions, undefined]) {
    if (window?.resumed && window.resumed <= from) continue;
    if (!start) break;
    const anchor = toHijri(ordinal(start), offset);
    for (let year = anchor.year + 1; ; year++) {
      const date = civil(anniversary(anchor, year, offset));
      if (date > to || (window && date >= window.from)) break;
      dates.push(date);
    }
    start = window?.resumed;
  }
  return dates;
}

export function newAnnualRow(date: string, known: boolean): AnnualRow {
  return { date, eligibility: known ? "established" : "estimate", note: "" };
}

export type AssessedRow = {
  date: string;
  basis: string;
  threshold?: Quote;
  outstanding?: bigint;
  assessed?: bigint;
  range?: [bigint, bigint];
  credit?: bigint;
  issue?: string;
  sensitivity?: boolean;
};

export type AnnualResult = {
  status: "exact" | "estimate" | "partial" | "insufficient";
  total?: bigint;
  range?: [bigint, bigint];
  rows: AssessedRow[];
  issues: string[];
};

export function prepareAnnual(
  model: Save,
  data: FxDataset,
  metals?: MetalDataset,
) {
  const mismatch =
    model.dataset !== data.metadata.version ||
    (model.metalDataset && model.metalDataset !== metals?.version);
  const prices = market(
    { ...model, policy: { ...model.policy, fx: "closure-reference" } },
    data,
    metals,
  );
  const thresholds = [new Map<string, Quote>(), new Map<string, Quote>()];
  return {
    issue: mismatch
      ? "Load the market data saved with this calculation or explicitly use different data."
      : priceConflict(model),
    prices,
    threshold(date: string, preferMonthly: boolean) {
      const cache = thresholds[preferMonthly ? 1 : 0];
      let quote = cache.get(date);
      if (!quote) {
        quote = prices.nisab(date, false, true, preferMonthly);
        cache.set(date, quote);
      }
      return quote;
    },
  };
}

export function isLinkedCredit(
  entry: Payment,
  pool: string,
  dates: Set<string>,
  cutoff: string,
) {
  return Boolean(
    entry.poolId === pool &&
    entry.confirmed &&
    entry.due &&
    dates.has(entry.due) &&
    (entry.kind === "zakat" || entry.kind === "advance") &&
    entry.from &&
    entry.to &&
    entry.to <= cutoff &&
    (entry.kind === "advance" ? entry.to < entry.due : entry.from >= entry.due),
  );
}

export function estimateAnnual(
  model: Save,
  data: FxDataset,
  metals?: MetalDataset,
  prepared = prepareAnnual(model, data, metals),
  priceSide: "low" | "central" | "high" = "central",
  preferMonthly = false,
): AnnualResult {
  const plan = model.annual!;
  const empty = (issue: string): AnnualResult => ({
    status: "insufficient",
    rows: [],
    issues: [issue],
  });
  if (!plan.started) return empty("Enter the period you want to review.");
  if (prepared.issue) return empty(prepared.issue);

  const known = plan.schedule === "known";
  const dates = annualDates(model);
  if (!dates.length && known)
    return empty("Add the dates when Zakat actually fell due.");
  const datesSet = new Set(dates);
  const entries = new Map(plan.rows.map((row) => [row.date, row]));
  const issues: string[] = [];
  const openInterruption = known
    ? undefined
    : plan.interruptions.find(
        (row) =>
          !row.resumed &&
          row.from <= model.period.to &&
          (!row.belowThrough || row.belowThrough < model.period.to),
      );
  if (openInterruption)
    issues.push(
      "Enter when savings reached Nisab again after " +
        openInterruption.from +
        ", or confirm that they stayed below Nisab through the review date.",
    );
  const stale = plan.rows.filter((row) => !datesSet.has(row.date));
  if (stale.length)
    issues.push(
      "Review saved balances outside the current schedule. They may belong to a different date.",
    );
  if (!known && !dates.length && !openInterruption)
    issues.push(
      "The dates you entered leave no completed lunar year. Review the first date and interruptions if you remember an earlier obligation.",
    );

  const pool = model.pools.find((row) => row.unit === "EUR");
  if (!pool || model.pools.length !== 1)
    return empty(
      "This workflow uses one pool of euro savings. Review separate or physical metal pools in Advanced calculation.",
    );
  const prices = prepared.prices;
  const paymentEnd = plan.paymentsThrough ?? model.period.to;
  const confirmed = model.payments.filter((entry) =>
    isLinkedCredit(entry, pool.id, datesSet, paymentEnd),
  );
  const payments = ledger(
    {
      ...model,
      period: { ...model.period, to: paymentEnd },
      payments: confirmed,
    },
    pool,
    prices,
    true,
  );
  const eligiblePayments = new Set(confirmed);
  const needsPaymentReview =
    model.payments.some((entry) => {
      if (entry.kind === "charity" || eligiblePayments.has(entry)) return false;
      return !(
        entry.due &&
        (entry.due < model.period.from || entry.due > model.period.to)
      );
    }) || payments.issues.length > 0;
  if (needsPaymentReview)
    issues.push(
      "Some payments need review. The calculation credits confirmed Zakat with a valid date window and a matching obligation.",
    );
  if (!model.policy.paymentsComplete)
    issues.push(
      "Review past Zakat payments. Additional eligible payments could reduce the amount shown.",
    );

  let exact =
    known &&
    model.policy.paymentsComplete &&
    !needsPaymentReview &&
    !confirmed.some((entry) => entry.approximate);
  const rows: AssessedRow[] = [];
  let total = 0n;
  let lower = 0n;
  let upper = 0n;
  let needsRecovery = false;
  let previous = model.period.from;
  for (const date of dates) {
    const entry = entries.get(date) ?? newAnnualRow(date, known);
    const threshold = prepared.threshold(date, preferMonthly);
    if (
      plan.interruptions.some(
        ({ resumed }) => resumed && resumed > previous && resumed < date,
      )
    )
      needsRecovery = false;
    previous = date;
    if (entry.eligibility === "established") needsRecovery = false;
    const row: AssessedRow = { date, basis: "", threshold };
    rows.push(row);
    const credit = payments.linked.get(ordinal(date)) ?? ZERO;
    if (entry.eligibility === "none") {
      row.basis = "No obligation reported";
      row.outstanding = 0n;
      row.assessed = 0n;
      if (!known) needsRecovery = true;
      if (credit.hi !== 0n) {
        exact = false;
        issues.push(
          "Review the payment linked to " +
            date +
            ", where no obligation was reported.",
        );
      }
      continue;
    }
    if (
      entry.eligibility === "review" ||
      (entry.eligibility === "estimate" && needsRecovery)
    ) {
      row.issue =
        "Confirm when savings reached Nisab again, or enter a known due date.";
      needsRecovery = true;
      continue;
    }
    if (!entry.wealth) {
      row.issue =
        "Enter the savings you remember or check a statement near this date.";
      continue;
    }
    const savings = band(entry.wealth.value);
    const recent = entry.recent ? ticks(entry.recent) : 0n;
    const fixedEligibility = entry.eligibility === "established";
    const lowerThreshold = threshold.band.lo;
    const upperThreshold = threshold.band.hi;
    if (fixedEligibility && savings.hi === recent) {
      row.issue =
        "Check the balance and younger savings. No eligible amount remains for the reported obligation.";
      continue;
    }
    if (
      !fixedEligibility &&
      upperThreshold !== null &&
      upperThreshold < lowerThreshold
    ) {
      row.issue =
        "The price records for this date disagree. Review the quotes.";
      continue;
    }
    if (
      !fixedEligibility &&
      (threshold.missing || upperThreshold === null) &&
      savings.hi !== 0n
    ) {
      row.issue =
        "Load historical metal prices or enter a dated quote for this assessment.";
      continue;
    }
    if (credit.hi === null) {
      row.issue = "A linked payment needs a usable valuation or amount.";
      continue;
    }
    const midpoint = (savings.lo + savings.hi!) / 2n;
    const benchmark =
      priceSide === "low"
        ? lowerThreshold
        : priceSide === "high"
          ? (upperThreshold ?? lowerThreshold)
          : (lowerThreshold + (upperThreshold ?? lowerThreshold)) / 2n;
    const assess = (wealth: bigint, target: bigint) =>
      fixedEligibility || (wealth > 0n && wealth >= target)
        ? wealth - recent
        : 0n;
    const assessment = assess(midpoint, benchmark);
    row.assessed = assessment;
    const lowest = assess(savings.lo, upperThreshold ?? lowerThreshold);
    const highest = assess(savings.hi!, lowerThreshold);
    const plausibleCredit = (credit.lo + credit.hi) / 2n;
    const line = (assessed: bigint, paid: bigint) =>
      paymentAssessment({ lo: assessed, hi: assessed }, { lo: paid, hi: paid });
    row.outstanding = line(assessment, plausibleCredit).outstanding.lo;
    row.range = [
      line(lowest, credit.hi).outstanding.lo,
      line(highest, credit.lo).outstanding.lo,
    ];
    row.credit = line(assessment, plausibleCredit).credited.lo;
    row.basis = fixedEligibility
      ? "Completed Hawl reported"
      : midpoint > 0n && midpoint >= benchmark
        ? "Estimated eligibility"
        : "Below estimated Nisab";
    if (
      !fixedEligibility &&
      (savings.lo === 0n || savings.lo < (upperThreshold ?? lowerThreshold))
    )
      needsRecovery = true;
    if (!fixedEligibility && benchmark > 0n) {
      const distance =
        midpoint >= benchmark ? midpoint - benchmark : benchmark - midpoint;
      row.sensitivity =
        distance * 10n <= benchmark ||
        (savings.lo < (upperThreshold ?? lowerThreshold) &&
          savings.hi! >= lowerThreshold);
    }
    if (credit.lo * 40n > assessment)
      issues.push(
        "The payment on " +
          date +
          " exceeds the assessment. Excess is not carried to other dates.",
      );
    total += row.outstanding;
    lower += row.range[0];
    upper += row.range[1];
    exact &&=
      fixedEligibility &&
      entry.wealth.kind === "exact" &&
      credit.lo === credit.hi;
  }
  const answered = rows.filter((row) => row.outstanding !== undefined).length;
  if ((dates.length || openInterruption) && !answered)
    return { status: "insufficient", rows, issues };
  const partial =
    answered < dates.length || stale.length > 0 || Boolean(openInterruption);
  return {
    status: partial ? "partial" : exact ? "exact" : "estimate",
    total,
    range: !partial && lower !== upper ? [lower, upper] : undefined,
    rows,
    issues,
  };
}
