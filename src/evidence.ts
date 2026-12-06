import { diagnostic } from "./i18n";
import { civil, ordinal } from "./calendar";
import type { Asset, Pool, Save } from "./schema";
import {
  add,
  band,
  intersect,
  max,
  OUNCE,
  point,
  product,
  ratio,
  SCALE,
  UNKNOWN,
  ZERO,
  type Band,
} from "./quantity";
import { NISAB_MASS, type Market, type Quote } from "./market";

export type DayEvidence = {
  wealth: Band;
  threshold: Quote;
  periodThreshold?: Quote;
  continuous: boolean;
  required: boolean;
  method: string[];
  sources: string[];
  mustCharge: boolean;
  assets: string[];
};
type Change = { lo: bigint | null; hi: bigint | null };

const metal = (pool: Pool) => (pool.unit === "EUR" ? undefined : pool.unit);

function classify(
  item: Asset,
  pool: Pool,
  date: string,
  market: Market,
): Quote | undefined {
  if (item.treatment !== "include") return undefined;
  let amount = band(item.value);
  const known = () => ({
    band: amount,
    missing: false,
    continuous: false,
    provenance: [],
  });
  if (item.category === "gold" || item.category === "silver") {
    if (item.unit === "oz") {
      amount = ratio(amount, OUNCE * BigInt(item.fineness), SCALE * 10_000n);
    } else {
      amount = ratio(amount, BigInt(item.fineness), 10_000n);
    }
    if (pool.unit === item.category) return known();
    if (pool.unit !== "EUR") return undefined;
    if (amount.hi === 0n) return known();
    const price = market.quote(item.category, date);
    return { ...price, band: product(amount, price.band) };
  }
  if (pool.unit !== "EUR") return undefined;
  return item.unit === "USD" && amount.hi !== 0n
    ? market.dollarsToEur(amount, date)
    : known();
}

function addChanges(a: Change, b: Change): Change {
  return {
    lo: a.lo === null || b.lo === null ? null : a.lo + b.lo,
    hi: a.hi === null || b.hi === null ? null : a.hi + b.hi,
  };
}

function shift(a: Band, delta: Change): Band {
  return {
    lo: delta.lo === null ? 0n : max(0n, a.lo + delta.lo),
    hi: a.hi === null || delta.hi === null ? null : a.hi + delta.hi,
  };
}

export function evidence(
  model: Save,
  pool: Pool,
  market: Market,
  start: number,
  end: number,
) {
  const count = end - start + 1;
  const days: DayEvidence[] = Array.from({ length: count }, (_, index) => {
    const day = civil(start + index);
    const kind = metal(pool);
    const fixed = kind && {
      band: point(NISAB_MASS[kind] * SCALE),
      continuous: true,
      provenance: [diagnostic("evidence.pure_mass", kind)],
      missing: false,
    };
    return {
      wealth: UNKNOWN,
      threshold: fixed || market.nisab(day),
      continuous: false,
      required: false,
      method: [],
      sources: [],
      mustCharge: false,
      assets: [],
    };
  });
  const errors = new Set<string>();
  const missing = new Set<string>();
  const unresolved = new Set<string>();
  let relaxedValuation = false;
  const indexOf = (date: string) => ordinal(date) - start;
  const inPeriod = (index: number) => index >= 0 && index < count;
  function overlap(
    from: string,
    to: string,
    action: (day: DayEvidence) => void,
  ) {
    for (
      let i = Math.max(0, indexOf(from));
      i <= Math.min(count - 1, indexOf(to));
      i++
    )
      action(days[i]);
  }

  for (const row of model.constraints.filter(
    (item) => item.poolId === pool.id,
  )) {
    const amount = band(row.total);
    overlap(row.from, row.to, (day) => {
      day.wealth = intersect(day.wealth, amount);
      day.method.push(diagnostic("evidence.period_wide_wealth_constraint"));
    });
    for (
      let i = Math.max(0, indexOf(row.from));
      i <= Math.min(count - 1, indexOf(row.to));
      i++
    ) {
      const day = days[i];
      const threshold = (day.periodThreshold ??= metal(pool)
        ? day.threshold
        : market.nisab(civil(start + i), true));
      day.continuous ||=
        threshold.continuous &&
        threshold.band.hi !== null &&
        amount.lo >= threshold.band.hi;
    }
  }
  for (const row of model.continuity.filter(
    (item) => item.poolId === pool.id,
  )) {
    overlap(row.from, row.to, (day) => {
      day.required = true;
      day.continuous = true;
      day.method.push(diagnostic("evidence.attested_continuous_eligibility"));
    });
  }
  for (const event of model.events.filter((item) => item.poolId === pool.id)) {
    const index = indexOf(event.date);
    if (inPeriod(index)) days[index].mustCharge = true;
  }
  for (const row of model.observations.filter(
    (item) => item.poolId === pool.id,
  )) {
    const index = indexOf(row.date);
    if (!inPeriod(index)) continue;
    const day = days[index];
    day.wealth = intersect(day.wealth, band(row.total));
    day.method.push(
      row.total.max === row.total.min
        ? diagnostic("evidence.exact_point_observation")
        : diagnostic("evidence.point_observation_with_uncertainty"),
    );
    if (row.nettedDebt)
      unresolved.add(
        diagnostic(
          "evidence.has_an_already_netted_debt_balance_supply",
          row.date,
        ),
      );
    if (row.principalDebt !== undefined)
      day.assets.push(
        diagnostic(
          "evidence.recorded_unpaid_principal_deduction_zero",
          row.principalDebt,
          pool.unit === "EUR" ? "EUR" : "g",
        ),
      );
    let sum = ZERO;
    for (const item of row.assets) {
      day.assets.push(
        item.category +
          " " +
          item.value.min +
          (item.value.min === item.value.max
            ? ""
            : " to " + (item.value.max ?? "unknown")) +
          " " +
          item.unit +
          " (" +
          item.treatment +
          (item.unit === "g" || item.unit === "oz"
            ? ", " + item.fineness + "/10,000 fine"
            : "") +
          ")",
      );
      if (item.treatment === "unresolved")
        unresolved.add(
          diagnostic("evidence.unclassified_on", item.category, row.date),
        );
      if (item.treatment !== "include") continue;
      const value = classify(item, pool, row.date, market);
      if (!value) {
        unresolved.add(
          diagnostic(
            "evidence.asset_and_pool_units_are_incompatible_on",
            row.date,
          ),
        );
        continue;
      }
      sum = add(sum, value.band);
      relaxedValuation ||= Boolean(
        value.provenance.length && value.band.lo !== value.band.hi,
      );
      day.sources.push(...value.provenance);
      if (value.missing)
        missing.add(
          diagnostic(
            "evidence.missing_historical_valuation_on",
            item.category,
            row.date,
          ),
        );
    }
    if (row.complete || row.assets.length) {
      day.wealth = intersect(
        day.wealth,
        row.complete ? sum : { lo: sum.lo, hi: null },
      );
      day.method.push(
        row.complete
          ? diagnostic("evidence.complete_classified_asset_total")
          : diagnostic("evidence.classified_asset_subtotal"),
      );
    }
  }

  const links = new Map<number, Change>();
  for (const row of model.flows.filter((item) => item.poolId === pool.id)) {
    const index = indexOf(row.date);
    if (index < 1 || index >= count) continue;
    const value = band(row.value);
    const decrease = [
      "expense",
      "acquisition",
      "debt-repayment",
      "zakat-paid",
      "net-decrease",
    ].includes(row.kind);
    const change =
      row.kind === "transfer"
        ? ZERO
        : decrease
          ? { lo: value.hi === null ? null : -value.hi, hi: -value.lo }
          : value;
    links.set(index, addChanges(links.get(index) ?? ZERO, change));
    days[index].method.push(
      diagnostic("evidence.complete_net_movement_from_previous_day"),
    );
  }
  for (let i = 1; i < count; i++) {
    const change = links.get(i);
    if (change)
      days[i].wealth = intersect(
        days[i].wealth,
        shift(days[i - 1].wealth, change),
      );
  }
  for (let i = count - 1; i > 0; i--) {
    const change = links.get(i);
    if (change)
      days[i - 1].wealth = intersect(
        days[i - 1].wealth,
        shift(days[i].wealth, {
          lo: change.hi === null ? null : -change.hi,
          hi: change.lo === null ? null : -change.lo,
        }),
      );
  }
  let missingNisab = 0;
  let unknownWealth = 0;
  const missingDates: string[] = [];
  days.forEach((day, i) => {
    const date = civil(start + i);
    if (day.wealth.hi !== null && day.wealth.hi < day.wealth.lo)
      errors.add(
        diagnostic(
          "evidence.conflicting_wealth_evidence_for_on",
          pool.name,
          date,
        ),
      );
    if (day.wealth.hi === null) unknownWealth++;
    if (day.threshold.missing && day.wealth.hi !== 0n && !day.required) {
      missingNisab++;
      if (missingDates.length < 3) missingDates.push(date);
    }
    day.method = [...new Set(day.method)].sort();
    day.sources = [...new Set(day.sources)].sort();
    day.assets.sort();
  });
  if (missingNisab)
    missing.add(
      diagnostic(
        "evidence.missing_historical_nisab_evidence_on_potentially_relevant",
        missingNisab,
        missingDates.join(", "),
      ),
    );
  return {
    days,
    errors: [...errors].sort(),
    missing: [...missing].sort(),
    unresolved: [...unresolved].sort(),
    relaxedFlows: [...links.keys()].some((i) =>
      [days[i - 1], days[i]].some((day) => day.wealth.lo !== day.wealth.hi),
    ),
    relaxedValuation,
    unknownWealth,
  };
}
