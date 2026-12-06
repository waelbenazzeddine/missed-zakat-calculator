import {
  annualDates,
  annualScope,
  estimateAnnual,
  isLinkedCredit,
  newAnnualRow,
  prepareAnnual,
  type AnnualResult,
} from "./annual";
import { candidateDates, type DateWindow } from "./approximate-date";
import type { FxDataset, MetalDataset } from "./market";
import { paymentAssessment } from "./payments";
import { band, point } from "./quantity";
import {
  asDecimal,
  centralChoices,
  defaultAssistance,
  methodNames,
  pick,
  projectWealth,
  scenarioSchedule,
  type ProjectionLine,
  type Variation,
} from "./reconstruction";
import type { AnnualRow, Payment, Save } from "./schema";

type Allocation = { id: string; date: string; paidOn: string; amount: bigint };
export type AnnualScenario = {
  label: string;
  start: string;
  report: AnnualResult;
  timeline: ProjectionLine[];
  assumptions: string[];
  possibleCredits: Allocation[];
};
export type Impact = {
  label: string;
  impact?: bigint;
  evaluated: number;
  exhaustive: boolean;
  question: string;
};
export type Comparison = {
  confirmed: AnnualScenario;
  central: AnnualScenario;
  lower?: AnnualScenario;
  higher?: AnnualScenario;
  custom?: AnnualScenario;
  impacts: Impact[];
  schedules?: {
    evaluated: number;
    complete: number;
    exhaustive: boolean;
    minCount: number;
    maxCount: number;
  };
};

const complete = (scenario: AnnualScenario) =>
  scenario.report.status === "exact" || scenario.report.status === "estimate";
const description = (side: string) =>
  side === "central" ? "working values" : side + " assumptions";

export function compareAnnual(
  save: Save,
  data: FxDataset,
  metals?: MetalDataset,
): Comparison {
  const model = annualScope(save);
  const prepared = prepareAnnual(model, data, metals);
  const plan = model.annual!;
  const help = plan.assistance ?? defaultAssistance;
  const estimatedSchedule = plan.schedule !== "known";
  const centralProjection = projectWealth(model);
  function evaluate(
    label: string,
    choices = centralChoices,
    variation: Variation = {},
  ): AnnualScenario {
    const scheduled = scenarioSchedule(model, choices, variation);
    const start =
      scheduled.model?.period.from ?? variation.start ?? model.period.from;
    const scenario: AnnualScenario = {
      label,
      start,
      timeline: [],
      possibleCredits: [],
      assumptions: [
        estimatedSchedule
          ? "First qualifying date used · " + start
          : "Reported due dates",
        methodNames[choices.method ?? help.method],
        "Balances and events · " + description(choices.wealth),
        "Historical thresholds · " + description(choices.prices),
        ...(choices.valuation === "monthly"
          ? ["Prefer supplied monthly averages where present."]
          : []),
      ],
      report: { status: "insufficient", rows: [], issues: [] },
    };
    if (!scheduled.model) {
      scenario.report.issues.push(scheduled.issue!);
      return scenario;
    }
    const input = scheduled.model;
    const dates = annualDates(input);
    const dateSet = new Set(dates);
    const entries = new Map(
      input.annual!.rows.map((entry) => [entry.date, entry]),
    );
    const edited = new Map(help.reviews.map((row) => [row.date, row.decision]));
    const datesChanged = Object.keys(variation.dates ?? {}).some(
      (key) => key.startsWith("event:") || key.startsWith("memory:"),
    );
    const balancesChanged = Object.keys(variation.amounts ?? {}).some(
      (key) => !key.startsWith("payment:") && !key.startsWith("proposal:"),
    );
    const projection =
      !datesChanged &&
      !balancesChanged &&
      choices.wealth === "central" &&
      choices.events === "central" &&
      (!choices.method || choices.method === help.method)
        ? centralProjection
        : projectWealth(input, choices, variation);
    scenario.timeline = dates.map(projection.at);
    const usesProposal = (line: ProjectionLine) => {
      const eligibility = entries.get(line.date)?.eligibility;
      const decision = edited.get(line.date);
      return (
        !line.observation &&
        (line.amount || line.issue) &&
        eligibility !== "none" &&
        eligibility !== "review" &&
        (decision === "accepted" ||
          decision === "edited" ||
          (help.useProposals && decision !== "rejected"))
      );
    };
    const contradictions = [
      ...projection.evidenceIssues,
      ...(scenario.timeline.some(
        (line) => usesProposal(line) && edited.get(line.date) !== "edited",
      )
        ? projection.methodIssues
        : []),
      ...scenario.timeline.flatMap((line) =>
        line.issue && usesProposal(line)
          ? [line.date + " · " + line.issue]
          : [],
      ),
    ];
    if (contradictions.length) {
      scenario.report.issues = contradictions;
      return scenario;
    }
    input.annual = {
      ...input.annual!,
      rows: scenario.timeline.map((line) => {
        const row =
          entries.get(line.date) ??
          newAnnualRow(line.date, plan.schedule === "known");
        if (row.eligibility === "none" || row.eligibility === "review")
          return row;
        const decision = edited.get(line.date);
        const use =
          row.wealth ||
          line.observation ||
          decision === "accepted" ||
          decision === "edited" ||
          (help.useProposals && decision !== "rejected");
        if (!use || !line.amount) return row;
        if (
          row.wealth?.kind === "range" &&
          line.observation?.kind === "range" &&
          choices.wealth === "central" &&
          !variation.amounts?.["balance:" + line.date]
        ) {
          return { ...row, wealth: line.observation };
        }
        const value = asDecimal(
          pick(
            line.amount,
            variation.amounts?.["proposal:" + line.date] ?? choices.wealth,
          ),
        );
        return {
          ...row,
          wealth: {
            kind:
              row.wealth?.kind === "exact" ||
              (line.observation?.kind === "exact" &&
                line.source === "Exact dated balance")
                ? "exact"
                : "estimate",
            value: { min: value, max: value },
          },
        } satisfies AnnualRow;
      }),
    };
    const pool = input.pools[0];
    const cutoff = plan.paymentsThrough ?? input.period.to;
    const originals = input.payments;
    const payments = originals.map((entry) => {
      if (
        !isLinkedCredit(entry, pool.id, dateSet, cutoff) ||
        entry.value.max === null
      )
        return entry;
      const mode =
        variation.amounts?.["payment:" + entry.id] ?? choices.paymentAmount;
      if (mode === "central") return entry;
      const number = asDecimal(pick(band(entry.value), mode));
      return {
        ...entry,
        value: { min: number, max: number },
        approximate: entry.approximate || entry.value.min !== entry.value.max,
      };
    });
    input.payments = payments;
    scenario.report = estimateAnnual(
      input,
      data,
      metals,
      prepared,
      choices.prices,
      choices.valuation === "monthly",
    );
    if (choices.payments !== "recorded") {
      const remainder = new Map(
        scenario.report.rows.map((row) => [row.date, row.outstanding]),
      );
      const obligations =
        choices.payments === "latest" ? [...dates].reverse() : dates;
      const possible: Payment[] = [];
      const unresolved: string[] = [];
      for (const entry of [...originals].sort(
        (a, b) =>
          (a.from ?? "").localeCompare(b.from ?? "") ||
          a.id.localeCompare(b.id),
      )) {
        if (
          entry.poolId !== pool.id ||
          entry.kind === "charity" ||
          entry.kind === "advance" ||
          isLinkedCredit(entry, pool.id, dateSet, cutoff)
        )
          continue;
        const applicable = obligations.filter(
          (due) =>
            (!entry.due || entry.due === due) &&
            (remainder.get(due) ?? 0n) > 0n &&
            (entry.to ?? cutoff) >= due &&
            (entry.from ?? due) <= cutoff,
        );
        if (!applicable.length) continue;
        if (
          !(entry.unit === "EUR" || entry.unit === "USD") ||
          entry.value.max === null
        ) {
          unresolved.push(
            "A possible payment has unknown amount or needs cross-unit settlement review.",
          );
          continue;
        }
        const due = applicable[0];
        const from = (entry.from ?? due) > due ? entry.from! : due;
        const to = (entry.to ?? cutoff) < cutoff ? entry.to! : cutoff;
        if (from > to) continue;
        const preferred = entry.when?.preferred;
        const day =
          preferred && preferred >= from && preferred <= to ? preferred : from;
        const value = pick(
          band(entry.value),
          variation.amounts?.["payment:" + entry.id] ?? choices.paymentAmount,
        );
        const converted =
          entry.unit === "USD"
            ? prepared.prices.dollarsToEur(point(value), day)
            : undefined;
        if (converted?.missing || converted?.band.hi === null) {
          unresolved.push(
            "A possible USD payment needs an exchange rate for " + day + ".",
          );
          continue;
        }
        const credit = converted ? pick(converted.band, "central") : value;
        const line = paymentAssessment(
          point(remainder.get(due)!),
          point(credit),
        );
        remainder.set(due, line.outstanding.lo);
        if (line.credited.lo === 0n) continue;
        scenario.possibleCredits.push({
          id: entry.id,
          date: due,
          paidOn: day,
          amount: line.credited.lo,
        });
        const decimal = asDecimal(value);
        possible.push({
          ...entry,
          kind: "zakat",
          due,
          from: day,
          to: day,
          when: undefined,
          approximate: true,
          confirmed: true,
          value: { min: decimal, max: decimal },
        });
      }
      if (possible.length) {
        const ids = new Set(possible.map((entry) => entry.id));
        input.payments = [
          ...payments.filter((entry) => !ids.has(entry.id)),
          ...possible,
        ];
        scenario.report = estimateAnnual(
          input,
          data,
          metals,
          prepared,
          choices.prices,
          choices.valuation === "monthly",
        );
      }
      scenario.report.issues.push(...new Set(unresolved));
      scenario.assumptions.push(
        "Possible payments assigned once to the " +
          choices.payments +
          " compatible assessment.",
      );
    } else
      scenario.assumptions.push(
        "Credits use the recorded, confirmed payment links.",
      );
    for (const row of input.annual!.interruptions)
      scenario.assumptions.push(
        "Savings drop on " +
          row.from +
          (row.resumed
            ? " · recovery " + row.resumed
            : " · recovery date unknown"),
      );
    if (help.events.length)
      scenario.assumptions.push("Event dates · " + description(choices.events));
    return scenario;
  }

  const central = evaluate("Central reconstruction");
  const actual = plan.rows.filter(
    (row) => !estimatedSchedule || row.eligibility === "established",
  );
  const confirmedInput = {
    ...model,
    policy: {
      ...model.policy,
      paymentsComplete: model.policy.paymentsComplete,
    },
    payments: model.payments.filter(
      (entry) =>
        entry.confirmed &&
        !entry.approximate &&
        entry.value.min === entry.value.max,
    ),
    annual: {
      ...plan,
      schedule: "known",
      rows: actual.map((row) => ({
        ...row,
        wealth:
          row.wealth?.kind === "exact" && row.eligibility === "established"
            ? row.wealth
            : undefined,
      })),
    },
  } satisfies Save;
  const confirmed: AnnualScenario = {
    start: model.period.from,
    label: "Confirmed information",
    timeline: [],
    possibleCredits: [],
    assumptions: [
      "Includes only reported due dates with established eligibility and exact amounts.",
    ],
    report: estimateAnnual(confirmedInput, data, metals, prepared),
  };
  if (
    estimatedSchedule ||
    !model.policy.paymentsComplete ||
    confirmedInput.payments.length !==
      model.payments.filter((row) => row.kind !== "charity").length
  ) {
    if (confirmed.report.total !== undefined)
      confirmed.report.status = "partial";
    confirmed.report.issues.push(
      "The confirmed subtotal does not establish a lower bound or cover unknown dates, balances or payments.",
    );
  }

  const alternatives: AnnualScenario[] = [central];
  const impacts: Impact[] = [];
  function assess(
    label: string,
    question: string,
    runs: AnnualScenario[],
    exhaustive: boolean,
  ) {
    const all = [central, ...runs];
    const valid = all.filter(complete);
    let impact: bigint | undefined;
    if (valid.length === all.length) {
      const totals = valid.map((entry) => entry.report.total!);
      const min = totals.reduce((a, b) => (a < b ? a : b));
      impact = totals.reduce((a, b) => (a > b ? a : b)) - min;
    }
    impacts.push({
      label,
      question,
      impact,
      evaluated: runs.length,
      exhaustive,
    });
    alternatives.push(...runs);
  }
  let schedules: Comparison["schedules"];
  if (estimatedSchedule && plan.start && plan.start.from !== plan.start.to) {
    const candidates = candidateDates(plan.start);
    const options = candidates.dates.filter((date) => date <= model.period.to);
    const runs = options
      .filter((date) => date !== central.start)
      .map((start) =>
        evaluate("First qualifying date · " + start, centralChoices, { start }),
      );
    const counts = [central, ...runs]
      .filter((scenario) => scenario.report.rows.length || complete(scenario))
      .map((scenario) => scenario.report.rows.length);
    schedules = {
      evaluated: options.length,
      complete: [central, ...runs].filter(complete).length,
      exhaustive: candidates.exhaustive,
      minCount: counts.length ? Math.min(...counts) : 0,
      maxCount: counts.length ? Math.max(...counts) : 0,
    };
    assess(
      "First qualifying date",
      "Check when savings first reached Nisab. A month or dated balance can narrow the schedule.",
      runs,
      candidates.exhaustive,
    );
  }
  function varyDate(
    key: string,
    label: string,
    window: DateWindow,
    question: string,
  ) {
    if (window.from === window.to) return;
    const values = candidateDates(window, 5);
    assess(
      label,
      question,
      values.dates.map((date) =>
        evaluate(label + " · " + date, centralChoices, {
          dates: { [key]: date },
        }),
      ),
      values.exhaustive,
    );
  }
  function varyAmount(key: string, label: string, question: string) {
    assess(
      label,
      question,
      (["low", "high"] as const).map((side) =>
        evaluate(label + " · " + side, centralChoices, {
          amounts: { [key]: side },
        }),
      ),
      false,
    );
  }
  if (estimatedSchedule)
    plan.interruptions.forEach((entry, i) => {
      if (entry.drop)
        varyDate(
          "drop:" + i,
          "Savings drop " + entry.drop.from,
          entry.drop,
          "Check when total eligible savings fell below Nisab.",
        );
      if (entry.recovery)
        varyDate(
          "recovery:" + i,
          "Savings recovery " + entry.recovery.from,
          entry.recovery,
          "Look for a balance around the recovery.",
        );
      if (!entry.resumed && !entry.belowThrough)
        impacts.push({
          label: "Unknown recovery after " + entry.from,
          question:
            "Check when savings returned to Nisab, or confirm that they stayed below it.",
          evaluated: 0,
          exhaustive: false,
        });
    });
  for (const row of plan.rows) {
    if (row.wealth?.kind === "range")
      varyAmount(
        "balance:" + row.date,
        "Balance on " + row.date,
        "Check the balance or younger savings near this assessment date.",
      );
  }
  for (const row of help.memories) {
    varyDate(
      "memory:" + row.id,
      "Date of a balance near " + row.when.from,
      row.when,
      "Look for a statement to date this remembered balance.",
    );
    if (row.value.min !== row.value.max)
      varyAmount(
        "memory:" + row.id,
        "Remembered balance near " + row.when.from,
        "Narrow the amount using a statement or savings record.",
      );
  }
  for (const line of central.timeline) {
    const review = help.reviews.find((row) => row.date === line.date);
    if (
      !line.observation &&
      line.amount &&
      line.amount.lo !== line.amount.hi &&
      (help.useProposals ||
        review?.decision === "accepted" ||
        review?.decision === "edited")
    )
      varyAmount(
        "proposal:" + line.date,
        "Reconstructed balance on " + line.date,
        "Check a statement near this assessment date.",
      );
  }
  for (const row of help.events.filter(
    (row) =>
      !["transfer", "eligible-purchase", "independent", "inheritance"].includes(
        row.kind,
      ),
  )) {
    const label = row.kind.replaceAll("-", " ") + " near " + row.when.from;
    const question =
      "Check the timing and net change in eligible savings for this event.";
    varyDate("event:" + row.id, label + " · date", row.when, question);
    if (row.value.min !== row.value.max)
      varyAmount("event:" + row.id, label + " · amount", question);
  }
  const datedObligations = new Set(central.report.rows.map((row) => row.date));
  for (const row of model.payments.filter((row) => row.kind !== "charity")) {
    if (row.value.max === null) {
      impacts.push({
        label: "Payment amount unknown",
        question: "Find a receipt or a plausible range for what you paid.",
        evaluated: 0,
        exhaustive: false,
      });
    } else if (
      row.value.min !== row.value.max &&
      isLinkedCredit(
        row,
        model.pools[0].id,
        datedObligations,
        plan.paymentsThrough ?? model.period.to,
      )
    ) {
      varyAmount(
        "payment:" + row.id,
        "Linked payment on " + row.due,
        "Check the receipt for the actual amount paid.",
      );
    }
  }
  if (
    model.payments.some(
      (row) =>
        row.kind !== "charity" &&
        !isLinkedCredit(
          row,
          model.pools[0].id,
          datedObligations,
          plan.paymentsThrough ?? model.period.to,
        ),
    )
  ) {
    const runs = (["earliest", "latest"] as const).flatMap((payments) =>
      (["low", "high"] as const).map((paymentAmount) =>
        evaluate("Possible payment · " + payments + " compatible date", {
          ...centralChoices,
          payments,
          paymentAmount,
        }),
      ),
    );
    if (runs.some((entry) => entry.possibleCredits.length))
      assess(
        "Possible historical payments",
        "Check payment intent, receipt date, amount and which obligation it covered.",
        runs,
        false,
      );
    else
      impacts.push({
        label: "Possible historical payments",
        question:
          "Identify the relevant assessment, a usable amount and a compatible payment date.",
        evaluated: runs.length,
        exhaustive: false,
      });
  }
  if (
    model.prices.some(
      (row) => row.kind !== "usd" && row.value.max !== row.value.min,
    )
  ) {
    assess(
      "Historical Nisab range",
      "Check a dated quote on assessments near Nisab.",
      (["low", "high"] as const).map((prices) =>
        evaluate("Historical Nisab · " + prices + " assumptions", {
          ...centralChoices,
          prices,
        }),
      ),
      false,
    );
  }
  if (
    model.prices.some(
      (row) =>
        row.kind !== "usd" &&
        (row.basis === "monthly-average" || metals?.frequency === "monthly"),
    )
  ) {
    assess(
      "Dated and monthly valuations",
      "Check dated market evidence when a monthly figure changes eligibility.",
      [
        evaluate("Prefer supplied monthly valuations", {
          ...centralChoices,
          valuation: "monthly",
        }),
      ],
      true,
    );
  }
  if (
    central.report.rows.some((row) => row.issue?.startsWith("Load historical"))
  )
    impacts.push({
      label: "Missing historical valuation",
      question: "Supply a dated metal quote for the affected assessment.",
      evaluated: 0,
      exhaustive: false,
    });
  if (
    central.report.rows.some((row) =>
      row.issue?.startsWith("Enter the savings"),
    )
  )
    impacts.push({
      label: "Missing assessment balances",
      question: "Add a remembered balance or review the assistant’s proposals.",
      evaluated: 0,
      exhaustive: false,
    });
  const custom = help.custom
    ? evaluate("Custom scenario", help.custom)
    : undefined;
  if (custom) alternatives.push(custom);
  if (
    estimatedSchedule &&
    plan.start &&
    plan.start.from !== plan.start.to &&
    help.events.length &&
    help.useProposals
  ) {
    for (const side of ["early", "late"] as const)
      alternatives.push(
        evaluate("Combined schedule and event dates · " + side, {
          ...centralChoices,
          start: side,
          events: side,
        }),
      );
  }
  if (estimatedSchedule) {
    const index = plan.interruptions.findIndex(
      (entry) =>
        entry.drop &&
        entry.drop.from !== entry.drop.to &&
        entry.recovery &&
        entry.recovery.from !== entry.recovery.to,
    );
    if (index >= 0) {
      const window = plan.interruptions[index];
      alternatives.push(
        evaluate("Combined early drop and late recovery", centralChoices, {
          dates: {
            ["drop:" + index]: window.drop!.from,
            ["recovery:" + index]: window.recovery!.to,
          },
        }),
      );
    }
  }
  const eligible = alternatives
    .filter(complete)
    .sort((a, b) =>
      a.report.total! < b.report.total!
        ? -1
        : a.report.total! > b.report.total!
          ? 1
          : 0,
    );
  const lower =
    eligible.length > 1
      ? { ...eligible[0], label: eligible[0].label }
      : undefined;
  const higher =
    eligible.length > 1
      ? {
          ...eligible[eligible.length - 1],
          label: eligible[eligible.length - 1].label,
        }
      : undefined;
  impacts.sort((a, b) =>
    a.impact === undefined
      ? b.impact === undefined
        ? a.label.localeCompare(b.label)
        : 1
      : b.impact === undefined
        ? -1
        : a.impact === b.impact
          ? a.label.localeCompare(b.label)
          : a.impact > b.impact
            ? -1
            : 1,
  );
  return { confirmed, central, lower, higher, custom, impacts, schedules };
}

export function differences(base: AnnualScenario, alternative: AnnualScenario) {
  const before = new Map(base.report.rows.map((row) => [row.date, row]));
  const after = new Map(alternative.report.rows.map((row) => [row.date, row]));
  const dates = [...new Set([...before.keys(), ...after.keys()])].sort();
  return dates.flatMap((date) => {
    const left = before.get(date);
    const right = after.get(date);
    if (!left || !right)
      return [
        {
          date,
          reason: left
            ? "Only on the central schedule"
            : "Only on this schedule",
          change: undefined,
        },
      ];
    const result = (row: typeof left) => row.outstanding;
    const change =
      result(left) === undefined || result(right) === undefined
        ? undefined
        : result(right)! - result(left)!;
    if (change === 0n || (change === undefined && left.issue === right.issue))
      return [];
    const reason =
      left.issue !== right.issue
        ? "Assessment information changed"
        : left.basis !== right.basis
          ? "Eligibility changed"
          : left.assessed !== right.assessed && left.credit !== right.credit
            ? "Assessment and payment credit changed"
            : left.assessed !== right.assessed
              ? "Assessed wealth changed"
              : "Payment credit changed";
    return [{ date, reason, change }];
  });
}
