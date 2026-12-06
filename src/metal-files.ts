import { diagnostic } from "./i18n";
import { z } from "zod";
import { isCivil } from "./calendar";
import type { MetalDataset } from "./market";
import { OUNCE, SCALE, ticks } from "./quantity";
import { amount } from "./schema";

export const PINK_PAGE =
  "https://www.worldbank.org/en/research/commodity-markets";
export const PINK_FILE =
  "https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx";
export const CBAR_PAGE = "https://www.cbar.az/currency/rates?language=en";
const CBAR = "Central Bank of Azerbaijan";
const PINK = "World Bank Pink Sheet";
const LIMIT = 4_000_000;

const price = amount.refine(
  (value) => ticks(value) > 0n && ticks(value) < 1_000_000_000n * SCALE,
);
const record = z.tuple([
  z.string(),
  price.nullable(),
  price.nullable(),
  price.nullish(),
  price.nullish(),
]);
const metalFile = z.strictObject({
  source: z.string().trim().min(1).max(150),
  frequency: z.enum(["daily", "monthly"]),
  unit: z.enum(["eur-gram", "usd-ounce"]),
  observations: z.array(record).min(1).max(25_000),
});

export async function makeMetals(input: unknown): Promise<MetalDataset> {
  const parsed = metalFile.parse(input);
  const observations = [...parsed.observations].sort((a, b) =>
    a[0].localeCompare(b[0]),
  );
  let previous = "";
  for (const [day, gold, silver, goldHigh, silverHigh] of observations) {
    const dated = parsed.frequency === "daily" ? day : day + "-01";
    if (
      !isCivil(dated) ||
      previous === day ||
      (!gold && !silver) ||
      (goldHigh && (!gold || ticks(goldHigh) < ticks(gold))) ||
      (silverHigh && (!silver || ticks(silverHigh) < ticks(silver)))
    )
      throw new Error(
        diagnostic(
          "metal-files.invalid_or_conflicting_market_observation_for",
          day,
        ),
      );
    previous = day;
  }
  const normalized = { ...parsed, observations };
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(normalized)),
  );
  const version = Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return { ...normalized, version };
}

function xml(content: string): Document {
  if (/<!DOCTYPE|<!ENTITY/i.test(content))
    throw new Error(diagnostic("metal-files.unexpected_xml_declaration"));
  const doc = new DOMParser().parseFromString(content, "application/xml");
  if (doc.querySelector("parsererror"))
    throw new Error(diagnostic("metal-files.invalid_source_xml"));
  return doc;
}

function decimal(value: bigint) {
  return value / SCALE + "." + (value % SCALE).toString().padStart(8, "0");
}

export function readCbar(
  content: string,
): [string, string | null, string | null, string?, string?] {
  const root = xml(content).documentElement;
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(
    root.getAttribute("Date") ?? "",
  );
  if (root.tagName !== "ValCurs" || !match)
    throw new Error(
      diagnostic("metal-files.expected_an_official_cbar_daily_xml_file"),
    );
  const day = match[3] + "-" + match[2] + "-" + match[1];
  const rates = new Map<string, bigint>();
  for (const row of root.querySelectorAll("Valute")) {
    const code = row.getAttribute("Code") ?? "";
    if (!["EUR", "XAU", "XAG"].includes(code)) continue;
    const value = row.querySelector("Value")?.textContent?.trim();
    if (!value) continue;
    const nominal = row.querySelector("Nominal")?.textContent?.trim();
    if (rates.has(code) || nominal !== (code === "EUR" ? "1" : "1 t.u."))
      throw new Error(
        diagnostic(
          "metal-files.unexpected_cbar_quotation_unit_or_duplicate_currency",
        ),
      );
    rates.set(code, ticks(price.parse(value)));
  }
  const eur = rates.get("EUR");
  if (!eur || !(rates.has("XAU") || rates.has("XAG")))
    throw new Error(
      diagnostic("metal-files.no_usable_eur_and_metal_quotations_on", day),
    );
  const perGram = (code: string) => {
    const value = rates.get(code);
    if (!value) return [null, undefined] as const;
    const numerator = value * SCALE * SCALE;
    const divisor = eur * OUNCE;
    return [
      decimal(numerator / divisor),
      decimal((numerator + divisor - 1n) / divisor),
    ] as const;
  };
  const [gold, goldHigh] = perGram("XAU");
  const [silver, silverHigh] = perGram("XAG");
  return [day, gold, silver, goldHigh, silverHigh];
}

function workbook(bytes: ArrayBuffer) {
  const index = new DataView(bytes);
  const entries = new Map<
    string,
    { offset: number; size: number; expanded: number; method: number }
  >();
  let end = bytes.byteLength - 22;
  while (
    end >= Math.max(0, bytes.byteLength - 65_557) &&
    index.getUint32(end, true) !== 0x06054b50
  )
    end--;
  if (end < 0 || index.getUint32(end, true) !== 0x06054b50)
    throw new Error(
      diagnostic("metal-files.expected_world_bank_xlsx_workbook"),
    );
  const count = index.getUint16(end + 10, true);
  let cursor = index.getUint32(end + 16, true);
  if (count > 300)
    throw new Error(diagnostic("metal-files.unexpected_workbook_size"));
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || index.getUint32(cursor, true) !== 0x02014b50)
      throw new Error(diagnostic("metal-files.invalid_workbook_index"));
    const length = index.getUint16(cursor + 28, true);
    const name = decoder.decode(new Uint8Array(bytes, cursor + 46, length));
    if (entries.has(name))
      throw new Error(diagnostic("metal-files.duplicate_workbook_entry"));
    entries.set(name, {
      offset: index.getUint32(cursor + 42, true),
      size: index.getUint32(cursor + 20, true),
      expanded: index.getUint32(cursor + 24, true),
      method: index.getUint16(cursor + 10, true),
    });
    cursor +=
      46 +
      length +
      index.getUint16(cursor + 30, true) +
      index.getUint16(cursor + 32, true);
  }
  return async (name: string) => {
    const entry = entries.get(name);
    if (
      !entry ||
      entry.expanded > LIMIT ||
      entry.offset + 30 > bytes.byteLength ||
      index.getUint32(entry.offset, true) !== 0x04034b50 ||
      ![0, 8].includes(entry.method)
    )
      throw new Error(diagnostic("metal-files.unsupported_workbook_entry"));
    const start =
      entry.offset +
      30 +
      index.getUint16(entry.offset + 26, true) +
      index.getUint16(entry.offset + 28, true);
    const compressed = new Uint8Array(bytes, start, entry.size);
    if (entry.method === 0 && compressed.length === entry.expanded)
      return xml(decoder.decode(compressed));
    if (entry.method !== 8)
      throw new Error(diagnostic("metal-files.unexpected_workbook_entry_size"));
    const reader = new Blob([compressed])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"))
      .getReader();
    const output = new Uint8Array(entry.expanded);
    let used = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (used + value.length > output.length) {
        await reader.cancel();
        throw new Error(
          diagnostic("metal-files.unexpected_decompressed_workbook_size"),
        );
      }
      output.set(value, used);
      used += value.length;
    }
    if (used !== output.length)
      throw new Error(diagnostic("metal-files.incomplete_workbook_entry"));
    return xml(decoder.decode(output));
  };
}

export async function readPink(bytes: ArrayBuffer) {
  const read = workbook(bytes);
  const [book, refs, strings] = await Promise.all([
    read("xl/workbook.xml"),
    read("xl/_rels/workbook.xml.rels"),
    read("xl/sharedStrings.xml"),
  ]);
  const sheet = [...book.querySelectorAll("sheet")].find(
    (entry) => entry.getAttribute("name") === "Monthly Prices",
  );
  const id = sheet?.getAttributeNS(
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "id",
  );
  const target = [...refs.querySelectorAll("Relationship")]
    .find((entry) => id && entry.getAttribute("Id") === id)
    ?.getAttribute("Target");
  if (!target || !/^\/?(?:xl\/)?worksheets\/sheet\d+\.xml$/.test(target))
    throw new Error(
      diagnostic("metal-files.the_world_bank_monthly_prices_sheet_is"),
    );
  const doc = await read(
    target.startsWith("/")
      ? target.slice(1)
      : target.startsWith("xl/")
        ? target
        : "xl/" + target,
  );
  const shared = [...strings.querySelectorAll("si")].map(
    (item) => item.textContent ?? "",
  );
  const value = (cell?: Element | null) => {
    if (!cell) return "";
    const raw = cell.querySelector("v")?.textContent ?? "";
    return (
      cell.getAttribute("t") === "s"
        ? (shared[Number(raw)] ?? "")
        : cell.getAttribute("t") === "inlineStr"
          ? (cell.querySelector("is")?.textContent ?? "")
          : raw
    ).trim();
  };
  const cell = (row: Element, col: string) =>
    row.querySelector('c[r="' + col + row.getAttribute("r") + '"]');
  const rows = [...doc.querySelectorAll("sheetData > row")];
  if (
    !rows.length ||
    !value(cell(rows[0], "A")).includes("World Bank Commodity Price Data")
  )
    throw new Error(
      diagnostic("metal-files.this_workbook_is_missing_the_world_bank"),
    );
  const columns = [...doc.querySelectorAll('row[r="5"] > c')];
  const column = (metal: string) =>
    columns
      .find((c) => value(c) === metal)
      ?.getAttribute("r")
      ?.replace(/\d+$/, "");
  const gold = column("Gold"),
    silver = column("Silver");
  const units = doc.querySelector('row[r="6"]');
  if (
    !gold ||
    !silver ||
    !units ||
    [gold, silver].some((col) => value(cell(units, col)) !== "($/troy oz)")
  )
    throw new Error(
      diagnostic("metal-files.expected_world_bank_gold_and_silver_prices"),
    );
  const observations: unknown[] = [];
  const parsePrice = (raw: string) => {
    if (["", "…", "...", "�", "..", "—"].includes(raw)) return null;
    if (
      !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw) ||
      !Number.isFinite(Number(raw))
    )
      throw new Error(
        diagnostic("metal-files.invalid_price_in_the_world_bank_workbook"),
      );
    return Number(raw).toFixed(8);
  };
  for (const row of rows.slice(6)) {
    const match = /^(\d{4})M(\d{2})$/.exec(value(cell(row, "A")));
    if (!match) continue;
    const g = parsePrice(value(cell(row, gold)));
    const s = parsePrice(value(cell(row, silver)));
    if (g || s) observations.push([match[1] + "-" + match[2], g, s]);
  }
  return makeMetals({
    source: PINK,
    frequency: "monthly",
    unit: "usd-ounce",
    observations,
  });
}

export async function loadMetalFiles(files: File[]) {
  if (
    files.length > 2000 ||
    files.reduce((total, file) => total + file.size, 0) > LIMIT
  )
    throw new Error(
      diagnostic("metal-files.select_market_files_smaller_than_mb_in"),
    );
  if (files.length === 1 && /\.xlsx$/i.test(files[0].name))
    return readPink(await files[0].arrayBuffer());
  if (files.length === 1 && /\.json$/i.test(files[0].name)) {
    const raw: unknown = JSON.parse(await files[0].text());
    const data = metalFile
      .extend({
        version: z.string().optional(),
        metadata: z.unknown().optional(),
      })
      .parse(raw);
    const { source, frequency, unit, observations } = data;
    const snapshot = await makeMetals({
      source,
      frequency,
      unit,
      observations,
    });
    const version = data.version;
    if (version && version !== snapshot.version)
      throw new Error(
        diagnostic("metal-files.the_market_file_does_not_match_its"),
      );
    return snapshot;
  }
  const records = new Map<string, ReturnType<typeof readCbar>>();
  for (const file of files) {
    if (!/\.xml$/i.test(file.name))
      throw new Error(diagnostic("metal-files.use_one_xlsx_or_json_file_or"));
    const entry = readCbar(await file.text());
    const previous = records.get(entry[0]);
    if (previous && JSON.stringify(previous) !== JSON.stringify(entry))
      throw new Error(
        diagnostic(
          "metal-files.conflicting_cbar_reference_quotes_on",
          entry[0],
        ),
      );
    records.set(entry[0], entry);
  }
  return makeMetals({
    source: CBAR,
    frequency: "daily",
    unit: "eur-gram",
    observations: [...records.values()],
  });
}
