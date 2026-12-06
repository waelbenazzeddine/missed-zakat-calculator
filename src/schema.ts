import { diagnostic } from "./i18n";
import { z } from "zod";
import { isCivil, ordinal } from "./calendar";
import { reviewStart, validDateWindow, workingDate } from "./approximate-date";
import { ticks } from "./quantity";

export const date = z.string().refine(isCivil, {
  error: () => diagnostic("schema.enter_valid_gregorian_date_from_to"),
});
export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/, {
  error: () => diagnostic("schema.invalid_identifier"),
});
export const amount = z.string().regex(/^(0|[1-9]\d{0,14})(\.\d{1,8})?$/, {
  error: () =>
    diagnostic("schema.enter_nonnegative_decimal_with_up_to_decimal"),
});
const note = z.string().max(300);
const dateWindow = z
  .strictObject({
    kind: z.enum(["gregorian", "hijri", "month", "year", "range"]),
    from: date,
    to: date,
    preferred: date.optional(),
    hijri: z
      .strictObject({
        year: z.number().int().min(1200).max(1700),
        month: z.number().int().min(1).max(12),
        day: z.number().int().min(1).max(30),
        offset: z.number().int().min(-2).max(2),
      })
      .optional(),
  })
  .refine(validDateWindow, {
    error: () => diagnostic("schema.enter_valid_date_or_date_window"),
  });
export const calculationCurrency = z.enum(["EUR", "USD", "GBP", "CAD", "CHF"]);
export type CalculationCurrency = z.infer<typeof calculationCurrency>;
export const unit = z.enum([...calculationCurrency.options, "gold", "silver"]);
const poolUnit = z.enum(["EUR", "gold", "silver"]);
export const benchmark = z.enum(["gold", "silver", "lower"]);
export const priceKind = z.enum(["gold", "silver", "usd"]);
export const range = z
  .strictObject({ min: amount, max: amount.nullable() })
  .refine(
    (value) => value.max === null || ticks(value.min) <= ticks(value.max),
    {
      error: () => diagnostic("schema.upper_amount_must_be_at_least_the"),
      path: ["max"],
    },
  );
export type Range = z.infer<typeof range>;

const asset = z
  .strictObject({
    category: z.enum([
      "cash",
      "gold",
      "silver",
      "shares",
      "trade",
      "receivables",
      "crypto",
      "other",
      "personal",
      "interest",
    ]),
    treatment: z.enum(["include", "exclude", "unresolved"]),
    unit: z.enum(["EUR", "USD", "g", "oz"]),
    value: range,
    fineness: z.number().int().min(1).max(10_000),
    note,
  })
  .superRefine((item, ctx) => {
    const metal = item.category === "gold" || item.category === "silver";
    if (metal !== (item.unit === "g" || item.unit === "oz")) {
      ctx.addIssue({
        code: "custom",
        path: ["unit"],
        message: diagnostic("schema.use_grams_or_troy_ounces_for_physical"),
      });
    }
    if (
      (item.category === "interest" || item.category === "personal") &&
      item.treatment === "include"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["treatment"],
        message: diagnostic(
          "schema.personal_property_and_amounts_identified_as_interest",
        ),
      });
    }
  });

const pool = z.strictObject({
  id,
  name: z.string().min(1).max(70),
  unit: poolUnit,
  opening: z.enum(["unknown", "fresh"]),
});
const observation = z.strictObject({
  id,
  poolId: id,
  date,
  total: range,
  assets: z.array(asset).max(40),
  complete: z.boolean(),
  principalDebt: amount.optional(),
  nettedDebt: z.boolean(),
  note,
});
const constraint = z.strictObject({
  id,
  poolId: id,
  from: date,
  to: date,
  total: range,
  note,
});
const flow = z.strictObject({
  id,
  poolId: id,
  date,
  kind: z.enum([
    "income",
    "expense",
    "transfer",
    "acquisition",
    "sale",
    "debt-repayment",
    "zakat-paid",
    "net-change",
    "net-decrease",
  ]),
  value: range,
  note,
});
const quote = z.strictObject({
  id,
  kind: priceKind,
  from: date,
  to: date,
  value: range.refine(
    (value) => ticks(value.min) > 0n && value.max !== null,
    diagnostic("schema.enter_finite_positive_lower_and_upper_prices"),
  ),
  source: z.string().trim().min(1).max(150),
  retrieved: date.optional(),
  basis: z.enum(["dated", "period", "monthly-average"]),
});
const continuity = z.strictObject({
  id,
  poolId: id,
  from: date,
  to: date,
  note,
});
const event = z.strictObject({
  id,
  poolId: id,
  date,
  nominal: date.optional(),
  note,
});
const payment = z.strictObject({
  id,
  poolId: id,
  from: date.optional(),
  to: date.optional(),
  due: date.optional(),
  kind: z.enum(["zakat", "advance", "charity", "unallocated"]),
  unit,
  value: range,
  confirmed: z.boolean(),
  approximate: z.boolean().optional(),
  when: dateWindow.optional(),
  note,
});

const finiteRange = range.refine((value) => value.max !== null, {
  error: () => diagnostic("schema.enter_both_amounts"),
});
export const methods = ["none", "linear", "stable", "events", "flows"] as const;
export const flowKinds = [
  "monthly-savings",
  "monthly-income",
  "gift",
  "inheritance",
  "sale",
  "expense",
  "valuation-rise",
  "valuation-fall",
  "transfer",
  "eligible-purchase",
  "independent",
] as const;
const amountChoice = z.enum(["low", "central", "high"]);
const dateChoice = z.enum(["early", "central", "late"]);
const scenario = z.strictObject({
  start: dateChoice,
  events: dateChoice,
  interruptions: dateChoice,
  wealth: amountChoice,
  prices: amountChoice,
  payments: z.enum(["recorded", "earliest", "latest"]),
  paymentAmount: amountChoice,
  method: z.enum(methods).optional(),
  valuation: z.enum(["regular", "monthly"]).optional(),
});
const assistance = z.strictObject({
  method: z.enum(methods),
  useProposals: z.boolean(),
  memories: z
    .array(
      z.strictObject({
        id,
        when: dateWindow,
        kind: z.enum(["exact", "estimate", "range"]),
        value: finiteRange,
        note,
      }),
    )
    .max(250),
  limits: z
    .array(
      z.strictObject({ id, from: date, to: date, value: finiteRange, note }),
    )
    .max(250),
  events: z
    .array(
      z.strictObject({
        id,
        when: dateWindow,
        through: date.optional(),
        kind: z.enum(flowKinds),
        value: finiteRange,
        savingsRate: z.number().int().min(0).max(100).optional(),
        note,
      }),
    )
    .max(250),
  reviews: z
    .array(
      z.strictObject({
        date,
        decision: z.enum(["accepted", "rejected", "edited"]),
        value: finiteRange.optional(),
      }),
    )
    .max(250),
  coverage: z.strictObject({ from: date, to: date }).optional(),
  custom: scenario.optional(),
});

const annualRow = z.strictObject({
  date,
  wealth: z
    .strictObject({
      kind: z.enum(["exact", "estimate", "range"]),
      value: range.refine((value) => value.max !== null, {
        error: () => diagnostic("schema.enter_both_amounts"),
      }),
    })
    .optional(),
  eligibility: z.enum(["estimate", "established", "none", "review"]),
  recent: amount.optional(),
  note,
});
const interruption = z.strictObject({
  from: date,
  resumed: date.optional(),
  belowThrough: date.optional(),
  drop: dateWindow.optional(),
  recovery: dateWindow.optional(),
});
const annual = z.strictObject({
  started: z.boolean(),
  schedule: z.enum(["estimate", "known"]),
  yearOnly: z.boolean().optional(),
  start: dateWindow.optional(),
  reviewPeriod: z.strictObject({ from: date, to: date }).optional(),
  assistance: assistance.optional(),
  paymentsThrough: date.optional(),
  currency: calculationCurrency.optional(),
  currencyDataset: z
    .string()
    .regex(/^ecb-(?:gbp|cad|chf)-[a-f0-9]{64}$/)
    .optional(),
  rows: z.array(annualRow).max(250),
  interruptions: z.array(interruption).max(100),
});

const saveShape = z.strictObject({
  version: z.literal(2),
  period: z.strictObject({ from: date, to: date }),
  policy: z.strictObject({
    nisab: benchmark,
    debt: z.literal("no-unpaid-deduction"),
    hawl: z.literal("continuous"),
    basis: z.enum(["conservative", "daily"]),
    calendar: z.literal("tabular-civil"),
    offsets: z.array(z.number().int().min(-2).max(2)).min(1).max(5),
    fx: z.enum(["exact", "closure-reference"]),
    independent: z.boolean(),
    paymentsComplete: z.boolean(),
  }),
  pools: z.array(pool).min(1).max(12),
  observations: z.array(observation).max(2500),
  constraints: z.array(constraint).max(2500),
  flows: z.array(flow).max(24_000),
  prices: z.array(quote).max(2500),
  continuity: z.array(continuity).max(1000),
  events: z.array(event).max(1000),
  payments: z.array(payment).max(2500),
  dataset: z.string().regex(/^ecb-usd-[a-f0-9]{64}$/),
  metalDataset: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  migrationNotes: z.array(note).max(12),
  annual: annual.optional(),
});
export type Save = z.infer<typeof saveShape>;
export type Annual = z.infer<typeof annual>;
export type AnnualRow = z.infer<typeof annualRow>;
export type Assistance = z.infer<typeof assistance>;
export type ScenarioChoices = z.infer<typeof scenario>;
export type RowKey =
  | "pools"
  | "observations"
  | "constraints"
  | "flows"
  | "prices"
  | "continuity"
  | "events"
  | "payments";
export type Asset = z.infer<typeof asset>;
export type Pool = z.infer<typeof pool>;
export type Payment = z.infer<typeof payment>;
export type PriceKind = z.infer<typeof priceKind>;
export type Unit = z.infer<typeof unit>;

export const saveSchema = saveShape.superRefine((model, ctx) => {
  const problem = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: "custom", path, message });
  const { from, to } = model.period;
  if (from > to || ordinal(to) - ordinal(from) > 24_000) {
    problem(
      ["period"],
      diagnostic("schema.enter_an_ordered_historical_period_of_at"),
    );
  }
  if (new Set(model.policy.offsets).size !== model.policy.offsets.length) {
    problem(
      ["policy", "offsets"],
      diagnostic("schema.calendar_offsets_must_be_unique"),
    );
  }
  if (model.annual) {
    const annualPlan = model.annual;
    const currency = annualPlan.currency ?? "EUR";
    if (
      ["GBP", "CAD", "CHF"].includes(currency)
        ? !annualPlan.currencyDataset?.startsWith(
            `ecb-${currency.toLowerCase()}-`,
          )
        : annualPlan.currencyDataset !== undefined
    )
      problem(
        ["annual", "currencyDataset"],
        "The saved exchange-rate series does not match the calculation currency.",
      );
    const scope = annualPlan.reviewPeriod ?? model.period;
    if (
      scope.from > scope.to ||
      ordinal(scope.to) - ordinal(scope.from) > 24_000
    )
      problem(
        ["annual", "reviewPeriod"],
        diagnostic("schema.enter_an_ordered_annual_review_period_of"),
      );
    if (
      annualPlan.start &&
      (annualPlan.start.from > scope.to ||
        scope.from !==
          (annualPlan.schedule === "known"
            ? annualPlan.start.from
            : reviewStart(annualPlan.start, scope.to)))
    ) {
      problem(
        ["annual", "start"],
        diagnostic("schema.the_working_start_must_match_the_saved"),
      );
    }
    const help = annualPlan.assistance;
    if (help) {
      const unique = (values: string[]) =>
        new Set(values).size === values.length;
      if (
        ![help.memories, help.limits, help.events].every((rows) =>
          unique(rows.map((row) => row.id)),
        ) ||
        !unique(help.reviews.map((row) => row.date))
      )
        problem(
          ["annual", "assistance"],
          diagnostic("schema.duplicate_reconstruction_records"),
        );
      help.memories.forEach((row, i) => {
        if (
          row.kind !== "range" &&
          ticks(row.value.min) !== ticks(row.value.max!)
        )
          problem(
            ["annual", "assistance", "memories", i],
            diagnostic("schema.enter_one_amount_for_an_exact_or"),
          );
      });
      if (
        help.limits.some((row) => row.from > row.to) ||
        (help.coverage && help.coverage.from > help.coverage.to)
      )
        problem(
          ["annual", "assistance"],
          diagnostic("schema.enter_ordered_reconstruction_periods"),
        );
      help.events.forEach((row, i) => {
        const monthly =
          row.kind === "monthly-savings" || row.kind === "monthly-income";
        if (
          (monthly && (!row.through || row.through < row.when.to)) ||
          (!monthly && row.through) ||
          (row.kind === "monthly-income") !== (row.savingsRate !== undefined)
        ) {
          problem(
            ["annual", "assistance", "events", i],
            diagnostic("schema.monthly_records_need_an_end_date_gross"),
          );
        }
      });
      help.reviews.forEach((row, i) => {
        if ((row.decision === "edited") !== Boolean(row.value))
          problem(
            ["annual", "assistance", "reviews", i],
            diagnostic("schema.an_edited_proposal_needs_saved_amount_or"),
          );
      });
    }
    if (model.annual.paymentsThrough && model.annual.paymentsThrough < scope.to)
      problem(
        ["annual", "paymentsThrough"],
        diagnostic("schema.the_payment_cutoff_must_be_on_or"),
      );
    const seen = new Set<string>();
    for (const [index, row] of model.annual.rows.entries()) {
      if (seen.has(row.date))
        problem(
          ["annual", "rows", index],
          diagnostic("schema.use_one_annual_record_per_date"),
        );
      seen.add(row.date);
      if (
        row.wealth &&
        row.wealth.kind !== "range" &&
        ticks(row.wealth.value.min) !== ticks(row.wealth.value.max!)
      )
        problem(
          ["annual", "rows", index],
          diagnostic("schema.enter_one_amount_for_exact_or_estimated"),
        );
      if (
        row.recent &&
        (!row.wealth || ticks(row.recent) > ticks(row.wealth.value.min))
      )
        problem(
          ["annual", "rows", index],
          diagnostic("schema.recent_savings_must_fit_within_the_lowest"),
        );
    }
    let previousEnd = "";
    for (const [index, row] of model.annual.interruptions.entries()) {
      if (
        row.from <= previousEnd ||
        (row.resumed && row.from >= row.resumed) ||
        (row.belowThrough && (row.resumed || row.belowThrough < row.from))
      )
        problem(
          ["annual", "interruptions", index],
          diagnostic("schema.enter_ordered_non_overlapping_interruptions"),
        );
      if (
        (row.drop && row.from !== workingDate(row.drop)) ||
        (row.recovery && row.resumed !== workingDate(row.recovery))
      )
        problem(
          ["annual", "interruptions", index],
          diagnostic("schema.working_dates_must_match_the_saved_interruption"),
        );
      previousEnd = row.resumed ?? "9999";
    }
  }
  const pools = new Set(model.pools.map((row) => row.id));
  const keys: RowKey[] = [
    "pools",
    "observations",
    "constraints",
    "flows",
    "prices",
    "continuity",
    "events",
    "payments",
  ];
  for (const key of keys) {
    const ids = new Set<string>();
    for (const [index, row] of model[key].entries()) {
      if (ids.has(row.id))
        problem(
          [key, index, "id"],
          diagnostic("schema.duplicate_identifiers_are_invalid"),
        );
      ids.add(row.id);
      if ("poolId" in row && !pools.has(row.poolId))
        problem(
          [key, index, "poolId"],
          diagnostic("schema.unknown_wealth_pool"),
        );
      if ("from" in row && row.from && row.to && row.from > row.to)
        problem(
          [key, index],
          diagnostic("schema.end_date_precedes_start_date"),
        );
    }
  }
  for (const key of ["observations", "events"] as const) {
    const seen = new Set<string>();
    model[key].forEach((row, i) => {
      const signature = row.poolId + row.date;
      if (seen.has(signature))
        problem(
          [key, i, "date"],
          diagnostic("schema.use_one_record_per_pool_and_date"),
        );
      seen.add(signature);
    });
  }
  const nominal = new Set<string>();
  model.events.forEach((row, i) => {
    const signature = row.poolId + row.nominal;
    if (
      row.nominal &&
      (nominal.has(signature) ||
        Math.abs(ordinal(row.nominal) - ordinal(row.date)) > 3)
    ) {
      problem(
        ["events", i, "nominal"],
        diagnostic("schema.each_nominal_anniversary_may_be_corrected_once"),
      );
    }
    nominal.add(signature);
  });
  const quoteDays = new Set<string>();
  model.prices.forEach((row, i) => {
    if (row.basis === "dated" && row.from !== row.to)
      problem(
        ["prices", i],
        diagnostic("schema.dated_quote_applies_to_one_date"),
      );
    if (row.retrieved && row.retrieved < row.to)
      problem(
        ["prices", i, "retrieved"],
        diagnostic("schema.retrieval_cannot_predate_the_end_of_the"),
      );
    if (row.basis === "dated") {
      const signature = row.kind + row.from;
      if (quoteDays.has(signature))
        problem(
          ["prices", i],
          diagnostic("schema.duplicate_quote_for_this_date_and_benchmark"),
        );
      quoteDays.add(signature);
    }
  });
  model.payments.forEach((row, i) => {
    if (row.when && (row.when.from !== row.from || row.when.to !== row.to))
      problem(
        ["payments", i, "when"],
        diagnostic("schema.payment_dates_must_match_the_saved_date"),
      );
    if ((row.from === undefined) !== (row.to === undefined))
      problem(
        ["payments", i],
        diagnostic("schema.enter_both_date_limits_or_leave_both"),
      );
    if ((row.kind === "zakat" || row.kind === "advance") && !row.due) {
      problem(
        ["payments", i, "due"],
        diagnostic("schema.linked_payment_needs_due_date_use_unallocated"),
      );
    }
  });
});
