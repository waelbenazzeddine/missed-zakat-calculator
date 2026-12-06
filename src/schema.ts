import { z } from "zod";
import { isCivil, ordinal } from "./calendar";
import { ticks } from "./quantity";

export const date = z
  .string()
  .refine(isCivil, "Enter a valid Gregorian date from 1900 to 2199.");
export const id = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/, "Invalid identifier.");
export const amount = z
  .string()
  .regex(
    /^(0|[1-9]\d{0,14})(\.\d{1,8})?$/,
    "Enter a nonnegative decimal with up to 8 decimal places.",
  );
const note = z.string().max(300);
export const unit = z.enum(["EUR", "USD", "gold", "silver"]);
const poolUnit = z.enum(["EUR", "gold", "silver"]);
export const benchmark = z.enum(["gold", "silver", "lower"]);
export const priceKind = z.enum(["gold", "silver", "usd"]);
export const range = z
  .strictObject({ min: amount, max: amount.nullable() })
  .refine(
    (value) => value.max === null || ticks(value.min) <= ticks(value.max),
    {
      message: "Upper amount must be at least the lower amount.",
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
        message:
          "Use grams or troy ounces for physical metal and EUR or USD for other assets.",
      });
    }
    if (
      (item.category === "interest" || item.category === "personal") &&
      item.treatment === "include"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["treatment"],
        message:
          "Personal property and amounts identified as interest cannot be included as ordinary principal.",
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
    "Enter finite positive lower and upper prices.",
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
  note,
});

const annualRow = z.strictObject({
  date,
  wealth: z
    .strictObject({
      kind: z.enum(["exact", "estimate", "range"]),
      value: range.refine((value) => value.max !== null, "Enter both amounts."),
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
});
const annual = z.strictObject({
  started: z.boolean(),
  schedule: z.enum(["estimate", "known"]),
  yearOnly: z.boolean().optional(),
  paymentsThrough: date.optional(),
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
      "Enter an ordered historical period of at most 24,001 days.",
    );
  }
  if (new Set(model.policy.offsets).size !== model.policy.offsets.length) {
    problem(["policy", "offsets"], "Calendar offsets must be unique.");
  }
  if (model.annual) {
    if (model.annual.paymentsThrough && model.annual.paymentsThrough < to)
      problem(
        ["annual", "paymentsThrough"],
        "The payment cutoff must be on or after the review date.",
      );
    const seen = new Set<string>();
    for (const [index, row] of model.annual.rows.entries()) {
      if (seen.has(row.date))
        problem(["annual", "rows", index], "Use one annual record per date.");
      seen.add(row.date);
      if (
        row.wealth &&
        row.wealth.kind !== "range" &&
        ticks(row.wealth.value.min) !== ticks(row.wealth.value.max!)
      )
        problem(
          ["annual", "rows", index],
          "Enter one amount for exact or estimated savings.",
        );
      if (
        row.recent &&
        (!row.wealth || ticks(row.recent) > ticks(row.wealth.value.min))
      )
        problem(
          ["annual", "rows", index],
          "Recent savings must fit within the lowest balance.",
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
          "Enter ordered, non-overlapping interruptions.",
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
        problem([key, index, "id"], "Duplicate identifiers are invalid.");
      ids.add(row.id);
      if ("poolId" in row && !pools.has(row.poolId))
        problem([key, index, "poolId"], "Unknown wealth pool.");
      if ("from" in row && row.from && row.to && row.from > row.to)
        problem([key, index], "End date precedes start date.");
    }
  }
  for (const key of ["observations", "events"] as const) {
    const seen = new Set<string>();
    model[key].forEach((row, i) => {
      const signature = row.poolId + row.date;
      if (seen.has(signature))
        problem([key, i, "date"], "Use one record per pool and date.");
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
        "Each nominal anniversary may be corrected once, by up to three days.",
      );
    }
    nominal.add(signature);
  });
  const quoteDays = new Set<string>();
  model.prices.forEach((row, i) => {
    if (row.basis === "dated" && row.from !== row.to)
      problem(["prices", i], "A dated quote applies to one date.");
    if (row.retrieved && row.retrieved < row.to)
      problem(
        ["prices", i, "retrieved"],
        "Retrieval cannot predate the end of the price evidence.",
      );
    if (row.basis === "dated") {
      const signature = row.kind + row.from;
      if (quoteDays.has(signature))
        problem(["prices", i], "Duplicate quote for this date and benchmark.");
      quoteDays.add(signature);
    }
  });
  model.payments.forEach((row, i) => {
    if ((row.from === undefined) !== (row.to === undefined))
      problem(
        ["payments", i],
        "Enter both date limits, or leave both unknown.",
      );
    if ((row.kind === "zakat" || row.kind === "advance") && !row.due) {
      problem(
        ["payments", i, "due"],
        "A linked payment needs a due date. Use unallocated if the date is unknown.",
      );
    }
  });
});
