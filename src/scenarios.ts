import { diagnostic, isolate, tr } from "./i18n";
import {
  annualDates,
  annualScope,
  estimateAnnual,
  isLinkedCredit,
  newAnnualRow,
  omittedObligations,
  prepareAnnual,
  scheduleConflict,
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
  omittedObligations?: string[];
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
    needsReview?: number;
  };
};

const complete = (scenario: AnnualScenario) =>
  scenario.report.status === "exact" || scenario.report.status === "estimate";
const sideLabel = (side: string) =>
  ({
    low: tr("low", "basses", "الأدنى"),
    high: tr("high", "hautes", "الأعلى"),
    early: tr("early", "plus tôt", "أبكر"),
    late: tr("late", "plus tard", "لاحقًا"),
    earliest: tr("earliest", "la plus ancienne", "الأول"),
    latest: tr("latest", "la plus récente", "الأخير"),
  })[side] ?? side;
const description = (side: string) =>
  side === "central"
    ? diagnostic("scenarios.working_values")
    : tr(
        side + " assumptions",
        "hypothèses " + sideLabel(side),
        "الافتراضات " + sideLabel(side),
      );

export function compareAnnual(
  save: Save,
  data: FxDataset,
  metals?: MetalDataset,
  exchange?: FxDataset,
): Comparison {
  const model = annualScope(save);
  const prepared = prepareAnnual(model, data, metals, exchange);
  const plan = model.annual!;
  const currency = plan.currency ?? "EUR";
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
          ? diagnostic("scenarios.first_qualifying_date_used", start)
          : diagnostic("scenarios.reported_due_dates"),
        methodNames()[choices.method ?? help.method],
        diagnostic(
          "scenarios.balances_and_events",
          description(choices.wealth),
        ),
        diagnostic(
          "scenarios.historical_thresholds",
          description(choices.prices),
        ),
        ...(choices.valuation === "monthly"
          ? [
              diagnostic(
                "scenarios.prefer_supplied_monthly_averages_where_present",
              ),
            ]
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
    const omitted = omittedObligations(model, dates);
    if (omitted.length) {
      scenario.omittedObligations = omitted;
      scenario.report.issues = omitted.map(scheduleConflict);
      return scenario;
    }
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
              (line.observation?.kind === "exact" && line.datedObservation)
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
          !(
            entry.unit === currency ||
            (currency === "EUR" && entry.unit === "USD")
          ) ||
          entry.value.max === null
        ) {
          unresolved.push(
            diagnostic(
              "scenarios.possible_payment_has_unknown_amount_or_needs",
            ),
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
          entry.unit === "USD" && currency === "EUR"
            ? prepared.prices.dollarsToEur(point(value), day)
            : undefined;
        if (converted?.missing || converted?.band.hi === null) {
          unresolved.push(
            diagnostic(
              "scenarios.possible_usd_payment_needs_an_exchange_rate",
              day,
            ),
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
        diagnostic(
          "scenarios.possible_payments_assigned_once_to_the_compatible",
          sideLabel(choices.payments),
        ),
      );
    } else
      scenario.assumptions.push(
        diagnostic(
          "scenarios.credits_use_the_recorded_confirmed_payment_links",
        ),
      );
    for (const row of input.annual!.interruptions)
      scenario.assumptions.push(
        diagnostic(
          "scenarios.savings_drop_on",
          row.from,
          row.resumed
            ? tr(
                " · recovery ",
                " · retour au nisab le ",
                " · بلوغ النصاب مجددًا في ",
              ) + isolate(row.resumed)
            : tr(
                " · recovery date unknown",
                " · date de retour au nisab inconnue",
                " · تاريخ العودة إلى النصاب غير معلوم",
              ),
        ),
      );
    if (help.events.length)
      scenario.assumptions.push(
        diagnostic("scenarios.event_dates", description(choices.events)),
      );
    return scenario;
  }

  const central = evaluate(diagnostic("assistant-ui.central_reconstruction"));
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
    label: diagnostic("assistant-ui.confirmed_information"),
    timeline: [],
    possibleCredits: [],
    assumptions: [
      diagnostic("scenarios.includes_only_reported_due_dates_with_established"),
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
      diagnostic("scenarios.the_confirmed_subtotal_does_not_establish_lower"),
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
        evaluate(
          diagnostic("scenarios.first_qualifying_date", start),
          centralChoices,
          { start },
        ),
      );
    const counts = [central, ...runs]
      .filter((scenario) => scenario.report.rows.length || complete(scenario))
      .map((scenario) => scenario.report.rows.length);
    const needsReview = [central, ...runs].filter(
      (scenario) => scenario.omittedObligations,
    ).length;
    schedules = {
      evaluated: options.length,
      complete: [central, ...runs].filter(complete).length,
      exhaustive: candidates.exhaustive,
      minCount: counts.length ? Math.min(...counts) : 0,
      maxCount: counts.length ? Math.max(...counts) : 0,
      ...(needsReview ? { needsReview } : {}),
    };
    assess(
      diagnostic("assistant-ui.first_qualifying_date"),
      diagnostic("scenarios.check_when_savings_first_reached_nisab_month"),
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
        evaluate(label + " · " + sideLabel(side), centralChoices, {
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
          diagnostic("scenarios.savings_drop", entry.drop.from),
          entry.drop,
          diagnostic("scenarios.check_when_total_eligible_savings_fell_below"),
        );
      if (entry.recovery)
        varyDate(
          "recovery:" + i,
          diagnostic("scenarios.savings_recovery", entry.recovery.from),
          entry.recovery,
          diagnostic("scenarios.look_for_balance_around_the_recovery"),
        );
      if (!entry.resumed && !entry.belowThrough)
        impacts.push({
          label: diagnostic("scenarios.unknown_recovery_after", entry.from),
          question: diagnostic(
            "scenarios.check_when_savings_returned_to_nisab_or",
          ),
          evaluated: 0,
          exhaustive: false,
        });
    });
  for (const row of plan.rows) {
    if (row.wealth?.kind === "range")
      varyAmount(
        "balance:" + row.date,
        diagnostic("scenarios.balance_on", row.date),
        diagnostic("scenarios.check_the_balance_or_younger_savings_near"),
      );
  }
  for (const row of help.memories) {
    varyDate(
      "memory:" + row.id,
      diagnostic("scenarios.date_of_balance_near", row.when.from),
      row.when,
      diagnostic("scenarios.look_for_statement_to_date_this_remembered"),
    );
    if (row.value.min !== row.value.max)
      varyAmount(
        "memory:" + row.id,
        diagnostic("scenarios.remembered_balance_near", row.when.from),
        diagnostic("scenarios.narrow_the_amount_using_statement_or_savings"),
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
        diagnostic("scenarios.reconstructed_balance_on", line.date),
        diagnostic("scenarios.check_statement_near_this_assessment_date"),
      );
  }
  for (const row of help.events.filter(
    (row) =>
      !["transfer", "eligible-purchase", "independent", "inheritance"].includes(
        row.kind,
      ),
  )) {
    const label =
      tr(
        row.kind.replaceAll("-", " ") + " near ",
        "Événement proche du ",
        "حدث قريب من ",
      ) + isolate(row.when.from);
    const question = diagnostic("scenarios.check_the_timing_and_net_change_in");
    varyDate(
      "event:" + row.id,
      label + tr(" · date", " · date", " · التاريخ"),
      row.when,
      question,
    );
    if (row.value.min !== row.value.max)
      varyAmount(
        "event:" + row.id,
        label + tr(" · amount", " · montant", " · المبلغ"),
        question,
      );
  }
  const datedObligations = new Set(central.report.rows.map((row) => row.date));
  for (const row of model.payments.filter((row) => row.kind !== "charity")) {
    if (row.value.max === null) {
      impacts.push({
        label: diagnostic("scenarios.payment_amount_unknown"),
        question: diagnostic(
          "scenarios.find_receipt_or_plausible_range_for_what",
        ),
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
        diagnostic("scenarios.linked_payment_on", row.due),
        diagnostic("scenarios.check_the_receipt_for_the_actual_amount"),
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
        evaluate(
          diagnostic(
            "scenarios.possible_payment_compatible_date",
            sideLabel(payments),
          ),
          {
            ...centralChoices,
            payments,
            paymentAmount,
          },
        ),
      ),
    );
    if (runs.some((entry) => entry.possibleCredits.length))
      assess(
        diagnostic("scenarios.possible_historical_payments"),
        diagnostic("scenarios.check_payment_intent_receipt_date_amount_and"),
        runs,
        false,
      );
    else
      impacts.push({
        label: diagnostic("scenarios.possible_historical_payments"),
        question: diagnostic(
          "scenarios.identify_the_relevant_assessment_usable_amount_and",
        ),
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
      diagnostic("assistant-ui.historical_nisab_range"),
      diagnostic("scenarios.check_dated_quote_on_assessments_near_nisab"),
      (["low", "high"] as const).map((prices) =>
        evaluate(
          diagnostic(
            "scenarios.historical_nisab_assumptions",
            sideLabel(prices),
          ),
          {
            ...centralChoices,
            prices,
          },
        ),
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
      diagnostic("scenarios.dated_and_monthly_valuations"),
      diagnostic("scenarios.check_dated_market_evidence_when_monthly_figure"),
      [
        evaluate(diagnostic("scenarios.prefer_supplied_monthly_valuations"), {
          ...centralChoices,
          valuation: "monthly",
        }),
      ],
      true,
    );
  }
  if (central.report.rows.some((row) => row.missing === "valuation"))
    impacts.push({
      label: diagnostic("scenarios.missing_historical_valuation"),
      question: diagnostic(
        "scenarios.supply_dated_metal_quote_for_the_affected",
      ),
      evaluated: 0,
      exhaustive: false,
    });
  if (central.report.rows.some((row) => row.missing === "balance"))
    impacts.push({
      label: diagnostic("scenarios.missing_assessment_balances"),
      question: diagnostic(
        "scenarios.add_remembered_balance_or_review_the_assistant",
      ),
      evaluated: 0,
      exhaustive: false,
    });
  const custom = help.custom
    ? evaluate(diagnostic("assistant-ui.custom_scenario"), help.custom)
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
        evaluate(
          diagnostic("scenarios.combined_schedule_and_event_dates", side),
          {
            ...centralChoices,
            start: side,
            events: side,
          },
        ),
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
        evaluate(
          diagnostic("scenarios.combined_early_drop_and_late_recovery"),
          centralChoices,
          {
            dates: {
              ["drop:" + index]: window.drop!.from,
              ["recovery:" + index]: window.recovery!.to,
            },
          },
        ),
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
            ? diagnostic("scenarios.only_on_the_central_schedule")
            : diagnostic("scenarios.only_on_this_schedule"),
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
        ? diagnostic("scenarios.assessment_information_changed")
        : left.basis !== right.basis
          ? diagnostic("scenarios.eligibility_changed")
          : left.assessed !== right.assessed && left.credit !== right.credit
            ? diagnostic("scenarios.assessment_and_payment_credit_changed")
            : left.assessed !== right.assessed
              ? diagnostic("scenarios.assessed_wealth_changed")
              : diagnostic("scenarios.payment_credit_changed");
    return [{ date, reason, change }];
  });
}
