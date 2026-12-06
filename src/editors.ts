import { localDateLabel, localDecimal, t, tr } from "./i18n";
import { button, el, field, formData, select, toggle, valueInput } from "./dom";
import {
  calculationCurrency,
  type Asset,
  type Range,
  type RowKey,
  type Save,
} from "./schema";
import { unknownRange, validationMessage } from "./storage";

export const names = (): Record<RowKey, [string, string]> => ({
  pools: [t("editors.wealth_pools"), t("editors.wealth_pool")],
  observations: [
    t("editors.wealth_observations"),
    tr("observation", "une observation", "سجل رصيد"),
  ],
  constraints: [t("editors.period_wide_limits"), t("editors.period_limit")],
  continuity: [
    t("editors.confirmed_continuous_eligibility"),
    t("editors.eligibility_period"),
  ],
  events: [
    t("editors.confirmed_anniversaries"),
    t("editors.confirmed_anniversary"),
  ],
  flows: [t("editors.complete_daily_movements"), t("editors.daily_movement")],
  prices: [t("editors.historical_price_evidence"), t("editors.price_record")],
  payments: [t("editors.payment_ledger"), tr("payment", "un paiement", "دفعة")],
});
const categories = () =>
  [
    ["cash", t("editors.cash_and_bank_balances")],
    ["gold", t("editors.physical_gold")],
    ["silver", t("editors.physical_silver")],
    ["shares", t("editors.stocks_and_investments")],
    ["trade", t("editors.trade_inventory")],
    ["receivables", t("editors.receivables")],
    ["crypto", t("editors.cryptoassets")],
    ["other", t("editors.other_assets")],
    ["personal", t("editors.non_zakatable_personal_assets")],
    ["interest", t("editors.interest_and_excluded_income")],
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
      field(t("editors.lower_amount"), valueInput(prefix + "Min", amount.min)),
      field(
        t("editors.upper_amount"),
        valueInput(prefix + "Max", amount.max ?? ""),
      ),
    ),
    el("small", {}, t("editors.enter_the_same_amount_twice_for_an")),
  );
}
function assetInputs(item: Asset, index: number) {
  const key = "a" + index;
  const category = select(key + "Category", item.category, categories());
  const unit = select(key + "Unit", item.unit, [
    ["EUR", "EUR"],
    ["USD", "USD"],
    ["g", t("editors.grams")],
    ["oz", t("editors.troy_ounces")],
  ]);
  category.addEventListener("change", () => {
    unit.value = ["gold", "silver"].includes(category.value) ? "g" : "EUR";
  });
  const box = el(
    "fieldset",
    { class: "asset", "data-index": String(index) },
    el("legend", {}, t("editors.asset")),
    el(
      "div",
      { class: "fields four" },
      field(t("editors.asset_category"), category),
      field(
        t("editors.treatment"),
        select(key + "Treatment", item.treatment, [
          ["unresolved", t("editors.needs_classification")],
          ["include", t("editors.include_confirmed_zakatable_portion")],
          ["exclude", t("editors.exclude")],
        ]),
      ),
      field(t("editors.unit"), unit),
      field(
        t("editors.metal_fineness_parts_per"),
        valueInput(key + "Fineness", String(item.fineness)),
      ),
    ),
    rangeInputs(key, t("editors.amount_or_gross_metal_weight"), item.value),
    field(t("editors.asset_notes"), valueInput(key + "Note", item.note)),
    button(t("editors.remove_asset"), () => box.remove(), "text-button"),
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
    "aria-label": t("editors.edit", names()[key][1]),
  });
  const title = el(
    "h4",
    {},
    (id ? t("editors.edit_2") : t("editors.add")) + names()[key][1],
  );
  const message = el("p", { class: "error", role: "alert" });
  const recurring = el("div", { class: "fields two" });
  const body = el("div", { class: "editor-body" });
  const assets = el("div", { class: "asset-list" });
  let nextAsset = 0;
  const defaultAsset = (): Asset => ({
    category: "cash",
    treatment: "include",
    unit: "EUR",
    value: unknownRange(),
    fineness: 10000,
    note: "",
  });
  assets.addEventListener("restore-assets", (event) => {
    const indexes = (event as CustomEvent<number[]>).detail;
    assets.replaceChildren(
      ...indexes.map((index) =>
        assetInputs(row.assets?.[index] ?? defaultAsset(), index),
      ),
    );
    nextAsset = Math.max(-1, ...indexes) + 1;
  });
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
      t("editors.wealth_pool_2"),
      "pool",
      String(row.poolId ?? model.pools[0].id),
      model.pools.map((entry) => [entry.id, entry.name]),
    );
  }
  switch (key) {
    case "pools":
      fieldInput(t("editors.pool_name"), "name", row.name ?? "", "text", true);
      fieldSelect(t("editors.assessment_unit"), "unit", row.unit ?? "EUR", [
        ["EUR", t("editors.eur_monetary_wealth")],
        ["gold", t("editors.pure_gold_grams")],
        ["silver", t("editors.pure_silver_grams")],
      ]);
      fieldSelect(
        t("editors.hawl_at_the_start_of_the_period"),
        "opening",
        row.opening ?? "unknown",
        [
          ["unknown", t("editors.unknown_may_already_be_running")],
          ["fresh", t("editors.confirmed_no_active_hawl_before_the_start")],
        ],
      );
      break;
    case "observations":
      fieldInput(
        t("editors.observation_date"),
        "date",
        optionalDate("date") || model.period.from,
        "date",
        true,
      );
      body.append(
        rangeInputs(
          "range",
          t("editors.total_zakatable_wealth"),
          row.total ?? unknownRange(),
        ),
      );
      for (const item of row.assets ?? [])
        assets.append(assetInputs(item, nextAsset++));
      body.append(
        assets,
        button(t("editors.add_asset_detail"), () =>
          assets.append(assetInputs(defaultAsset(), nextAsset++)),
        ),
      );
      body.append(
        toggle(
          "complete",
          t("editors.the_asset_list_is_complete_breakdown_of"),
          row.complete ?? false,
        ),
      );
      body.append(
        el(
          "details",
          {},
          el("summary", {}, t("editors.debt_context")),
          field(
            t("editors.unpaid_principal_optional"),
            valueInput("principal", row.principalDebt ?? ""),
          ),
          toggle(
            "nettedDebt",
            t("editors.the_entered_balance_already_subtracts_unpaid_debt"),
            row.nettedDebt ?? false,
          ),
        ),
      );
      break;
    case "constraints":
    case "continuity":
    case "prices":
      if (key === "prices") {
        fieldSelect(t("editors.benchmark"), "kind", row.kind ?? "gold", [
          ["gold", t("editors.gold_eur_per_pure_gram")],
          ["silver", t("editors.silver_eur_per_pure_gram")],
          ["usd", t("editors.currency_usd_per_eur")],
        ]);
        fieldSelect(t("editors.evidence_type"), "basis", row.basis ?? "dated", [
          ["dated", t("editors.quote_for_one_date")],
          ["period", t("editors.range_verified_throughout_the_period")],
          [
            "monthly-average",
            t("editors.gold_or_silver_monthly_average_estimates_only"),
          ],
        ]);
        fieldInput(
          t("editors.price_source"),
          "source",
          row.source ?? "",
          "text",
          true,
        );
        fieldInput(
          t("editors.source_retrieval_date_optional"),
          "retrieved",
          optionalDate("retrieved"),
          "date",
        );
      }
      fieldInput(
        key === "prices"
          ? t("editors.price_date_or_period_start")
          : t("editors.from_inclusive"),
        "from",
        optionalDate("from") || model.period.from,
        "date",
        true,
      );
      fieldInput(
        key === "prices"
          ? t("editors.period_end_leave_blank_for_one_date")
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
            t("editors.wealth_throughout_this_period"),
            row.total ?? unknownRange(),
          ),
        );
      if (key === "prices")
        body.append(
          rangeInputs(
            "range",
            t("editors.historical_price_or_conversion_rate"),
            row.value ?? unknownRange(),
          ),
        );
      if (key === "continuity")
        body.append(
          el(
            "p",
            { class: "muted" },
            t("editors.use_this_when_you_can_establish_that"),
          ),
        );
      break;
    case "events":
      fieldInput(
        t("editors.confirmed_due_date"),
        "date",
        optionalDate("date") || model.period.to,
        "date",
        true,
      );
      fieldInput(
        t("editors.tabular_due_date_to_correct_optional"),
        "nominal",
        optionalDate("nominal"),
        "date",
      );
      body.append(
        el(
          "p",
          { class: "muted" },
          t("editors.confirmed_anniversary_is_required_in_every_admissible"),
        ),
      );
      break;
    case "flows":
      fieldInput(
        t("editors.closing_date"),
        "date",
        optionalDate("date") || model.period.to,
        "date",
        true,
      );
      fieldSelect(
        t("editors.movement_category"),
        "kind",
        row.kind ?? "net-change",
        [
          ["net-change", t("editors.net_increase")],
          ["net-decrease", t("editors.net_decrease")],
          ["income", t("editors.income")],
          ["expense", t("editors.expense")],
          ["transfer", t("editors.internal_transfer_net_zero")],
          [
            "acquisition",
            t("editors.decrease_in_eligible_wealth_on_acquisition"),
          ],
          ["sale", t("editors.increase_in_eligible_wealth_on_sale")],
          ["debt-repayment", t("editors.debt_repayment")],
          ["zakat-paid", t("editors.payment_from_this_pool")],
        ],
      );
      body.append(
        rangeInputs(
          "range",
          t("editors.movement_amount"),
          row.value ?? unknownRange(),
        ),
      );
      body.append(
        el(
          "p",
          { class: "muted" },
          t("editors.all_movements_entered_for_this_date_must"),
        ),
      );
      break;
    case "payments":
      fieldSelect(
        t("editors.payment_type"),
        "kind",
        row.kind ?? "unallocated",
        [
          ["unallocated", t("editors.zakat_allocation_unknown")],
          ["zakat", t("editors.zakat_linked_to_due_date")],
          ["advance", t("editors.advance_zakat_linked_to_due_date")],
          ["charity", t("annual-ui.voluntary_charity")],
        ],
      );
      fieldSelect(
        t("editors.payment_unit"),
        "unit",
        row.unit ?? model.annual?.currency ?? model.pools[0].unit,
        [
          ...calculationCurrency.options.map((code) => [code, code] as const),
          ["gold", t("editors.pure_gold_grams")],
          ["silver", t("editors.pure_silver_grams")],
        ],
      );
      fieldInput(
        t("editors.earliest_payment_date_optional"),
        "from",
        optionalDate("from"),
        "date",
      );
      fieldInput(
        t("editors.latest_payment_date_optional"),
        "to",
        optionalDate("to"),
        "date",
      );
      fieldInput(
        t("editors.associated_due_date_if_linked"),
        "due",
        optionalDate("due"),
        "date",
      );
      body.append(
        rangeInputs(
          "range",
          t("editors.amount_paid"),
          row.value ?? unknownRange(),
        ),
        toggle(
          "confirmed",
          t("editors.confirmed_valid_zakat_for_this_obligation_including"),
          row.confirmed ?? false,
        ),
        toggle(
          "approximate",
          t("annual-ui.the_payment_amount_is_approximate"),
          row.approximate ?? false,
        ),
      );
      break;
  }
  const submit = el(
    "button",
    { type: "submit", class: "primary" },
    t("editors.save", names()[key][1]),
  );
  form.append(title, recurring, body);
  if (key !== "pools" && key !== "prices")
    form.append(
      field(t("editors.notes_optional"), valueInput("note", row.note ?? "")),
    );
  form.append(
    message,
    el(
      "div",
      { class: "actions" },
      submit,
      button(t("editors.cancel"), onCancel),
    ),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = formData(form);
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
              t("editors.enter_gold_or_silver_average_for_dates"),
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
          ? t("editors.confirmed_fresh_start")
          : t("editors.unknown_opening_hawl")),
    ];
  const amount =
    "total" in row ? row.total : "value" in row ? row.value : undefined;
  const representation = !amount
    ? ""
    : amount.min === amount.max
      ? " · " + localDecimal(amount.min, true)
      : amount.max === null
        ? amount.min === "0"
          ? t("editors.amount_unknown")
          : t("editors.at_least", localDecimal(amount.min, true))
        : " · " +
          localDecimal(amount.min, true) +
          tr(" to ", " à ", " إلى ") +
          localDecimal(amount.max, true);
  const pool =
    "poolId" in row
      ? model.pools.find((pool) => pool.id === row.poolId)
      : undefined;
  const date =
    "date" in row
      ? localDateLabel(row.date)
      : row.from
        ? row.from === row.to
          ? localDateLabel(row.from)
          : localDateLabel(row.from) +
            tr(" to ", " au ", " إلى ") +
            localDateLabel(row.to!)
        : t("editors.date_unknown");
  if (key === "prices" && "source" in row)
    return [
      (row.kind === "gold"
        ? t("app.gold")
        : row.kind === "silver"
          ? t("app.silver")
          : "USD/EUR") +
        " · " +
        date,
      row.source +
        representation +
        " · " +
        {
          dated: tr("dated", "daté", "مؤرّخ"),
          period: tr("period", "période", "فترة"),
          "monthly-average": tr(
            "monthly average",
            "moyenne mensuelle",
            "متوسط شهري",
          ),
        }[row.basis],
    ];
  if (key === "payments" && "confirmed" in row)
    return [
      date + representation + " " + row.unit,
      (pool?.name ?? "") +
        " · " +
        {
          charity: t("annual-ui.voluntary_charity"),
          advance: t("editors.advance_zakat_linked_to_due_date"),
          zakat: t("editors.zakat_linked_to_due_date"),
          unallocated: t("editors.zakat_allocation_unknown"),
        }[row.kind] +
        (row.due ? t("editors.due", row.due) : ""),
    ];
  return [
    date + representation,
    [
      pool?.name,
      "note" in row ? row.note : "",
      "assets" in row && row.assets.length
        ? localDecimal(String(row.assets.length)) +
          tr(" assets", " actifs", " من الأصول")
        : "",
    ]
      .filter(Boolean)
      .join(" · "),
  ];
}
