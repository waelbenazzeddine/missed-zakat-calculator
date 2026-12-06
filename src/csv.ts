import { diagnostic } from "./i18n";
import { civil, isCivil, ordinal } from "./calendar";
import { SCALE, ticks } from "./quantity";
import { amount, saveSchema, type Save } from "./schema";
import { FILE_LIMIT } from "./storage";

export function parseCsv(text: string): string[][] {
  if (new TextEncoder().encode(text).length > FILE_LIMIT)
    throw new Error(diagnostic("csv.csv_exceeds_mb"));
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let state: "plain" | "quoted" | "closed" = "plain";
  const input = text.replace(/^\uFEFF/, "");
  function endField() {
    row.push(field.trim());
    field = "";
    state = "plain";
  }
  function endRow() {
    endField();
    if (row.some(Boolean)) rows.push(row);
    row = [];
  }
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (state === "quoted") {
      if (char !== '"') field += char;
      else if (input[index + 1] === '"') {
        field += '"';
        index++;
      } else state = "closed";
      continue;
    }
    if (char === "," || char === "\n" || char === "\r") {
      if (char === ",") endField();
      else {
        endRow();
        if (char === "\r" && input[index + 1] === "\n") index++;
      }
    } else if (char === '"' && state === "plain" && !field.length)
      state = "quoted";
    else if (state === "closed" || char === '"')
      throw new Error(diagnostic("csv.malformed_quoted_csv_field"));
    else field += char;
  }
  if (state === "quoted")
    throw new Error(diagnostic("csv.unclosed_quoted_csv_field"));
  if (row.length || field || state === "closed") endRow();
  if (
    rows.length < 2 ||
    new Set(rows[0]).size !== rows[0].length ||
    rows.some((entry) => entry.length !== rows[0].length)
  ) {
    throw new Error(
      diagnostic("csv.use_one_header_and_consistent_comma_separated"),
    );
  }
  return rows;
}

export function importPrices(
  model: Save,
  csv: string[][],
  source: string,
  retrieved?: string,
): Save {
  const [header, ...records] = csv;
  const normalized = header.map((name) => name.toLowerCase());
  if (
    !["date", "benchmark", "value"].every((key) => normalized.includes(key)) ||
    normalized.some(
      (key) => !["date", "benchmark", "value", "upper"].includes(key),
    )
  ) {
    throw new Error(diagnostic("csv.price_csv_headers_must_be_date_benchmark"));
  }
  const [dateIndex, kindIndex, valueIndex, upperIndex] = [
    "date",
    "benchmark",
    "value",
    "upper",
  ].map((key) => normalized.indexOf(key));
  const prices = records.map((fields, index) => {
    const date = fields[dateIndex];
    const kind = fields[kindIndex].toLowerCase();
    const value = fields[valueIndex];
    if (
      !isCivil(date) ||
      !["gold", "silver", "usd"].includes(kind) ||
      !amount.safeParse(value).success
    ) {
      throw new Error(
        diagnostic("csv.invalid_date_benchmark_or_decimal_on_price", index + 2),
      );
    }
    return {
      id: "price-csv-" + kind + "-" + date,
      kind,
      from: date,
      to: date,
      source,
      retrieved,
      basis: "dated",
      value: { min: value, max: fields[upperIndex] || value },
    };
  });
  return saveSchema.parse({ ...model, prices: [...model.prices, ...prices] });
}

type Settings = {
  poolId: string;
  date: string;
  amount: string;
  category: string;
  from: string;
  to: string;
  opening: string;
};
export function importTransactions(
  model: Save,
  csv: string[][],
  config: Settings,
): Save {
  const [header, ...records] = csv;
  const [dateIndex, amountIndex, kindIndex] = [
    config.date,
    config.amount,
    config.category,
  ].map((heading) => header.indexOf(heading));
  const trace = new Map<string, { net: bigint; transfers: bigint }>();
  if (
    new Set([dateIndex, amountIndex, kindIndex]).size !== 3 ||
    Math.min(dateIndex, amountIndex, kindIndex) < 0
  )
    throw new Error(diagnostic("csv.select_three_distinct_csv_columns"));
  const pool = model.pools.find((entry) => entry.id === config.poolId);
  if (!pool || pool.unit !== "EUR")
    throw new Error(diagnostic("csv.import_eur_transactions_into_an_eur_pool"));
  if (
    !isCivil(config.from) ||
    !isCivil(config.to) ||
    config.from > config.to ||
    config.from <= model.period.from ||
    config.to > model.period.to
  )
    throw new Error(
      diagnostic("csv.the_transaction_period_and_its_previous_day"),
    );
  amount.parse(config.opening);
  const next = structuredClone(model);
  const openingDate = civil(ordinal(config.from) - 1);
  if (
    next.flows.some(
      (row) =>
        row.poolId === pool.id &&
        config.from <= row.date &&
        row.date <= config.to,
    )
  )
    throw new Error(
      diagnostic("csv.the_transaction_period_overlaps_existing_flow_records"),
    );
  if (
    next.observations.some(
      (row) => row.poolId === pool.id && row.date === openingDate,
    )
  )
    throw new Error(
      diagnostic("csv.an_opening_observation_already_exists_review_it"),
    );
  for (const [index, fields] of records.entries()) {
    const date = fields[dateIndex];
    if (!isCivil(date) || date < config.from || date > config.to)
      throw new Error(
        diagnostic("csv.csv_row_is_outside_the_stated_period", index + 2),
      );
    const raw = fields[amountIndex];
    const negative = raw.startsWith("-");
    const magnitude = ticks(amount.parse(negative ? raw.slice(1) : raw));
    const value = negative ? -magnitude : magnitude;
    const category = fields[kindIndex].toLowerCase();
    const row = trace.get(date) ?? { net: 0n, transfers: 0n };
    if (category === "transfer") row.transfers += value;
    else if (
      [
        "income",
        "expense",
        "acquisition",
        "sale",
        "debt-repayment",
        "zakat-paid",
        "net",
      ].includes(category)
    ) {
      if ((category === "income" || category === "sale") && negative)
        throw new Error(diagnostic("csv.csv_inflows_must_be_positive"));
      if (
        ["expense", "acquisition", "debt-repayment", "zakat-paid"].includes(
          category,
        ) &&
        !negative &&
        magnitude !== 0n
      )
        throw new Error(diagnostic("csv.csv_outflows_must_be_negative"));
      row.net += value;
    } else
      throw new Error(
        diagnostic("csv.unclassified_transaction_at_csv_row", index + 2),
      );
    trace.set(date, row);
  }
  next.observations.push({
    id: "csv-open-" + openingDate + "-" + next.observations.length,
    poolId: pool.id,
    date: openingDate,
    total: { min: config.opening, max: config.opening },
    assets: [],
    complete: false,
    nettedDebt: false,
    note: "CSV opening balance",
  });
  for (let day = ordinal(config.from); day <= ordinal(config.to); day++) {
    const date = civil(day);
    const row = trace.get(date) ?? { net: 0n, transfers: 0n };
    if (row.transfers !== 0n)
      throw new Error("The internal transfers on " + date + " do not balance.");
    const abs = row.net < 0n ? -row.net : row.net;
    const value =
      (abs / SCALE).toString() +
      "." +
      (abs % SCALE).toString().padStart(8, "0");
    next.flows.push({
      id: "csv-" + date + "-" + next.flows.length,
      poolId: pool.id,
      date,
      kind: row.net < 0n ? "net-decrease" : "net-change",
      value: { min: value, max: value },
      note: "Complete CSV net change",
    });
  }
  return saveSchema.parse(next);
}
