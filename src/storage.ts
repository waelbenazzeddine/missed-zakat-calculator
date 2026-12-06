import { diagnostic, language } from "./i18n";
import { z } from "zod";
import { civil, ordinal } from "./calendar";
import { bundled } from "./dataset";
import { parseDateWindow } from "./approximate-date";
import { date, saveSchema, type Asset, type Range, type Save } from "./schema";

export const FILE_LIMIT = 4_000_000;
const legacyNumber = z.number().finite().min(0).max(1e14);
const legacyAssets = z.object({
  liquidity: legacyNumber,
  gold_grams: legacyNumber,
  investments: legacyNumber,
  other: legacyNumber,
});
const legacy = z.object({
  version: z.literal("1.0"),
  saved_at: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T/)
    .optional(),
  config: z.object({
    puberty_date_gregorian: date.optional().nullable(),
    total_zakat_already_paid: legacyNumber.optional(),
  }),
  data_points: z
    .array(
      z.object({
        id: z.string().max(48),
        date_gregorian: date,
        assets_min: legacyAssets,
        assets_max: legacyAssets,
        debts_max: legacyNumber,
        debts_min: legacyNumber,
      }),
    )
    .max(2500),
});

export function localDate(): string {
  const local = new Date();
  return civil(
    Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()) /
      86_400_000,
  );
}

export function newSave(
  to = localDate(),
  from = civil(ordinal(to) - 730),
): Save {
  return {
    version: 2,
    period: { from, to },
    policy: {
      nisab: "lower",
      debt: "no-unpaid-deduction",
      hawl: "continuous",
      basis: "conservative",
      calendar: "tabular-civil",
      offsets: [0],
      fx: "exact",
      independent: false,
      paymentsComplete: false,
    },
    pools: [
      { id: "main", name: "Monetary wealth", unit: "EUR", opening: "unknown" },
    ],
    observations: [],
    constraints: [],
    flows: [],
    prices: [],
    continuity: [],
    events: [],
    payments: [],
    dataset: bundled.metadata.version,
    migrationNotes: [],
  };
}

function decimal(n: number) {
  const value = n.toFixed(8).replace(/\.?0+$/, "");
  if (Number(value) !== n)
    throw new Error(
      diagnostic("storage.legacy_amount_exceeds_supported_decimal_precision"),
    );
  return value || "0";
}

function migrate(input: unknown): Save {
  const old = legacy.parse(input);
  const known = old.data_points.map((row) => row.date_gregorian).sort();
  const saved = old.saved_at?.slice(0, 10);
  const validSavedDate = date.safeParse(saved);
  const candidates = [...known];
  if (old.config.puberty_date_gregorian)
    candidates.push(old.config.puberty_date_gregorian);
  if (!candidates.length && !validSavedDate.success)
    throw new Error(diagnostic("storage.legacy_save_has_no_usable_dates"));
  const last =
    [known.at(-1), validSavedDate.data]
      .filter((value): value is string => !!value)
      .sort()
      .at(-1) ?? candidates[0];
  const model = newSave(last, candidates.sort()[0] ?? last);
  model.observations = old.data_points.map((row, i) => {
    const definitions = [
      ["liquidity", "cash", "EUR"],
      ["gold_grams", "gold", "g"],
      ["investments", "shares", "EUR"],
      ["other", "other", "EUR"],
    ] as const;
    const assets: Asset[] = definitions
      .filter(
        ([field]) => row.assets_max[field] !== 0 || row.assets_min[field] !== 0,
      )
      .map(([field, category, unit]) => ({
        category,
        unit,
        value: {
          min: decimal(row.assets_min[field]),
          max: decimal(row.assets_max[field]),
        },
        treatment: category === "cash" ? "include" : "unresolved",
        fineness: 10000,
        note:
          category === "gold"
            ? "Legacy gross grams. Verify fineness before classifying."
            : "",
      }));
    return {
      id: "legacy" + i,
      poolId: "main",
      date: row.date_gregorian,
      total: unknownRange(),
      assets,
      complete: false,
      nettedDebt: false,
      note:
        "Imported legacy observation. Confirm completeness." +
        (row.debts_max || row.debts_min
          ? " Legacy debt due range " +
            row.debts_min +
            "–" +
            row.debts_max +
            " EUR."
          : ""),
    };
  });
  const paid = old.config.total_zakat_already_paid;
  if (paid)
    model.payments.push({
      id: "legacy-paid",
      poolId: "main",
      kind: "unallocated",
      unit: "EUR",
      value: { min: decimal(paid), max: decimal(paid) },
      confirmed: false,
      note: "Legacy lifetime total. Date and allocation are unknown.",
    });
  model.migrationNotes = [
    "Review the proposed period and new policy. The legacy puberty date does not establish a Hawl start.",
    "Review imported ranges, gold fineness, and asset completeness. Legacy blank and zero fields cannot always be distinguished.",
    "Legacy interpolation and global manual prices provided no dated evidence and were omitted.",
  ];
  return model;
}

export function unknownRange(): Range {
  return { min: "0", max: null };
}

export function readSave(text: string): Save {
  if (new TextEncoder().encode(text).length > FILE_LIMIT)
    throw new Error(diagnostic("storage.save_file_exceeds_mb"));
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(diagnostic("storage.save_file_is_not_valid_json"));
  }
  if (
    parsed &&
    typeof parsed === "object" &&
    "version" in parsed &&
    parsed.version === "1.0"
  ) {
    return saveSchema.parse(migrate(parsed));
  }
  const saved = saveSchema.parse(parsed);
  if (
    saved.annual?.started &&
    saved.annual.yearOnly &&
    !saved.annual.start &&
    saved.annual.schedule === "estimate"
  ) {
    const scope = saved.annual.reviewPeriod ?? saved.period;
    saved.annual.start = parseDateWindow(scope.from.slice(0, 4), scope.from);
  }
  return saved;
}

export function validationMessage(error: unknown): string {
  if (error instanceof z.ZodError)
    return error.issues
      .slice(0, 5)
      .map((entry) =>
        language() === "en" && entry.path.length
          ? entry.path.join(".") + " — " + entry.message
          : entry.message,
      )
      .join(" ");
  return error instanceof Error
    ? error.message
    : diagnostic("storage.the_operation_could_not_be_completed");
}
