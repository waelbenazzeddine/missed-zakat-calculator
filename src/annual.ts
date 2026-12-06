import { diagnostic } from "./i18n";
import { anniversary, civil, ordinal, toHijri } from "./calendar";
import {
  market,
  historicalRate,
  priceConflict,
  type FxDataset,
  type MetalDataset,
  type Quote,
} from "./market";
import { ledger, paymentAssessment } from "./payments";
import { band, product, ticks, UNKNOWN, ZERO } from "./quantity";
import { tr } from "./i18n";
import type { AnnualRow, Payment, Save } from "./schema";

export function annualScope(model: Save): Save {
  return model.annual?.reviewPeriod
    ? { ...model, period: model.annual.reviewPeriod }
    : model;
}

export function currencyLocked(model: Save) {
  const plan = model.annual;
  const help = plan?.assistance;
  return Boolean(
    model.payments.length ||
    model.observations.length ||
    model.constraints.length ||
    model.flows.length ||
    plan?.rows.some((row) => row.wealth || row.recent) ||
    help?.memories.length ||
    help?.events.length ||
    help?.limits.length ||
    help?.reviews.some((review) => review.value),
  );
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

export function omittedObligations(evidence: Save, dates: readonly string[]) {
  const plan = evidence.annual!;
  if (plan.schedule === "known") return [];
  const firstPossible = plan.start?.from ?? evidence.period.from;
  const schedule = new Set(dates);
  const established = new Set(
    plan.rows
      .filter((row) => row.eligibility === "established")
      .map((row) => row.date),
  );
  const cutoff = plan.paymentsThrough ?? evidence.period.to;
  const linkedDates = new Set(
    evidence.payments.flatMap((entry) => (entry.due ? [entry.due] : [])),
  );
  for (const payment of evidence.payments)
    if (isLinkedCredit(payment, evidence.pools[0].id, linkedDates, cutoff))
      established.add(payment.due!);
  return [...established]
    .filter(
      (date) =>
        date >= firstPossible &&
        date <= evidence.period.to &&
        !schedule.has(date),
    )
    .sort();
}

export const scheduleConflict = (date: string) =>
  diagnostic("annual.review_the_schedule_it_does_not_include", date);

export type AssessedRow = {
  date: string;
  basis: string;
  threshold?: Quote;
  outstanding?: bigint;
  assessed?: bigint;
  range?: [bigint, bigint];
  credit?: bigint;
  issue?: string;
  missing?: "balance" | "valuation";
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
  exchange?: FxDataset,
) {
  const currency = model.annual?.currency ?? "EUR";
  const mismatch =
    model.dataset !== data.metadata.version ||
    (model.metalDataset && model.metalDataset !== metals?.version) ||
    (model.annual?.currencyDataset &&
      model.annual.currencyDataset !== exchange?.metadata.version);
  const prices = market(
    { ...model, policy: { ...model.policy, fx: "closure-reference" } },
    data,
    metals,
  );
  const thresholds = [new Map<string, Quote>(), new Map<string, Quote>()];
  return {
    issue: mismatch
      ? diagnostic("annual.load_the_market_data_saved_with_this")
      : priceConflict(model),
    prices,
    threshold(date: string, preferMonthly: boolean) {
      const cache = thresholds[preferMonthly ? 1 : 0];
      let quote = cache.get(date);
      if (!quote) {
        const base = prices.nisab(date, false, true, preferMonthly);
        if (currency === "EUR" || base.missing) quote = base;
        else if (currency === "USD") {
          const conversion = prices.quote("usd", date);
          quote = {
            ...base,
            band: product(base.band, conversion.band),
            missing: conversion.missing,
            provenance: [...base.provenance, ...conversion.provenance],
          };
        } else {
          const rate = exchange && historicalRate(exchange, date, true);
          quote = rate
            ? {
                ...base,
                band: product(base.band, { lo: rate.rate, hi: rate.rate }),
                provenance: [
                  ...base.provenance,
                  `ECB ${currency}/EUR · ${rate.date}`,
                ],
              }
            : {
                ...base,
                band: UNKNOWN,
                missing: true,
                provenance: [
                  ...base.provenance,
                  tr(
                    `No historical ${currency}/EUR rate for ${date}.`,
                    `Aucun taux historique ${currency}/EUR pour le ${date}.`,
                    `لا يوجد سعر صرف تاريخي ${currency}/EUR بتاريخ ${date}.`,
                  ),
                ],
              };
        }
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
  const currency = plan.currency ?? "EUR";
  const empty = (issue: string): AnnualResult => ({
    status: "insufficient",
    rows: [],
    issues: [issue],
  });
  if (!plan.started)
    return empty(diagnostic("annual.enter_the_period_you_want_to_review"));
  if (prepared.issue) return empty(prepared.issue);

  const known = plan.schedule === "known";
  const dates = annualDates(model);
  const omitted = omittedObligations(model, dates);
  if (omitted.length)
    return {
      status: "insufficient",
      rows: [],
      issues: omitted.map(scheduleConflict),
    };
  if (!dates.length && known)
    return empty(diagnostic("annual.add_the_dates_when_zakat_actually_fell"));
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
      diagnostic(
        "annual.enter_when_savings_reached_nisab_again_after",
        openInterruption.from,
      ),
    );
  const stale = plan.rows.filter((row) => !datesSet.has(row.date));
  if (stale.length)
    issues.push(
      diagnostic("annual.review_saved_balances_outside_the_current_schedule"),
    );
  if (!known && !dates.length && !openInterruption)
    issues.push(diagnostic("annual.the_dates_you_entered_leave_no_completed"));

  const pool = model.pools.find((row) => row.unit === "EUR");
  if (!pool || model.pools.length !== 1)
    return empty(diagnostic("annual.this_workflow_uses_one_pool_of_euro"));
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
    currency,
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
      diagnostic("annual.some_payments_need_review_the_calculation_credits"),
    );
  if (!model.policy.paymentsComplete)
    issues.push(
      diagnostic(
        "annual.review_past_zakat_payments_additional_eligible_payments",
      ),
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
          diagnostic("annual.review_the_payment_linked_to_where_no", date),
        );
      }
      continue;
    }
    if (
      entry.eligibility === "review" ||
      (entry.eligibility === "estimate" && needsRecovery)
    ) {
      row.issue = tr(
        "Confirm when savings reached Nisab again, or enter a known due date.",
        "Précisez quand l’épargne est revenue au nisab ou saisissez une échéance connue.",
        "أكّد تاريخ بلوغ النصاب مجددًا أو أدخل موعد استحقاق معلومًا.",
      );
      needsRecovery = true;
      continue;
    }
    if (!entry.wealth) {
      row.missing = "balance";
      row.issue = tr(
        "Enter the savings you remember or check a statement near this date.",
        "Saisissez l’épargne dont vous vous souvenez ou consultez un relevé proche de cette date.",
        "أدخل المدخرات التي تتذكّرها أو راجع كشفًا قريبًا من هذا التاريخ.",
      );
      continue;
    }
    const savings = band(entry.wealth.value);
    const recent = entry.recent ? ticks(entry.recent) : 0n;
    const fixedEligibility = entry.eligibility === "established";
    const lowerThreshold = threshold.band.lo;
    const upperThreshold = threshold.band.hi;
    if (fixedEligibility && savings.hi === recent) {
      row.issue = tr(
        "Check the balance and younger savings. No eligible amount remains for the reported obligation.",
        "Vérifiez le solde et l’épargne récente. Aucun montant éligible ne reste pour l’échéance déclarée.",
        "راجع الرصيد والمدخرات الحديثة. لم يبق مبلغ زكوي للاستحقاق المدخل.",
      );
      continue;
    }
    if (
      !fixedEligibility &&
      upperThreshold !== null &&
      upperThreshold < lowerThreshold
    ) {
      row.issue = tr(
        "The price records for this date disagree. Review the quotes.",
        "Les cours saisis pour cette date se contredisent. Vérifiez-les.",
        "تتعارض سجلات الأسعار في هذا التاريخ. راجع الأسعار المدخلة.",
      );
      continue;
    }
    if (
      !fixedEligibility &&
      (threshold.missing || upperThreshold === null) &&
      savings.hi !== 0n
    ) {
      row.missing = "valuation";
      row.issue = tr(
        "Load historical metal prices or enter a dated quote for this assessment.",
        "Chargez des cours historiques des métaux ou saisissez un cours à cette échéance.",
        "حمّل أسعار المعادن التاريخية أو أدخل سعرًا مؤرخًا لهذا الاستحقاق.",
      );
      if (currency !== "EUR" && threshold.provenance.length)
        row.issue = threshold.provenance.join(" · ");
      continue;
    }
    if (credit.hi === null) {
      row.issue = tr(
        "A linked payment needs a usable valuation or amount.",
        "Il manque un montant ou une évaluation utilisable pour un paiement affecté.",
        "تحتاج الدفعة المرتبطة إلى مبلغ أو تقييم قابل للاحتساب.",
      );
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
      ? diagnostic("annual.completed_hawl_reported")
      : midpoint > 0n && midpoint >= benchmark
        ? diagnostic("annual.estimated_eligibility")
        : diagnostic("annual.below_estimated_nisab");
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
        diagnostic("annual.the_payment_on_exceeds_the_assessment_excess", date),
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
