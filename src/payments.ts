import { diagnostic } from "./i18n";
import { civil, ordinal } from "./calendar";
import type { Market } from "./market";
import {
  add,
  band,
  cappedCredit,
  deduct,
  factor,
  union,
  UNKNOWN,
  ZERO,
  type Band,
} from "./quantity";
import type { Payment, Pool, Save, Unit } from "./schema";

type CreditLedger = {
  linked: Map<number, Band>;
  unallocated: Band;
  issues: string[];
  sources: Map<number, string[]>;
};

export function paymentAssessment(assessed: Band, currencyCredit: Band) {
  const credit = factor(currencyCredit, 40n);
  return {
    assessed,
    credited: cappedCredit(assessed, credit),
    outstanding: deduct(assessed, credit),
  };
}

export function ledger(
  model: Save,
  pool: Pool,
  market: Market,
  includeEstimates = false,
  denomination: Unit = pool.unit,
): CreditLedger {
  const result: CreditLedger = {
    linked: new Map(),
    unallocated: ZERO,
    issues: [],
    sources: new Map(),
  };
  const last = ordinal(model.period.to);
  const first = ordinal(model.period.from);
  for (const payment of model.payments.filter(
    (entry) => entry.poolId === pool.id && entry.kind !== "charity",
  )) {
    if (
      payment.due &&
      (payment.due < model.period.from || payment.due > model.period.to)
    )
      continue;
    const due = payment.due && ordinal(payment.due);
    const advance = payment.kind === "advance";
    const from = payment.from
      ? ordinal(payment.from)
      : Number.NEGATIVE_INFINITY;
    const to = payment.to ? ordinal(payment.to) : Number.POSITIVE_INFINITY;
    const firstEligible = Math.max(
      from,
      due && payment.kind === "zakat" ? due : Number.NEGATIVE_INFINITY,
    );
    const lastEligible = Math.min(
      to,
      last,
      due && advance ? due - 1 : Number.POSITIVE_INFINITY,
    );
    if (firstEligible > lastEligible) {
      if (from <= last && due)
        result.issues.push(
          diagnostic(
            "payments.no_admissible_credit_date_for_payment_linked",
            civil(due),
          ),
        );
      continue;
    }
    const translated = convert(
      payment,
      denomination,
      market,
      firstEligible,
      lastEligible,
    );
    if (translated.missing) result.issues.push(translated.missing);
    const guaranteed =
      payment.confirmed &&
      payment.kind !== "unallocated" &&
      firstEligible === from &&
      lastEligible === to;
    const amount: Band =
      payment.approximate && !includeEstimates
        ? UNKNOWN
        : {
            lo: guaranteed ? translated.value.lo : 0n,
            hi: translated.value.hi,
          };
    if (payment.approximate && !includeEstimates)
      result.issues.push(
        diagnostic("payments.an_approximate_payment_has_no_guaranteed_credit"),
      );
    if (due && due >= first && payment.kind !== "unallocated") {
      result.linked.set(due, add(result.linked.get(due) ?? ZERO, amount));
      result.sources.set(
        due,
        [
          ...new Set([
            ...(result.sources.get(due) ?? []),
            ...translated.sources,
          ]),
        ].sort(),
      );
    } else {
      result.unallocated = add(result.unallocated, amount);
    }
  }
  return result;
}

function convert(
  payment: Payment,
  denomination: Unit,
  market: Market,
  from: number,
  to: number,
) {
  const value = band(payment.value);
  if (denomination === payment.unit || value.hi === 0n)
    return { value, sources: [] };
  if (payment.unit !== "USD" || denomination !== "EUR")
    return {
      value: UNKNOWN,
      sources: [],
      missing: diagnostic(
        "payments.cross_unit_payment_needs_explicit_settlement_review",
      ),
    };
  if (!Number.isFinite(from) || to - from > 366) {
    return {
      value: UNKNOWN,
      sources: [],
      missing: diagnostic(
        "payments.usd_payment_needs_narrower_historical_date_range",
      ),
    };
  }
  let envelope: Band | undefined;
  const sources = new Set<string>();
  let missing = false;
  for (let day = from; day <= to; day++) {
    const converted = market.dollarsToEur(value, civil(day));
    envelope = envelope ? union(envelope, converted.band) : converted.band;
    converted.provenance.forEach((entry) => sources.add(entry));
    missing ||= converted.missing;
  }
  return {
    value: envelope ?? UNKNOWN,
    sources: [...sources].sort(),
    missing: missing
      ? diagnostic("payments.usd_payment_has_missing_dated_exchange_rate")
      : undefined,
  };
}
