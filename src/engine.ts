import {
  anniversary,
  civil,
  displayHijri,
  ordinal,
  toHijri,
  type Hijri,
} from "./calendar";
import { evidence, type DayEvidence } from "./evidence";
import { market, type FxDataset, type Market } from "./market";
import { ledger } from "./payments";
import {
  add,
  band,
  cappedCredit,
  deduct,
  factor,
  max,
  product,
  union,
  ZERO,
  type Band,
} from "./quantity";
import type { Pool, Save } from "./schema";

type Totals = { assessed: Band; credited: Band; outstanding: Band };
const EMPTY = { assessed: ZERO, credited: ZERO, outstanding: ZERO };
type Session = {
  anchor: Hijri;
  year: number;
  nominal: number;
  due: number;
  key: number;
};
type State = { session: Session | null; totals: Totals };
export type Audit = {
  date: string;
  hijri: string[];
  certain: boolean;
  evidence: DayEvidence;
  assessed: Band;
  credited: Band;
  outstanding: Band;
  paymentSources: string[];
  historicalEur?: Band;
  historicalProvenance?: string[];
  excess: Band;
};
export type PoolResult = {
  pool: Pool;
  totals: Totals;
  audit: Audit[];
  unknownWealth: number;
  settlementEur?: Band;
  settlementProvenance?: string[];
};
export type Result = {
  status:
    | "exact"
    | "bounded"
    | "unbounded"
    | "insufficient"
    | "infeasible"
    | "unresolved";
  pools: PoolResult[];
  issues: string[];
};

function merge(a: Totals, b: Totals): Totals {
  return {
    assessed: union(a.assessed, b.assessed),
    credited: union(a.credited, b.credited),
    outstanding: union(a.outstanding, b.outstanding),
  };
}

function runOffset(
  pool: Pool,
  days: DayEvidence[],
  start: number,
  offset: number,
  model: Save,
  credits: ReturnType<typeof ledger>,
): { totals: Totals; audit: Audit[] } | undefined {
  const corrections = new Map(
    model.events
      .filter((row) => row.poolId === pool.id && row.nominal)
      .map((row) => [ordinal(row.nominal!), ordinal(row.date)]),
  );
  const audit: Audit[] = [];
  let states = new Map<number, State>([[-1, { session: null, totals: EMPTY }]]);
  function session(anchor: Hijri, year: number): Session {
    const nominal = anniversary(anchor, year, offset);
    const due = corrections.get(nominal) ?? nominal;
    return { anchor, year, nominal, due, key: nominal * 32 + anchor.day };
  }
  if (pool.opening === "unknown") {
    const openingYear = toHijri(start - 1, offset).year;
    for (let month = 1; month <= 12; month++) {
      const lastDay = month === 12 || month % 2 === 1 ? 30 : 29;
      for (let day = 1; day <= lastDay; day++) {
        const anchor = { year: openingYear - 2, month, day };
        let active = session(anchor, openingYear - 1);
        while (active.due < start) active = session(anchor, active.year + 1);
        states.set(active.key, { session: active, totals: EMPTY });
      }
    }
  }
  const creditByDay = new Map(
    [...credits.linked].map(([day, value]) => [day, factor(value, 40n)]),
  );
  for (const [index, day] of days.entries()) {
    const date = start + index;
    const { lo, hi } = day.wealth;
    const threshold = day.threshold.band;
    const canQualify = hi !== 0n && (hi === null || hi >= threshold.lo);
    const canFail =
      !day.required &&
      (lo === 0n || threshold.hi === null || lo < threshold.hi);
    const canBreak =
      model.policy.basis === "conservative" &&
      (!day.continuous || (index > 0 && !days[index - 1].continuous));
    const canBreakAfterAssessment =
      model.policy.basis === "conservative" && !day.continuous;
    const active = toHijri(date, offset);
    const newSession = canQualify ? session(active, active.year + 1) : null;
    const next = new Map<number, State>();
    let charge: Totals | undefined;
    let skipped = false;

    function keep(nextSession: Session | null, totals: Totals) {
      const key = nextSession?.key ?? -1;
      const prior = next.get(key);
      next.set(key, {
        session: nextSession,
        totals: prior ? merge(prior.totals, totals) : totals,
      });
    }

    for (const { session: running, totals } of states.values()) {
      if (!day.mustCharge && canFail) {
        keep(null, totals);
        skipped = true;
      }
      if (!newSession) continue;
      if (!day.mustCharge && (!running || canBreak)) {
        keep(newSession, totals);
        skipped = true;
      }
      if (!running) continue;
      if (running.due !== date) {
        if (!day.mustCharge && running.due > date) {
          keep(running, totals);
          skipped = true;
        }
        continue;
      }
      const assessed = { lo: max(lo, threshold.lo), hi };
      const payment = creditByDay.get(date) ?? ZERO;
      const line = {
        assessed,
        credited: cappedCredit(assessed, payment),
        outstanding: deduct(assessed, payment),
      };
      charge = charge ? merge(charge, line) : line;
      const afterCharge = {
        assessed: add(totals.assessed, line.assessed),
        credited: add(totals.credited, line.credited),
        outstanding: add(totals.outstanding, line.outstanding),
      };
      keep(session(running.anchor, running.year + 1), afterCharge);
      if (canBreakAfterAssessment) {
        keep(null, afterCharge);
        keep(newSession, afterCharge);
      }
    }
    if (!next.size) return undefined;
    if (charge) {
      audit.push({
        date: civil(date),
        hijri: [displayHijri(date, offset)],
        certain: !skipped,
        evidence: day,
        ...charge,
        paymentSources: credits.sources.get(date) ?? [],
        excess: deduct(creditByDay.get(date) ?? ZERO, charge.assessed),
      });
    }
    states = next;
  }
  let totals: Totals | undefined;
  for (const state of states.values())
    totals = totals ? merge(totals, state.totals) : state.totals;
  if (!totals) return undefined;
  const outstanding = deduct(totals.outstanding, {
    lo: 0n,
    hi: factor(credits.unallocated, 40n).hi,
  });
  return { totals: { ...totals, outstanding }, audit };
}

function metalEquivalent(
  pool: Pool,
  value: Band,
  date: string,
  prices: Market,
) {
  if (pool.unit === "EUR" || value.hi === 0n) return {};
  const quote = prices.quote(pool.unit, date);
  return quote.missing
    ? { sources: quote.provenance }
    : { value: product(value, quote.band), sources: quote.provenance };
}

export function calculate(model: Save, data: FxDataset): Result {
  if (model.dataset !== data.metadata.version) {
    return {
      status: "insufficient",
      pools: [],
      issues: [
        "The original market snapshot is unavailable. Use the current snapshot explicitly to recalculate.",
      ],
    };
  }
  if (model.pools.length > 1 && !model.policy.independent) {
    return {
      status: "unresolved",
      pools: [],
      issues: [
        "Confirm that the pools qualify for independent assessment. Mixed-asset Nisab or shared thresholds require review.",
      ],
    };
  }
  const issues = new Set<string>();
  const activePrices = model.prices.filter(
    (entry) => entry.basis !== "monthly-average",
  );
  for (const [index, row] of activePrices.entries()) {
    const a = band(row.value);
    for (let j = index + 1; j < activePrices.length; j++) {
      const other = activePrices[j];
      if (other.kind !== row.kind || other.to < row.from || row.to < other.from)
        continue;
      const b = band(other.value);
      if (a.hi! < b.lo || b.hi! < a.lo)
        return {
          status: "infeasible",
          pools: [],
          issues: [
            "Overlapping " + row.kind + " price evidence is contradictory.",
          ],
        };
    }
  }
  const prices = market(model, data);
  const start = ordinal(model.period.from);
  const end = ordinal(model.period.to);
  const offsets = [...model.policy.offsets].sort((a, b) => a - b);
  let missing = false;
  let conditionalFeasibility = false;
  const pools: PoolResult[] = [];
  const evaluated = model.pools.map((pool) => {
    const input = evidence(model, pool, prices, start, end);
    return { pool, input };
  });
  for (const { input } of evaluated) {
    if (input.errors.length)
      return {
        status: "infeasible",
        pools: [],
        issues: input.errors.slice(0, 8),
      };
    if (input.unresolved.length)
      return {
        status: "unresolved",
        pools: [],
        issues: input.unresolved.slice(0, 8),
      };
  }
  const modeled = evaluated.map(({ pool, input }) => {
    const credits = ledger(model, pool, prices);
    const runs = offsets.map((offset) =>
      runOffset(pool, input.days, start, offset, model, credits),
    );
    return { pool, input, credits, runs };
  });
  const admissible = offsets
    .map((_, index) => index)
    .filter((index) => modeled.every(({ runs }) => runs[index]));
  if (!admissible.length)
    return {
      status: "infeasible",
      pools: [],
      issues: [
        "No shared calendar and Hawl history meets the eligibility and anniversary evidence. Check opening status, dates, and wealth constraints.",
      ],
    };
  for (const { pool, input, credits, runs: alternatives } of modeled) {
    const runs = admissible.map((index) => alternatives[index]!);
    if (
      input.links &&
      (model.events.some((event) => event.poolId === pool.id) ||
        model.continuity.some((window) => window.poolId === pool.id))
    ) {
      conditionalFeasibility = true;
      issues.add(
        "Flow reconstruction and Hawl attestations were evaluated with a relaxation. Joint feasibility may need further evidence.",
      );
    }
    const audit = new Map<string, Audit>();
    const totals = runs.map((run) => run.totals).reduce(merge);
    if (!model.policy.paymentsComplete && totals.outstanding.hi !== 0n) {
      totals.outstanding = { lo: 0n, hi: totals.outstanding.hi };
      issues.add(
        "Payment records are not confirmed complete. Unrecorded payments may reduce the outstanding amount.",
      );
    }
    for (const run of runs) {
      for (const row of run.audit) {
        const previous = audit.get(row.date);
        if (!previous) audit.set(row.date, { ...row });
        else
          audit.set(row.date, {
            ...previous,
            ...merge(previous, row),
            certain: previous.certain && row.certain,
            hijri: [...new Set([...previous.hijri, ...row.hijri])],
            excess: union(previous.excess, row.excess),
          });
      }
    }
    const occurrence = new Map<string, number>();
    for (const run of runs)
      for (const row of run.audit)
        occurrence.set(row.date, (occurrence.get(row.date) ?? 0) + 1);
    const rows = [...audit.values()].sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    for (const row of rows) {
      row.certain &&= occurrence.get(row.date) === runs.length;
      const historical = metalEquivalent(pool, row.assessed, row.date, prices);
      row.historicalEur = historical.value;
      row.historicalProvenance = historical.sources;
    }
    const settlement = metalEquivalent(
      pool,
      totals.outstanding,
      model.period.to,
      prices,
    );
    pools.push({
      pool,
      totals,
      audit: rows,
      unknownWealth: input.unknownWealth,
      settlementEur: settlement.value,
      settlementProvenance: settlement.sources,
    });
    for (const issue of [...input.missing, ...credits.issues])
      issues.add(issue);
    if (credits.unallocated.hi !== 0n)
      issues.add(
        "Unallocated payments may reduce the lower bound. Review the ledger and link confirmed payments to an obligation.",
      );
    if (input.unknownWealth)
      issues.add(
        pool.name +
          " has " +
          input.unknownWealth +
          " days without a finite wealth ceiling.",
      );
    missing ||= input.missing.length > 0 || credits.issues.length > 0;
    for (const linked of credits.linked.keys()) {
      if (!audit.has(civil(linked)))
        issues.add(
          "No possible matching assessment for a payment linked to " +
            civil(linked) +
            ".",
        );
    }
  }
  const exact = pools.every(
    ({ totals }) => totals.outstanding.lo === totals.outstanding.hi,
  );
  const unbounded = pools.some(({ totals }) => totals.outstanding.hi === null);
  const status =
    exact && !conditionalFeasibility
      ? "exact"
      : unbounded
        ? "unbounded"
        : missing
          ? "insufficient"
          : "bounded";
  return { status, pools, issues: [...issues].sort() };
}
