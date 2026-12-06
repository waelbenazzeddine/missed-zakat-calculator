import { button, el, field, select, toggle, valueInput } from "./dom";
import type { Asset, Range, RowKey, Save } from "./schema";
import { unknownRange, validationMessage } from "./storage";

export const names: Record<RowKey, [string, string]> = {
  pools: ["Wealth pools", "wealth pool"],
  observations: ["Wealth observations", "observation"],
  constraints: ["Period-wide limits", "period limit"],
  continuity: ["Confirmed continuous eligibility", "eligibility period"],
  events: ["Confirmed anniversaries", "confirmed anniversary"],
  flows: ["Complete daily movements", "daily movement"],
  prices: ["Historical price evidence", "price record"],
  payments: ["Payment ledger", "payment"],
};
const categories = [
  ["cash", "Cash and bank balances"],
  ["gold", "Physical gold"],
  ["silver", "Physical silver"],
  ["shares", "Stocks and investments"],
  ["trade", "Trade inventory"],
  ["receivables", "Receivables"],
  ["crypto", "Cryptoassets"],
  ["other", "Other assets"],
  ["personal", "Non-zakatable personal assets"],
  ["interest", "Interest and excluded income"],
] as const;
type AnyRow = Save[RowKey][number];
type Options = readonly (readonly [string, string])[];

function rangeInputs(prefix: string, title: string, amount: Range) {
  return el(
    "fieldset",
    { class: "range" },
    el("legend", {}, title),
    el(
      "div",
      { class: "fields two" },
      field("Lower amount", valueInput(prefix + "Min", amount.min)),
      field("Upper amount", valueInput(prefix + "Max", amount.max ?? "")),
    ),
    el(
      "small",
      {},
      "Enter the same amount twice for an exact value. Blank upper amount means unknown.",
    ),
  );
}
function assetInputs(item: Asset, index: number) {
  const key = "a" + index;
  const category = select(key + "Category", item.category, categories);
  const unit = select(key + "Unit", item.unit, [
    ["EUR", "EUR"],
    ["USD", "USD"],
    ["g", "Grams"],
    ["oz", "Troy ounces"],
  ]);
  category.addEventListener("change", () => {
    unit.value = ["gold", "silver"].includes(category.value) ? "g" : "EUR";
  });
  const box = el(
    "fieldset",
    { class: "asset", "data-index": String(index) },
    el("legend", {}, "Asset"),
    el(
      "div",
      { class: "fields four" },
      field("Asset category", category),
      field(
        "Treatment",
        select(key + "Treatment", item.treatment, [
          ["unresolved", "Needs classification"],
          ["include", "Include confirmed zakatable portion"],
          ["exclude", "Exclude"],
        ]),
      ),
      field("Unit", unit),
      field(
        "Metal fineness (parts per 10,000)",
        valueInput(key + "Fineness", String(item.fineness)),
      ),
    ),
    rangeInputs(key, "Amount or gross metal weight", item.value),
    field("Asset notes", valueInput(key + "Note", item.note)),
    button("Remove asset", () => box.remove(), "text-button"),
  );
  return box;
}

export function editor(
  key: RowKey,
  model: Save,
  id: string | null,
  onSave: (row: unknown) => void,
  onCancel: () => void,
) {
  const row: RowFields = model[key].find((item) => item.id === id) ?? {};
  const form = el("form", {
    class: "editor",
    "aria-label": "Edit " + names[key][1],
  });
  const title = el("h4", {}, (id ? "Edit " : "Add ") + names[key][1]);
  const message = el("p", { class: "error", role: "alert" });
  const recurring = el("div", { class: "fields two" });
  const body = el("div", { class: "editor-body" });
  const assets = el("div", { class: "asset-list" });
  let nextAsset = 0;
  const fieldInput = (
    label: string,
    name: string,
    value: string,
    type = "text",
    required = false,
  ) => recurring.append(field(label, valueInput(name, value, type, required)));
  const fieldSelect = (
    label: string,
    name: string,
    value: string,
    options: Options,
  ) => recurring.append(field(label, select(name, value, options)));
  const optionalDate = (key: string) =>
    String(row[key as keyof typeof row] ?? "");
  if (key !== "pools" && key !== "prices") {
    fieldSelect(
      "Wealth pool",
      "pool",
      String(row.poolId ?? model.pools[0].id),
      model.pools.map((entry) => [entry.id, entry.name]),
    );
  }
  switch (key) {
    case "pools":
      fieldInput("Pool name", "name", row.name ?? "", "text", true);
      fieldSelect("Assessment unit", "unit", row.unit ?? "EUR", [
        ["EUR", "EUR · Monetary wealth"],
        ["gold", "Pure gold grams"],
        ["silver", "Pure silver grams"],
      ]);
      fieldSelect(
        "Hawl at the start of the period",
        "opening",
        row.opening ?? "unknown",
        [
          ["unknown", "Unknown · may already be running"],
          ["fresh", "Confirmed no active Hawl before the start"],
        ],
      );
      break;
    case "observations":
      fieldInput(
        "Observation date",
        "date",
        optionalDate("date") || model.period.from,
        "date",
        true,
      );
      body.append(
        rangeInputs(
          "range",
          "Total zakatable wealth",
          row.total ?? unknownRange(),
        ),
      );
      for (const item of row.assets ?? [])
        assets.append(assetInputs(item, nextAsset++));
      body.append(
        assets,
        button("Add asset detail", () =>
          assets.append(
            assetInputs(
              {
                category: "cash",
                treatment: "include",
                unit: "EUR",
                value: unknownRange(),
                fineness: 10000,
                note: "",
              },
              nextAsset++,
            ),
          ),
        ),
      );
      body.append(
        toggle(
          "complete",
          "The asset list is a complete breakdown of this pool",
          row.complete ?? false,
        ),
      );
      body.append(
        el(
          "details",
          {},
          el("summary", {}, "Debt context"),
          field(
            "Unpaid principal (optional)",
            valueInput("principal", row.principalDebt ?? ""),
          ),
          toggle(
            "nettedDebt",
            "The entered balance already subtracts unpaid debt",
            row.nettedDebt ?? false,
          ),
        ),
      );
      break;
    case "constraints":
    case "continuity":
    case "prices":
      if (key === "prices") {
        fieldSelect("Benchmark", "kind", row.kind ?? "gold", [
          ["gold", "Gold · EUR per pure gram"],
          ["silver", "Silver · EUR per pure gram"],
          ["usd", "Currency · USD per EUR"],
        ]);
        fieldSelect("Evidence type", "basis", row.basis ?? "dated", [
          ["dated", "Quote for one date"],
          ["period", "Range verified throughout the period"],
          [
            "monthly-average",
            "Gold or silver monthly average · estimates only",
          ],
        ]);
        fieldInput("Price source", "source", row.source ?? "", "text", true);
        fieldInput(
          "Source retrieval date (optional)",
          "retrieved",
          optionalDate("retrieved"),
          "date",
        );
      }
      fieldInput(
        key === "prices" ? "Price date or period start" : "From (inclusive)",
        "from",
        optionalDate("from") || model.period.from,
        "date",
        true,
      );
      fieldInput(
        key === "prices"
          ? "Period end (leave blank for one date)"
          : "To (inclusive)",
        "to",
        optionalDate("to") || (key === "prices" ? "" : model.period.to),
        "date",
        key !== "prices",
      );
      if (key === "constraints")
        body.append(
          rangeInputs(
            "range",
            "Wealth throughout this period",
            row.total ?? unknownRange(),
          ),
        );
      if (key === "prices")
        body.append(
          rangeInputs(
            "range",
            "Historical price or conversion rate",
            row.value ?? unknownRange(),
          ),
        );
      if (key === "continuity")
        body.append(
          el(
            "p",
            { class: "muted" },
            "Use this when you can establish that the pool stayed at or above the applicable Nisab throughout the period.",
          ),
        );
      break;
    case "events":
      fieldInput(
        "Confirmed due date",
        "date",
        optionalDate("date") || model.period.to,
        "date",
        true,
      );
      fieldInput(
        "Tabular due date to correct (optional)",
        "nominal",
        optionalDate("nominal"),
        "date",
      );
      body.append(
        el(
          "p",
          { class: "muted" },
          "A confirmed anniversary is required in every admissible history. A nominal date can be shifted by up to three days.",
        ),
      );
      break;
    case "flows":
      fieldInput(
        "Closing date",
        "date",
        optionalDate("date") || model.period.to,
        "date",
        true,
      );
      fieldSelect("Movement category", "kind", row.kind ?? "net-change", [
        ["net-change", "Net increase"],
        ["net-decrease", "Net decrease"],
        ["income", "Income"],
        ["expense", "Expense"],
        ["transfer", "Internal transfer · net zero"],
        ["acquisition", "Decrease in eligible wealth on acquisition"],
        ["sale", "Increase in eligible wealth on sale"],
        ["debt-repayment", "Debt repayment"],
        ["zakat-paid", "Payment from this pool"],
      ]);
      body.append(
        rangeInputs("range", "Movement amount", row.value ?? unknownRange()),
      );
      body.append(
        el(
          "p",
          { class: "muted" },
          "All movements entered for this date must reconcile the full change from the previous day. An internal transfer must stay within the same pool.",
        ),
      );
      break;
    case "payments":
      fieldSelect("Payment type", "kind", row.kind ?? "unallocated", [
        ["unallocated", "Zakat · allocation unknown"],
        ["zakat", "Zakat · linked to a due date"],
        ["advance", "Advance Zakat · linked to a due date"],
        ["charity", "Voluntary charity"],
      ]);
      fieldSelect("Payment unit", "unit", row.unit ?? model.pools[0].unit, [
        ["EUR", "EUR"],
        ["USD", "USD"],
        ["gold", "Pure gold grams"],
        ["silver", "Pure silver grams"],
      ]);
      fieldInput(
        "Earliest payment date (optional)",
        "from",
        optionalDate("from"),
        "date",
      );
      fieldInput(
        "Latest payment date (optional)",
        "to",
        optionalDate("to"),
        "date",
      );
      fieldInput(
        "Associated due date (if linked)",
        "due",
        optionalDate("due"),
        "date",
      );
      body.append(
        rangeInputs("range", "Amount paid", row.value ?? unknownRange()),
        toggle(
          "confirmed",
          "Confirmed valid Zakat for this obligation, including advance-payment conditions if applicable",
          row.confirmed ?? false,
        ),
        toggle(
          "approximate",
          "The payment amount is approximate",
          row.approximate ?? false,
        ),
      );
      break;
  }
  const submit = el(
    "button",
    { type: "submit", class: "primary" },
    "Save " + names[key][1],
  );
  form.append(title, recurring, body);
  if (key !== "pools" && key !== "prices")
    form.append(field("Notes (optional)", valueInput("note", row.note ?? "")));
  form.append(
    message,
    el("div", { class: "actions" }, submit, button("Cancel", onCancel)),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const get = (name: string) => String(data.get(name) ?? "").trim();
    const range = (name: string): Range => ({
      min: get(name + "Min") || "0",
      max: get(name + "Max") || null,
    });
    const newId =
      id ??
      "r" +
        [...crypto.getRandomValues(new Uint32Array(2))]
          .map((number) => number.toString(36))
          .join("-");
    const core = { id: newId, poolId: get("pool"), note: get("note") };
    const selectedAssets = () =>
      [...assets.querySelectorAll<HTMLElement>("[data-index]")].map((asset) => {
        const prefix = "a" + asset.dataset.index;
        return {
          category: get(prefix + "Category"),
          treatment: get(prefix + "Treatment"),
          unit: get(prefix + "Unit"),
          value: range(prefix),
          fineness: Number(get(prefix + "Fineness")),
          note: get(prefix + "Note"),
        };
      });
    try {
      switch (key) {
        case "pools":
          onSave({
            id: newId,
            name: get("name"),
            unit: get("unit"),
            opening: get("opening"),
          });
          break;
        case "observations":
          onSave({
            ...core,
            date: get("date"),
            total: range("range"),
            assets: selectedAssets(),
            complete: data.has("complete"),
            nettedDebt: data.has("nettedDebt"),
            principalDebt: get("principal") || undefined,
          });
          break;
        case "constraints":
          onSave({
            ...core,
            from: get("from"),
            to: get("to"),
            total: range("range"),
          });
          break;
        case "continuity":
          onSave({ ...core, from: get("from"), to: get("to") });
          break;
        case "events":
          onSave({
            ...core,
            date: get("date"),
            nominal: get("nominal") || undefined,
          });
          break;
        case "flows":
          onSave({
            ...core,
            date: get("date"),
            kind: get("kind"),
            value: range("range"),
          });
          break;
        case "prices":
          if (
            get("basis") === "monthly-average" &&
            (get("kind") === "usd" ||
              get("from").slice(0, 7) !==
                (get("to") || get("from")).slice(0, 7))
          )
            throw new Error(
              "Enter a gold or silver average for dates within one calendar month.",
            );
          onSave({
            id: newId,
            from: get("from"),
            to: get("to") || get("from"),
            kind: get("kind"),
            source: get("source"),
            basis: get("basis"),
            value: range("range"),
            retrieved: get("retrieved") || undefined,
          });
          break;
        case "payments": {
          const from = get("from") || get("to") || undefined;
          const to = get("to") || get("from") || undefined;
          onSave({
            ...core,
            from,
            to,
            when:
              row.when?.from === from && row.when?.to === to
                ? row.when
                : undefined,
            due: get("due") || undefined,
            kind: get("kind"),
            unit: get("unit"),
            value: range("range"),
            confirmed: data.has("confirmed"),
            approximate: data.has("approximate") || undefined,
          });
          break;
        }
      }
    } catch (error) {
      message.textContent = validationMessage(error);
    }
  });
  return form;
}

type Keys<T> = T extends unknown ? keyof T : never;
type Value<T, K> = T extends unknown
  ? K extends keyof T
    ? T[K]
    : never
  : never;
type RowFields = { [K in Keys<AnyRow>]?: Value<AnyRow, K> };

export function rowSummary(
  key: RowKey,
  row: AnyRow,
  model: Save,
): [string, string] {
  if ("opening" in row)
    return [
      row.name,
      row.unit +
        " · " +
        (row.opening === "fresh"
          ? "Confirmed fresh start"
          : "Unknown opening Hawl"),
    ];
  const amount =
    "total" in row ? row.total : "value" in row ? row.value : undefined;
  const representation = !amount
    ? ""
    : amount.min === amount.max
      ? " · " + amount.min
      : amount.max === null
        ? amount.min === "0"
          ? " · Amount unknown"
          : " · At least " + amount.min
        : " · " + amount.min + " to " + amount.max;
  const pool =
    "poolId" in row
      ? model.pools.find((pool) => pool.id === row.poolId)
      : undefined;
  const date =
    "date" in row
      ? row.date
      : row.from
        ? row.from === row.to
          ? row.from
          : row.from + " to " + row.to
        : "Date unknown";
  if (key === "prices" && "source" in row)
    return [
      row.kind + " · " + date,
      row.source + representation + " · " + row.basis.replaceAll("-", " "),
    ];
  if (key === "payments" && "confirmed" in row)
    return [
      date + representation + " " + row.unit,
      (pool?.name ?? "") +
        " · " +
        row.kind +
        (row.due ? " · Due " + row.due : ""),
    ];
  return [
    date + representation,
    [
      pool?.name,
      "note" in row ? row.note : "",
      "assets" in row && row.assets.length ? row.assets.length + " assets" : "",
    ]
      .filter(Boolean)
      .join(" · "),
  ];
}
