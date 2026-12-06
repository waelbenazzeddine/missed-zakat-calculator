import { diagnostic, isolate, tr } from "./i18n";
import { annualDates } from "./annual";
import { workingDate } from "./approximate-date";
import { civil, ordinal } from "./calendar";
import { band, intersect, SCALE, UNKNOWN, type Band } from "./quantity";
import type { AnnualRow, Assistance, Save, ScenarioChoices } from "./schema";

type AmountSide = ScenarioChoices["wealth"];
export type Variation = {
  dates?: Record<string, string>;
  amounts?: Record<string, AmountSide>;
  start?: string;
};
export const defaultAssistance: Assistance = {
  method: "none",
  useProposals: false,
  memories: [],
  limits: [],
  events: [],
  reviews: [],
};

export function pick(value: Band, side: AmountSide) {
  return side === "low" || value.hi === null
    ? value.lo
    : side === "high"
      ? value.hi
      : (value.lo + value.hi) / 2n;
}

export function asDecimal(value: bigint) {
  const part = (value % SCALE).toString().padStart(8, "0").replace(/0+$/, "");
  return (value / SCALE).toString() + (part ? "." + part : "");
}

export const centralChoices: ScenarioChoices = {
  start: "central",
  events: "central",
  interruptions: "central",
  wealth: "central",
  prices: "central",
  payments: "recorded",
  paymentAmount: "central",
};

export function scenarioSchedule(
  model: Save,
  choices: ScenarioChoices,
  variation: Variation = {},
) {
  const plan = model.annual!;
  const from =
    plan.start && plan.schedule !== "known"
      ? (variation.start ??
        (choices.start === "central"
          ? model.period.from
          : workingDate(plan.start, choices.start)))
      : model.period.from;
  if (from > model.period.to)
    return {
      issue: diagnostic(
        "reconstruction.the_evaluated_start_is_after_the_review",
      ),
    };
  const interruptions = plan.interruptions
    .map((entry, i) => ({
      ...entry,
      from:
        variation.dates?.["drop:" + i] ??
        (entry.drop
          ? workingDate(entry.drop, choices.interruptions)
          : entry.from),
      resumed:
        variation.dates?.["recovery:" + i] ??
        (entry.recovery
          ? workingDate(entry.recovery, choices.interruptions)
          : entry.resumed),
    }))
    .sort((a, b) => a.from.localeCompare(b.from));
  let last = "";
  for (const window of interruptions) {
    if (
      window.from <= last ||
      (window.resumed && window.resumed <= window.from) ||
      (window.belowThrough && window.belowThrough < window.from)
    )
      return {
        issue: diagnostic(
          "reconstruction.the_evaluated_drop_and_recovery_dates_overlap",
        ),
      };
    last = window.resumed ?? "9999";
  }
  return {
    model: {
      ...model,
      period: { ...model.period, from },
      annual: { ...plan, interruptions },
    } as Save,
  };
}

export const methodNames = (): Record<Assistance["method"], string> => ({
  none: diagnostic("reconstruction.leave_missing_balances_unknown"),
  linear: diagnostic("reconstruction.interpolate_between_dated_balances"),
  stable: diagnostic(
    "reconstruction.use_the_preceding_balance_between_observations",
  ),
  events: diagnostic(
    "reconstruction.interpolate_after_accounting_for_reported_events",
  ),
  flows: diagnostic(
    "reconstruction.use_reported_net_movements_within_covered_period",
  ),
});

export type ProjectionLine = {
  date: string;
  amount?: Band;
  source: string;
  observation?: AnnualRow["wealth"];
  datedObservation?: boolean;
  issue?: string;
};
type Anchor = {
  day: number;
  date: string;
  value: Band;
  source: string;
  kind: NonNullable<AnnualRow["wealth"]>["kind"];
  key: string;
  datedObservation?: boolean;
};
const outgoing = new Set(["expense", "valuation-fall"]);
const neutral = new Set([
  "transfer",
  "eligible-purchase",
  "independent",
  "inheritance",
]);
const recurring = (kind: string) =>
  kind === "monthly-savings" || kind === "monthly-income";

function prorated(start: number, end: number, amount: bigint) {
  let total = 0n;
  while (start <= end) {
    const current = civil(start);
    const monthStart = ordinal(current.slice(0, 7) + "-01");
    const year = Number(current.slice(0, 4));
    const month = Number(current.slice(5, 7));
    const monthEnd = Date.UTC(year, month, 1) / 86_400_000;
    const through = Math.min(monthEnd - 1, end);
    total +=
      (amount * BigInt(through - start + 1)) / BigInt(monthEnd - monthStart);
    start = through + 1;
  }
  return total;
}

export function projectWealth(
  model: Save,
  choices = centralChoices,
  variation: Variation = {},
) {
  const plan = model.annual!;
  const help = plan.assistance ?? defaultAssistance;
  const method = choices.method ?? help.method;
  const issues = new Set<string>();
  const methodIssues = new Set<string>();
  const events = help.events.map((event) => {
    const key = "event:" + event.id;
    const occurrence = ordinal(
      variation.dates?.[key] ?? workingDate(event.when, choices.events),
    );
    let magnitude = pick(
      band(event.value),
      variation.amounts?.[key] ?? choices.wealth,
    );
    if (event.kind === "monthly-income")
      magnitude = (magnitude * BigInt(event.savingsRate!)) / 100n;
    return {
      ...event,
      occurrence,
      magnitude: outgoing.has(event.kind) ? -magnitude : magnitude,
    };
  });
  const monthly = events
    .filter((event) => recurring(event.kind))
    .sort((a, b) => a.occurrence - b.occurrence);
  if (
    monthly.some(
      (event, i) =>
        i > 0 && ordinal(monthly[i - 1].through!) >= event.occurrence,
    )
  )
    methodIssues.add(
      diagnostic(
        "reconstruction.regular_income_and_net_savings_periods_overlap",
      ),
    );
  const anchors = new Map<number, Anchor>();
  const pool = model.pools.find((row) => row.unit === "EUR");
  const limits = [
    ...help.limits,
    ...model.constraints
      .filter((row) => row.poolId === pool?.id)
      .map((row) => ({ ...row, value: row.total })),
  ];
  for (const row of model.observations.filter(
    (row) =>
      row.poolId === pool?.id &&
      !row.nettedDebt &&
      (row.total.max !== null || row.total.min !== "0"),
  )) {
    limits.push({ ...row, from: row.date, to: row.date, value: row.total });
  }
  function limit(day: string) {
    return limits.reduce(
      (value, row) =>
        row.from <= day && day <= row.to
          ? intersect(value, band(row.value))
          : value,
      UNKNOWN,
    );
  }
  for (const row of limits) {
    const value = limit(row.from);
    if (value.hi !== null && value.lo > value.hi)
      issues.add(
        diagnostic(
          "reconstruction.wealth_constraints_disagree_around",
          row.from,
        ),
      );
  }
  function addAnchor(entry: Anchor) {
    const previous = anchors.get(entry.day);
    const feasible = intersect(
      previous ? intersect(previous.value, entry.value) : entry.value,
      limit(entry.date),
    );
    if (feasible.hi !== null && feasible.hi < feasible.lo) {
      issues.add(
        diagnostic(
          "reconstruction.balance_evidence_disagrees_on_review_the_date",
          entry.date,
        ),
      );
      return;
    }
    const original = previous?.kind === "exact" ? previous : entry;
    anchors.set(entry.day, { ...original, value: feasible });
  }
  for (const row of plan.rows)
    if (row.wealth)
      addAnchor({
        day: ordinal(row.date),
        date: row.date,
        value: band(row.wealth.value),
        kind: row.wealth.kind,
        key: "balance:" + row.date,
        source:
          row.wealth.kind === "exact"
            ? diagnostic("reconstruction.exact_reported_balance")
            : diagnostic("reconstruction.reported_assessment_balance"),
      });
  for (const row of help.memories) {
    const key = "memory:" + row.id;
    const when =
      variation.dates?.[key] ?? workingDate(row.when, choices.events);
    addAnchor({
      day: ordinal(when),
      date: when,
      value: band(row.value),
      key,
      kind: row.kind,
      datedObservation: row.when.from === row.when.to,
      source:
        row.when.from === row.when.to
          ? row.kind === "exact"
            ? diagnostic("reconstruction.exact_dated_balance")
            : diagnostic("assistant-ui.remembered_balance")
          : diagnostic(
              "reconstruction.remembered_balance_placed_on_within_to",
              when,
              row.when.from,
              row.when.to,
            ),
    });
  }
  const dated = [...anchors.values()].sort((a, b) => a.day - b.day);
  const reviews = new Map(help.reviews.map((row) => [row.date, row]));
  const amountAt = (anchor: Anchor) =>
    pick(anchor.value, variation.amounts?.[anchor.key] ?? choices.wealth);
  const balanceOf = (anchor: Anchor) => ({
    kind: anchor.kind,
    value: {
      min: asDecimal(anchor.value.lo),
      max: asDecimal(anchor.value.hi ?? anchor.value.lo),
    },
  });
  const netChanges = new Map<string, bigint>();
  function net(from: number, to: number) {
    const key = from + ":" + to;
    const cached = netChanges.get(key);
    if (cached !== undefined) return cached;
    const result = events.reduce((balance, event) => {
      if (neutral.has(event.kind)) return balance;
      if (recurring(event.kind)) {
        const first = Math.max(from + 1, event.occurrence);
        const last = Math.min(to, ordinal(event.through!));
        // Difference of cumulative prorations makes adjacent intervals add exactly.
        return first > last
          ? balance
          : balance +
              prorated(event.occurrence, last, event.magnitude) -
              prorated(event.occurrence, first - 1, event.magnitude);
      }
      return event.occurrence > from && event.occurrence <= to
        ? balance + event.magnitude
        : balance;
    }, 0n);
    netChanges.set(key, result);
    return result;
  }
  function covered(from: number, to: number) {
    return (
      help.coverage &&
      from + 1 >= ordinal(help.coverage.from) &&
      to <= ordinal(help.coverage.to)
    );
  }
  if (method === "flows") {
    for (let i = 1; i < dated.length; i++) {
      const [left, right] = [dated[i - 1], dated[i]];
      if (
        covered(left.day, right.day) &&
        amountAt(left) + net(left.day, right.day) !== amountAt(right)
      )
        methodIssues.add(
          diagnostic(
            "reconstruction.recorded_net_movements_do_not_reconcile_the",
            left.date,
            right.date,
          ),
        );
    }
  }
  function at(date: string, considerReview = true): ProjectionLine {
    const day = ordinal(date);
    const direct = anchors.get(day);
    if (direct) {
      const amount = amountAt(direct);
      return {
        date,
        amount: { lo: amount, hi: amount },
        source: direct.source,
        observation: balanceOf(direct),
        datedObservation: direct.datedObservation,
      };
    }
    const clamp = limit(date);
    const review = considerReview ? reviews.get(date) : undefined;
    if (review?.decision === "rejected")
      return { date, source: diagnostic("reconstruction.left_unknown_by_you") };
    if (review?.decision === "edited" && review.value) {
      const edited = band(review.value);
      if (edited.lo < clamp.lo || (clamp.hi !== null && edited.hi! > clamp.hi))
        return {
          date,
          source: diagnostic("reconstruction.your_edited_proposal"),
          issue: diagnostic(
            "reconstruction.the_edited_amount_conflicts_with_wealth_limit",
          ),
        };
      return {
        date,
        amount: edited,
        source: diagnostic("reconstruction.your_edited_reconstruction"),
      };
    }
    const rightIndex = dated.findIndex((entry) => entry.day > day);
    const right = rightIndex >= 0 ? dated[rightIndex] : undefined;
    const left = dated[rightIndex < 0 ? dated.length - 1 : rightIndex - 1];
    let proposed: bigint | undefined;
    let source = methodNames()[method];
    if (method === "flows" && left && covered(left.day, day)) {
      proposed = amountAt(left) + net(left.day, day);
      source = diagnostic(
        "reconstruction.opening_balance_on_plus_reported_net_changes",
        left.date,
      );
    } else if (method !== "flows" && method !== "none" && left && right) {
      const a = amountAt(left);
      const b = amountAt(right);
      const adjustment = method === "events" ? net(left.day, right.day) : 0n;
      proposed =
        method === "stable"
          ? a
          : a +
            ((b - a - adjustment) * BigInt(day - left.day)) /
              BigInt(right.day - left.day) +
            (method === "events" ? net(left.day, day) : 0n);
      source =
        methodNames()[method] +
        " · " +
        isolate(left.date) +
        tr(" through ", " au ", " إلى ") +
        isolate(right.date);
    }
    if (proposed === undefined) {
      if (clamp.hi !== null && clamp.lo <= clamp.hi)
        return {
          date,
          source: diagnostic("reconstruction.user_reported_period_range"),
          amount: clamp,
        };
      return { date, source: diagnostic("reconstruction.unknown_balance") };
    }
    if (
      proposed < 0n ||
      proposed < clamp.lo ||
      (clamp.hi !== null && proposed > clamp.hi)
    )
      return {
        date,
        source,
        issue:
          proposed < 0n
            ? diagnostic(
                "reconstruction.these_assumptions_imply_negative_wealth",
              )
            : diagnostic(
                "reconstruction.this_proposal_conflicts_with_reported_wealth_limit",
              ),
      };
    return { date, source, amount: { lo: proposed, hi: proposed } };
  }
  if (method !== "none") {
    const checkpoints = new Set(limits.flatMap((row) => [row.from, row.to]));
    for (const event of events) {
      if (neutral.has(event.kind)) continue;
      checkpoints.add(civil(event.occurrence));
      checkpoints.add(civil(event.occurrence - 1));
      if (event.through) checkpoints.add(event.through);
    }
    for (const date of checkpoints) {
      const line = at(date, false);
      if (line.issue) methodIssues.add(date + " · " + line.issue);
    }
  }
  const lines = new Map<string, ProjectionLine>();
  return {
    at(date: string) {
      let line = lines.get(date);
      if (!line) {
        line = at(date);
        lines.set(date, line);
      }
      return line;
    },
    issues: [...issues, ...methodIssues].sort(),
    evidenceIssues: [...issues].sort(),
    methodIssues: [...methodIssues].sort(),
  };
}

export function candidateBalances(model: Save) {
  const projection = projectWealth(model);
  return {
    rows: annualDates(model).map(projection.at),
    issues: projection.issues,
  };
}
