import { civil, ordinal } from "./calendar";
import type { Save, PriceKind } from "./schema";
import {
  band,
  factor,
  intersect,
  min,
  point,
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
}

export function market(input: Save, data: FxDataset) {
  const prices = input.prices
    .filter((entry) => entry.basis !== "monthly-average")
    .map((entry) => ({ ...entry, amount: band(entry.value) }));
  const dated = new Map(
    prices
      .filter((row) => row.basis === "dated")
      .map((row) => [row.kind + row.from, row]),
  );
  const periods = prices.filter((row) => row.basis === "period");
  const fx = new Map(
    data.observations.map(([day, value]) => [day, ticks(value)]),
  );
  const closures = new Set(data.closures);
  const cache = new Map<string, Quote>();
  const missing = (kind: PriceKind, day: string): Quote => ({
    band: UNKNOWN,
    missing: true,
    continuous: false,
    provenance: [
      kind === "usd"
        ? "No usable USD/EUR rate for " + day
        : "No daily " + kind + " price evidence for " + day,
    ],
  });

  function quote(kind: PriceKind, day: string): Quote {
    const key = kind + day;
    const cached = cache.get(key);
    if (cached) return cached;
    const rows = periods.filter(
      (row) => row.kind === kind && row.from <= day && day <= row.to,
    );
    const onDay = dated.get(key);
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
                ? " · manual quote " + day
                : " · attested range " + row.from + " to " + row.to) +
              (row.retrieved ? " · retrieved " + row.retrieved : ""),
          )
          .sort(),
        missing: false,
        continuous: rows.some((row) => row.basis === "period"),
      };
    } else if (kind === "usd") {
      let observed = day;
      let rate = fx.get(day);
      if (!rate && input.policy.fx === "closure-reference") {
        for (let distance = 1; distance <= 4; distance++) {
          const closed = new Date(observed + "T00:00:00Z").getUTCDay();
          if (closed !== 0 && closed !== 6 && !closures.has(observed)) break;
          observed = civil(ordinal(day) - distance);
          rate = fx.get(observed);
          if (rate) break;
        }
      }
      result = rate
        ? {
            band: point(rate),
            provenance: [
              "ECB USD per EUR · " +
                (observed === day
                  ? "reference observation "
                  : "last reference on market closure ") +
                observed,
            ],
            missing: false,
            continuous: false,
          }
        : missing(kind, day);
    } else {
      result = missing(kind, day);
    }
    cache.set(key, result);
    return result;
  }

  function nisab(day: string): Quote {
    const gold =
      input.policy.nisab !== "silver" ? quote("gold", day) : undefined;
    const silver =
      input.policy.nisab !== "gold" ? quote("silver", day) : undefined;
    if (gold && silver) {
      const a = factor(gold.band, 85n);
      const b = factor(silver.band, 595n);
      return {
        band: {
          lo: min(a.lo, b.lo),
          hi: a.hi === null ? b.hi : b.hi === null ? a.hi : min(a.hi, b.hi),
        },
        provenance: [...gold.provenance, ...silver.provenance],
        missing: gold.missing || silver.missing,
        continuous: gold.continuous && silver.continuous,
      };
    }
    const single = (gold ?? silver)!;
    return { ...single, band: factor(single.band, gold ? 85n : 595n) };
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
  return { quote, nisab, dollarsToEur };
}
export type Market = ReturnType<typeof market>;
