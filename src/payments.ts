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
import type { Payment, Pool, Save } from "./schema";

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
          "No admissible credit date for payment linked to " + civil(due) + ".",
        );
      continue;
    }
    const translated = convert(
      payment,
      pool,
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
        "An approximate payment has no guaranteed credit amount.",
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
  pool: Pool,
  market: Market,
  from: number,
  to: number,
) {
  const value = band(payment.value);
  if (pool.unit === payment.unit || value.hi === 0n)
    return { value, sources: [] };
  if (payment.unit !== "USD" || pool.unit !== "EUR")
    return {
      value: UNKNOWN,
      sources: [],
      missing: "A cross-unit payment needs explicit settlement review.",
    };
  if (!Number.isFinite(from) || to - from > 366) {
    return {
      value: UNKNOWN,
      sources: [],
      missing: "A USD payment needs a narrower historical date range.",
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
      ? "USD payment has missing dated exchange-rate evidence."
      : undefined,
  };
}
