import { diagnostic, isolate, tr } from "./i18n";
import { civil, ordinal } from "./calendar";
import type { Save, PriceKind } from "./schema";
import {
  band,
  factor,
  intersect,
  min,
  OUNCE,
  point,
  ratio,
  SCALE,
  ticks,
  UNKNOWN,
  type Band,
} from "./quantity";

export interface FxDataset {
  metadata: {
    version: string;
    first: string;
    last: string;
    retrieved: string;
    count: number;
  };
  observations: readonly (readonly string[])[];
  closures: readonly string[];
}

export interface Quote {
  band: Band;
  provenance: string[];
  missing: boolean;
  continuous: boolean;
  approximate?: boolean;
}

export interface MetalDataset {
  version: string;
  source: string;
  frequency: "daily" | "monthly";
  unit: "eur-gram" | "usd-ounce";
  observations: readonly (readonly [
    string,
    string | null,
    string | null,
    (string | null)?,
    (string | null)?,
  ])[];
}

export const NISAB_MASS = { gold: 85n, silver: 595n };

export function priceConflict(input: Save) {
  const entries = input.prices
    .filter((entry) => entry.basis !== "monthly-average")
    .map((entry) => ({ ...entry, amount: band(entry.value) }));
  for (const [index, row] of entries.entries()) {
    for (let i = index + 1; i < entries.length; i++) {
      const other = entries[i];
      if (other.kind !== row.kind || other.to < row.from || row.to < other.from)
        continue;
      if (row.amount.hi! < other.amount.lo || other.amount.hi! < row.amount.lo)
        return diagnostic(
          "market.overlapping_price_evidence_is_contradictory",
          row.kind,
        );
    }
  }
}

export function market(input: Save, data: FxDataset, metals?: MetalDataset) {
  const prices = input.prices
    .filter((entry) => entry.basis !== "monthly-average")
    .map((entry) => ({ ...entry, amount: band(entry.value) }));
  const dated = new Map(
    prices
      .filter((row) => row.basis === "dated")
      .map((row) => [row.kind + row.from, row]),
  );
  const periods = prices.filter((row) => row.basis === "period");
  const manualMonths = input.prices.filter(
    (entry) =>
      entry.basis === "monthly-average" &&
      entry.from.slice(0, 7) === entry.to.slice(0, 7),
  );
  const metalRows = new Map(metals?.observations.map((row) => [row[0], row]));
  const cache = new Map<string, Quote>();
  const missing = (kind: PriceKind, day: string): Quote => ({
    band: UNKNOWN,
    missing: true,
    continuous: false,
    provenance: [
      kind === "usd"
        ? diagnostic("market.no_usable_usd_eur_rate_for", day)
        : diagnostic("market.no_daily_price_evidence_for", kind, day),
    ],
  });

  function quote(kind: PriceKind, day: string, periodOnly = false): Quote {
    const datedKey = kind + day;
    const key = periodOnly ? "period:" + datedKey : datedKey;
    const cached = cache.get(key);
    if (cached) return cached;
    const rows = periods.filter(
      (row) => row.kind === kind && row.from <= day && day <= row.to,
    );
    const onDay = periodOnly ? undefined : dated.get(datedKey);
    if (onDay) rows.push(onDay);
    let result: Quote;
    if (rows.length) {
      result = {
        band: rows.reduce(
          (value, row) => intersect(value, row.amount),
          UNKNOWN,
        ),
        provenance: rows
          .map(
            (row) =>
              row.source +
              (row.basis === "dated"
                ? diagnostic("market.manual_quote", day)
                : diagnostic("market.attested_range_to", row.from, row.to)) +
              (row.retrieved
                ? tr(
                    " · retrieved ",
                    " · récupération le ",
                    " · تاريخ الجلب ",
                  ) + isolate(row.retrieved)
                : ""),
          )
          .sort(),
        missing: false,
        continuous: periodOnly,
      };
    } else if (kind === "usd" && !periodOnly) {
      const observed = historicalRate(
        data,
        day,
        input.policy.fx === "closure-reference",
      );
      result = observed
        ? {
            band: point(observed.rate),
            provenance: [
              diagnostic(
                "market.ecb_usd_per_eur",
                observed.date === day
                  ? tr(
                      "reference observation ",
                      "cours de référence du ",
                      "السعر المرجعي في ",
                    )
                  : tr(
                      "last reference on market closure ",
                      "dernier cours connu lors de la fermeture · ",
                      "آخر سعر مرجعي عند إغلاق السوق · ",
                    ),
                observed.date,
              ),
            ],
            missing: false,
            continuous: false,
          }
        : missing(kind, day);
    } else {
      result =
        kind !== "usd" && !periodOnly && metals?.frequency === "daily"
          ? metalQuote(kind, day)
          : missing(kind, day);
    }
    cache.set(key, result);
    return result;
  }

  function nisab(
    day: string,
    periodOnly = false,
    estimate = false,
    preferMonthly = false,
  ): Quote {
    const lookup = (kind: "gold" | "silver") =>
      estimate
        ? estimateQuote(kind, day, preferMonthly)
        : quote(kind, day, periodOnly);
    const gold = input.policy.nisab !== "silver" ? lookup("gold") : undefined;
    const silver = input.policy.nisab !== "gold" ? lookup("silver") : undefined;
    if (gold && silver) {
      const a = factor(gold.band, NISAB_MASS.gold);
      const b = factor(silver.band, NISAB_MASS.silver);
      const conflict = [a, b].find(({ lo, hi }) => hi !== null && hi < lo);
      return {
        band: conflict ?? {
          lo: min(a.lo, b.lo),
          hi: a.hi === null ? b.hi : b.hi === null ? a.hi : min(a.hi, b.hi),
        },
        provenance: [...new Set([...gold.provenance, ...silver.provenance])],
        missing: gold.missing || silver.missing,
        continuous: gold.continuous && silver.continuous,
        approximate: gold.approximate || silver.approximate,
      };
    }
    const single = (gold ?? silver)!;
    return {
      ...single,
      band: factor(single.band, NISAB_MASS[gold ? "gold" : "silver"]),
    };
  }

  function dollarsToEur(value: Band, day: string) {
    const usd = quote("usd", day);
    const { lo, hi } = usd.band;
    if (hi !== null && hi < lo) return { ...usd, band: usd.band };
    return {
      ...usd,
      band: {
        lo: hi === null ? 0n : (value.lo * SCALE) / hi,
        hi:
          value.hi === 0n
            ? 0n
            : !lo || value.hi === null
              ? null
              : (value.hi * SCALE + lo - 1n) / lo,
      },
    };
  }

  function metalQuote(kind: "gold" | "silver", day: string): Quote {
    const monthly = metals?.frequency === "monthly";
    const key = monthly ? day.slice(0, 7) : day;
    const row = metalRows.get(key);
    const index = kind === "gold" ? 1 : 2;
    const value = row?.[index];
    if (!value) return missing(kind, day);
    let price: Band = {
      lo: ticks(value),
      hi: ticks(row?.[index + 2] ?? value),
    };
    const provenance = [
      metals!.source +
        " · " +
        (monthly
          ? diagnostic("market.monthly_average")
          : diagnostic("market.dated_reference")) +
        key,
    ];
    if (metals?.unit === "usd-ounce") {
      const eur = dollarsToEur(ratio(price, SCALE, OUNCE), day);
      if (eur.missing)
        return { ...eur, provenance: [...provenance, ...eur.provenance] };
      price = eur.band;
      provenance.push(...eur.provenance);
    }
    return {
      band: price,
      missing: false,
      continuous: false,
      approximate: monthly,
      provenance,
    };
  }

  function estimateQuote(
    kind: "gold" | "silver",
    day: string,
    preferMonthly: boolean,
  ): Quote {
    const direct = quote(kind, day);
    if (!direct.missing && !preferMonthly) return direct;
    const rows = manualMonths.filter(
      (row) => row.kind === kind && row.from <= day && day <= row.to,
    );
    if (rows.length)
      return {
        band: rows.reduce(
          (value, row) => intersect(value, band(row.value)),
          UNKNOWN,
        ),
        missing: false,
        continuous: false,
        approximate: true,
        provenance: rows.map((row) =>
          diagnostic(
            "market.monthly_average_2",
            row.source,
            row.from.slice(0, 7),
          ),
        ),
      };
    return metals?.frequency === "monthly" ? metalQuote(kind, day) : direct;
  }
  return { quote, nisab, dollarsToEur };
}
export type Market = ReturnType<typeof market>;

const indexes = new WeakMap<
  FxDataset,
  { rates: Map<string, bigint>; closures: Set<string> }
>();

export function historicalRate(
  data: FxDataset,
  day: string,
  allowClosure: boolean,
) {
  let index = indexes.get(data);
  if (!index) {
    index = {
      rates: new Map(
        data.observations.map(([date, value]) => [date, ticks(value)]),
      ),
      closures: new Set(data.closures),
    };
    indexes.set(data, index);
  }
  let observed = day;
  for (let distance = 0; distance <= (allowClosure ? 4 : 0); distance++) {
    const rate = index.rates.get(observed);
    if (rate !== undefined) return { date: observed, rate };
    const weekDay = new Date(observed + "T00:00:00Z").getUTCDay();
    if (weekDay !== 0 && weekDay !== 6 && !index.closures.has(observed)) break;
    observed = civil(ordinal(observed) - 1);
  }
}
