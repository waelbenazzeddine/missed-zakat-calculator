import { isolate, localDateLabel, money, pluralText, t, tr } from "./i18n";
import {
  dateHelp,
  dateText,
  annualForm,
  formValue as value,
} from "./annual-input";
import { dateWindowText, parseDateWindow } from "./approximate-date";
import { button, el, field, select, toggle, valueInput } from "./dom";
import {
  asDecimal,
  candidateBalances,
  centralChoices,
  defaultAssistance,
  methodNames,
} from "./reconstruction";
import { COST_SCALE, displayAmount } from "./quantity";
import { differences, type AnnualScenario, type Comparison } from "./scenarios";
import {
  flowKinds,
  methods,
  type Assistance,
  type Save,
  type ScenarioChoices,
} from "./schema";

type SaveAction = (model: Save, message: string, next?: number) => void;
const methodOptions = () =>
  methods.map((key) => [key, methodNames()[key]] as const);
const labels = (): Record<Assistance["events"][number]["kind"], string> => ({
  "monthly-savings": t("assistant-ui.typical_monthly_net_savings"),
  "monthly-income": t(
    "assistant-ui.monthly_income_or_allowance_with_percentage_saved",
  ),
  gift: t("assistant-ui.gift_received_eligible_amount_available_to_this"),
  inheritance: t(
    "assistant-ui.inheritance_independent_wealth_recorded_for_review",
  ),
  sale: t("assistant-ui.sale_or_proceeds_increasing_eligible_wealth"),
  expense: t("assistant-ui.major_expense_or_extra_living_cost"),
  "valuation-rise": t(
    "assistant-ui.increase_in_value_of_existing_eligible_investments",
  ),
  "valuation-fall": t(
    "assistant-ui.decrease_in_value_of_existing_eligible_investments",
  ),
  transfer: t("assistant-ui.internal_transfer_zero_net_change"),
  "eligible-purchase": t(
    "assistant-ui.purchase_with_existing_cash_inside_the_eligible",
  ),
  independent: t("assistant-ui.separate_acquisition_recorded_for_review"),
});
const why = (value: string) => el("p", { class: "muted" }, value);
const date = (key: string, initial = "") => valueInput(key, initial, "date");
function amounts(currency: string, low = "", upper = "") {
  return el(
    "div",
    { class: "fields two" },
    field(
      t("assistant-ui.amount_or_lower_amount_eur").replace(
        "EUR",
        isolate(currency),
      ),
      valueInput("low", low),
    ),
    field(t("assistant-ui.upper_amount_optional"), valueInput("high", upper)),
  );
}
function range(data: FormData, defaultLow = "") {
  const min = value(data, "low") || defaultLow;
  return { min, max: value(data, "high") || min };
}

export function reconstructionPanel(model: Save, save: SaveAction) {
  const plan = model.annual!;
  const currency = plan.currency ?? "EUR";
  const showRange = (min: string, max: string | null) =>
    money(min, currency) +
    (max === null || max === min
      ? ""
      : tr(
          " to " + max,
          " à " + money(max, currency),
          " إلى " + money(max, currency),
        ));
  const help = plan.assistance ?? defaultAssistance;
  const store = (patch: Partial<Assistance>, message: string) =>
    save(
      { ...model, annual: { ...plan, assistance: { ...help, ...patch } } },
      message,
    );
  const parse = (data: FormData) =>
    parseDateWindow(
      value(data, "when"),
      value(data, "preferred"),
      model.policy.offsets[0],
    );
  const policy = annualForm(
    t("assistant-ui.reconstruction_settings"),
    [
      field(
        t("assistant-ui.reconstruction_method"),
        select("method", help.method, methodOptions()),
      ),
      toggle(
        "use",
        t("assistant-ui.use_unreviewed_proposals_in_estimated_scenarios"),
        help.useProposals,
      ),
      why(t("assistant-ui.choose_method_to_see_proposed_balances_you")),
    ],
    t("assistant-ui.update_reconstruction"),
    (data) =>
      store(
        {
          method: value(data, "method") as Assistance["method"],
          useProposals: data.has("use"),
        },
        t("assistant-ui.reconstruction_updated"),
      ),
  );
  const memoryMode = select("certainty", "estimate", [
    ["estimate", t("assistant-ui.remembered_amount")],
    ["exact", t("assistant-ui.exact_amount")],
    ["range", t("annual-ui.range")],
  ]);
  const history = el(
    "details",
    { class: "record-section", ...(help.memories.length ? { open: "" } : {}) },
    el("summary", {}, t("assistant-ui.balances_you_remember")),
    why(t("assistant-ui.add_balance_even_when_you_only_remember")),
    ...help.memories.map((entry) =>
      el(
        "p",
        {},
        dateWindowText(entry.when) +
          " · EUR " +
          entry.value.min +
          (entry.value.min !== entry.value.max ? " to " + entry.value.max : ""),
        button(
          t("assistant-ui.remove_balance"),
          () =>
            store(
              { memories: help.memories.filter((row) => row.id !== entry.id) },
              t("assistant-ui.remembered_balance_removed"),
            ),
          "text-button",
        ),
      ),
    ),
    annualForm(
      t("assistant-ui.remembered_balance"),
      [
        el(
          "div",
          { class: "fields two" },
          field(
            t("assistant-ui.when_you_held_this_balance"),
            dateText("when", "", true),
          ),
          field(t("assistant-ui.preferred_date_optional"), date("preferred")),
          field(t("assistant-ui.balance_evidence"), memoryMode),
        ),
        amounts(currency),
        why(dateHelp()),
        field(t("assistant-ui.balance_note_optional"), valueInput("note", "")),
      ],
      t("assistant-ui.add_remembered_balance"),
      (data) => {
        const when = parse(data);
        const entry = {
          id: crypto.randomUUID(),
          when,
          kind: memoryMode.value as Assistance["memories"][number]["kind"],
          value: range(data),
          note: value(data, "note"),
        };
        store(
          { memories: [...help.memories, entry] },
          t("assistant-ui.remembered_balance_added"),
        );
      },
    ),
  );
  const kind = select(
    "kind",
    "monthly-savings",
    flowKinds.map((key) => [key, labels()[key]]),
  );
  const monthlyEnd = field(
    t("assistant-ui.last_date_of_the_monthly_period"),
    date("through"),
  );
  const rate = field(
    t("assistant-ui.percentage_of_gross_income_saved"),
    valueInput("rate", "", "number"),
  );
  function eventFields() {
    monthlyEnd.hidden = !kind.value.startsWith("monthly");
    rate.hidden = kind.value !== "monthly-income";
  }
  kind.addEventListener("change", eventFields);
  eventFields();
  const events = el(
    "details",
    { class: "record-section", ...(help.events.length ? { open: "" } : {}) },
    el("summary", {}, t("assistant-ui.income_savings_and_significant_events")),
    why(t("assistant-ui.add_one_monthly_savings_or_income_record")),
    ...help.events.map((entry) =>
      el(
        "p",
        {},
        labels()[entry.kind] +
          " · " +
          dateWindowText(entry.when) +
          (entry.through
            ? tr(" through ", " au ", " إلى ") + isolate(entry.through)
            : "") +
          " · " +
          showRange(entry.value.min, entry.value.max),
        button(
          t("assistant-ui.remove_event"),
          () =>
            store(
              { events: help.events.filter((row) => row.id !== entry.id) },
              t("assistant-ui.event_removed"),
            ),
          "text-button",
        ),
      ),
    ),
    annualForm(
      t("assistant-ui.financial_event"),
      [
        el(
          "div",
          { class: "fields two" },
          field(t("assistant-ui.event_type"), kind),
          field(
            t("assistant-ui.event_date_or_start"),
            dateText("when", "", true),
          ),
          field(
            t("assistant-ui.preferred_event_date_optional"),
            date("preferred"),
          ),
          monthlyEnd,
          rate,
        ),
        amounts(currency),
        why(dateHelp()),
        field(t("assistant-ui.event_note_optional"), valueInput("note", "")),
      ],
      t("assistant-ui.add_financial_event"),
      (data) => {
        const category = kind.value as Assistance["events"][number]["kind"];
        const neutral = [
          "transfer",
          "eligible-purchase",
          "independent",
          "inheritance",
        ].includes(category);
        if (category === "monthly-income" && !value(data, "rate"))
          throw new Error(
            t("assistant-ui.enter_the_percentage_you_typically_saved"),
          );
        store(
          {
            events: [
              ...help.events,
              {
                id: crypto.randomUUID(),
                when: parse(data),
                kind: category,
                through: category.startsWith("monthly")
                  ? value(data, "through") || undefined
                  : undefined,
                savingsRate:
                  category === "monthly-income"
                    ? Number(value(data, "rate"))
                    : undefined,
                value: range(data, neutral ? "0" : ""),
                note: value(data, "note"),
              },
            ],
          },
          t("assistant-ui.financial_event_added"),
        );
      },
    ),
  );
  const limits = el(
    "details",
    {
      class: "record-section",
      ...(help.limits.length || help.coverage ? { open: "" } : {}),
    },
    el("summary", {}, t("assistant-ui.period_ranges_and_cash_flow_coverage")),
    why(t("assistant-ui.use_range_only_if_it_applies_throughout")),
    ...help.limits.map((entry) =>
      el(
        "p",
        {},
        entry.from +
          " to " +
          entry.to +
          " · " +
          showRange(entry.value.min, entry.value.max),
        button(
          t("assistant-ui.remove_range"),
          () =>
            store(
              { limits: help.limits.filter((row) => row.id !== entry.id) },
              t("assistant-ui.period_range_removed"),
            ),
          "text-button",
        ),
      ),
    ),
    annualForm(
      t("assistant-ui.period_wealth_range"),
      [
        el(
          "div",
          { class: "fields two" },
          field(t("assistant-ui.range_starts"), date("from")),
          field(t("assistant-ui.range_ends"), date("through")),
        ),
        field(
          t("assistant-ui.lowest_wealth_throughout_eur").replace(
            "EUR",
            isolate(currency),
          ),
          valueInput("low", "", "text", true),
        ),
        field(
          t("assistant-ui.highest_wealth_throughout_eur").replace(
            "EUR",
            isolate(currency),
          ),
          valueInput("high", "", "text", true),
        ),
      ],
      t("assistant-ui.add_period_range"),
      (data) =>
        store(
          {
            limits: [
              ...help.limits,
              {
                id: crypto.randomUUID(),
                from: value(data, "from"),
                to: value(data, "through"),
                value: range(data),
                note: "",
              },
            ],
          },
          t("assistant-ui.period_range_added"),
        ),
    ),
    annualForm(
      t("assistant-ui.cash_flow_coverage"),
      [
        el(
          "div",
          { class: "fields two" },
          field(
            t("assistant-ui.coverage_starts"),
            date("from", help.coverage?.from),
          ),
          field(
            t("assistant-ui.coverage_ends"),
            date("through", help.coverage?.to),
          ),
        ),
        toggle(
          "attest",
          t("assistant-ui.these_records_account_for_all_net_changes"),
          !!help.coverage,
        ),
      ],
      t("assistant-ui.save_coverage"),
      (data) => {
        const from = value(data, "from");
        const to = value(data, "through");
        if ((from || to) && !data.has("attest"))
          throw new Error(
            t("assistant-ui.confirm_complete_flow_coverage_or_clear_both"),
          );
        store(
          { coverage: data.has("attest") ? { from, to } : undefined },
          t("assistant-ui.cash_flow_coverage_updated"),
        );
      },
    ),
  );
  const projection = candidateBalances(model);
  const proposals = el(
    "section",
    { class: "record-section" },
    el("h4", {}, t("assistant-ui.annual_reconstruction_proposals")),
  );
  const recorded = new Map(help.reviews.map((row) => [row.date, row]));
  const review = (
    day: string,
    decision?: Assistance["reviews"][number]["decision"],
    next?: Assistance["reviews"][number]["value"],
  ) =>
    store(
      {
        reviews: [
          ...help.reviews.filter((row) => row.date !== day),
          ...(decision ? [{ date: day, decision, value: next }] : []),
        ],
      },
      t("assistant-ui.proposal_review_saved"),
    );
  for (const issue of projection.issues)
    proposals.append(el("p", { class: "error" }, issue));
  const candidates = projection.rows.filter(
    (row) =>
      !row.observation && (row.amount || row.issue || recorded.has(row.date)),
  );
  if (!candidates.length)
    proposals.append(
      why(
        t("assistant-ui.add_surrounding_balances_period_range_or_documented"),
      ),
    );
  for (const row of candidates) {
    const saved = recorded.get(row.date);
    const estimated = row.amount;
    const low = estimated ? asDecimal(estimated.lo) : "";
    const high =
      estimated && estimated.hi !== null ? asDecimal(estimated.hi) : "";
    const line = el(
      "div",
      { class: "annual-row" },
      el(
        "h4",
        {},
        localDateLabel(row.date) +
          (estimated ? " · " + showRange(low, high) : ""),
      ),
      why(
        row.issue ??
          row.source +
            " · " +
            (saved
              ? {
                  accepted: tr("accepted", "retenu", "معتمد"),
                  edited: tr("edited", "modifié", "معدّل"),
                  rejected: tr("rejected", "écarté", "مستبعد"),
                }[saved.decision]
              : tr("proposed", "proposé", "مقترح")),
      ),
      el(
        "div",
        { class: "actions" },
        estimated && !row.issue
          ? button(t("assistant-ui.accept_estimate"), () =>
              review(row.date, "accepted"),
            )
          : null,
        saved?.decision !== "rejected"
          ? button(t("assistant-ui.leave_unknown"), () =>
              review(row.date, "rejected"),
            )
          : button(t("assistant-ui.review_proposal_again"), () =>
              review(row.date),
            ),
      ),
    );
    const change = el(
      "details",
      {},
      el("summary", {}, t("assistant-ui.edit_estimate_or_enter_range")),
      annualForm(
        t("assistant-ui.edit_proposal_for", row.date),
        [amounts(currency, low, high)],
        t("assistant-ui.save_proposal_amount"),
        (data) => review(row.date, "edited", range(data)),
      ),
    );
    line.append(change);
    proposals.append(line);
  }
  return el(
    "details",
    {
      class: "record-section reconstruction-panel",
      ...(plan.assistance ? { open: "" } : {}),
    },
    el("summary", {}, t("assistant-ui.reconstruct_missing_balances")),
    policy,
    history,
    events,
    limits,
    proposals,
  );
}

const formatAmount = (currency: string, amount: bigint) =>
  money(
    displayAmount(
      (amount < 0n ? -amount : amount) + COST_SCALE / 200n,
      COST_SCALE,
      2,
    ),
    currency,
  );
const status = (scenario: AnnualScenario, currency: string) =>
  scenario.report.total === undefined
    ? t("assistant-ui.unresolved")
    : formatAmount(currency, scenario.report.total) +
      (scenario.report.status === "partial"
        ? t("assistant-ui.partial_subtotal")
        : "");

export function comparisonPanel(
  model: Save,
  comparison: Comparison,
  save: SaveAction,
) {
  const currency = model.annual?.currency ?? "EUR";
  const eur = (amount: bigint) => formatAmount(currency, amount);
  const { central, confirmed, lower, higher, custom, impacts, schedules } =
    comparison;
  const section = el(
    "section",
    {
      class: "record-section annual-scenarios",
      "aria-label": t("assistant-ui.scenario_comparison"),
    },
    el("h3", {}, t("assistant-ui.compare_estimates")),
    why(t("assistant-ui.these_scenarios_use_the_same_calculation_policy")),
    schedules
      ? why(
          t(
            "assistant-ui.start_dates_evaluated_complete_estimates_to_scheduled",
            schedules.evaluated,
            schedules.complete,
            schedules.minCount,
            schedules.maxCount,
            schedules.exhaustive
              ? ""
              : tr(
                  " · sampled date range",
                  " · dates échantillonnées",
                  " · عيّنة من التواريخ",
                ),
          ),
        )
      : null,
    schedules?.needsReview
      ? why(
          pluralText(schedules.needsReview, {
            en: {
              one: "{0} schedule requires review because it omits recorded obligations or confirmed links.",
              other:
                "{0} schedules require review because they omit recorded obligations or confirmed links.",
            },
            fr: {
              one: "{0} calendrier doit être vérifié, car il omet des échéances saisies ou des affectations confirmées.",
              other:
                "{0} calendriers doivent être vérifiés, car ils omettent des échéances saisies ou des affectations confirmées.",
            },
            ar: {
              one: "جدول واحد يحتاج إلى مراجعة لأنه لا يشمل استحقاقات مسجّلة أو روابط مدفوعات مؤكّدة.",
              two: "جدولان يحتاجان إلى مراجعة لعدم شمولهما استحقاقات مسجّلة أو روابط مدفوعات مؤكّدة.",
              other:
                "{0} من الجداول تحتاج إلى مراجعة لعدم شمولها استحقاقات مسجّلة أو روابط مدفوعات مؤكّدة.",
            },
          }),
        )
      : null,
  );
  const groups = [
    [t("assistant-ui.confirmed_information"), confirmed],
    [t("assistant-ui.central_reconstruction"), central],
    [t("assistant-ui.lower_estimated_scenario"), lower],
    [t("assistant-ui.higher_estimated_scenario"), higher],
    [t("assistant-ui.custom_scenario"), custom],
  ] as const;
  const table = el(
    "table",
    { class: "scenario-table" },
    el(
      "thead",
      {},
      el(
        "tr",
        {},
        el("th", { scope: "col" }, t("assistant-ui.scenario")),
        el("th", { scope: "col" }, t("assistant-ui.outstanding")),
      ),
    ),
  );
  const body = el("tbody", {});
  for (const [label, scenario] of groups) {
    if (!scenario) continue;
    const detail = el(
      "details",
      {},
      el("summary", {}, label),
      el(
        "ul",
        {},
        ...[
          ...scenario.assumptions,
          ...scenario.possibleCredits.map((entry) =>
            t(
              "assistant-ui.possible_credit_for_assumes_payment_on_and",
              eur(entry.amount),
              entry.date,
              entry.paidOn,
            ),
          ),
          ...(scenario.report === central.report ? [] : scenario.report.issues),
        ].map((text) => el("li", {}, text)),
      ),
    );
    if (scenario !== central && scenario !== confirmed) {
      detail.append(
        why(
          t(
            "assistant-ui.scheduled_dates",
            scenario.label,
            scenario.report.rows.length,
          ),
        ),
      );
      const changes = differences(central, scenario);
      if (changes.length)
        detail.append(
          el(
            "ul",
            {},
            ...changes.map((change) =>
              el(
                "li",
                {},
                change.date +
                  " · " +
                  change.reason +
                  (change.change === undefined
                    ? ""
                    : " · " +
                      (change.change < 0n ? "−" : "+") +
                      eur(change.change)),
              ),
            ),
          ),
        );
    }
    body.append(
      el(
        "tr",
        {},
        el("th", { scope: "row" }, detail),
        el("td", {}, status(scenario, currency)),
      ),
    );
  }
  table.append(body);
  section.append(table);
  if (higher && lower?.report.total !== higher.report.total)
    section.append(
      why(t("assistant-ui.optional_precaution_the_higher_scenario_is_one")),
    );
  if (impacts.length) {
    const ranking = el(
      "section",
      {
        class: "record-section",
        "aria-label": t("assistant-ui.sensitivity_analysis"),
      },
      el("h3", {}, t("assistant-ui.which_details_are_worth_checking")),
      why(t("assistant-ui.each_row_compares_evaluated_changes_from_the")),
    );
    ranking.append(
      el(
        "ol",
        { class: "sensitivity-list" },
        ...impacts.map((entry) =>
          el(
            "li",
            {},
            el(
              "strong",
              {},
              entry.label +
                " · " +
                (entry.impact === undefined
                  ? t("assistant-ui.impact_unresolved")
                  : tr(
                      eur(entry.impact) + " difference",
                      "écart de " + eur(entry.impact),
                      "فرق " + eur(entry.impact),
                    )),
            ),
            el("span", {}, entry.question),
            entry.evaluated
              ? el(
                  "small",
                  {},
                  t(
                    "assistant-ui.alternatives_evaluated",
                    entry.evaluated,
                    entry.exhaustive
                      ? tr(
                          " across all dates",
                          " sur toutes les dates",
                          " على جميع التواريخ",
                        )
                      : "",
                  ),
                )
              : null,
          ),
        ),
      ),
    );
    section.append(ranking);
  }
  const help = model.annual!.assistance ?? defaultAssistance;
  const choices = help.custom ?? centralChoices;
  const dates = [
    ["early", t("assistant-ui.earlier")],
    ["central", t("assistant-ui.working_date")],
    ["late", t("assistant-ui.later")],
  ] as const;
  const amounts = [
    ["low", t("assistant-ui.lower")],
    ["central", t("assistant-ui.working_value")],
    ["high", t("assistant-ui.higher")],
  ] as const;
  section.append(
    el(
      "details",
      { class: "record-section", ...(custom ? { open: "" } : {}) },
      el("summary", {}, t("assistant-ui.choose_custom_assumptions")),
      annualForm(
        t("assistant-ui.custom_scenario_assumptions"),
        [
          el(
            "div",
            { class: "fields two" },
            field(
              t("assistant-ui.first_qualifying_date"),
              select("start", choices.start, dates),
            ),
            field(
              t("assistant-ui.dates_of_events_and_remembered_balances"),
              select("events", choices.events, dates),
            ),
            field(
              t("assistant-ui.drop_and_recovery_dates"),
              select("interruptions", choices.interruptions, dates),
            ),
            field(
              t("assistant-ui.wealth_and_event_amounts"),
              select("wealth", choices.wealth, amounts),
            ),
            field(
              t("assistant-ui.historical_nisab_range"),
              select("prices", choices.prices, amounts),
            ),
            field(
              t("assistant-ui.historical_valuation_basis"),
              select("valuation", choices.valuation ?? "regular", [
                ["regular", t("assistant-ui.prefer_dated_references")],
                ["monthly", t("assistant-ui.prefer_supplied_monthly_averages")],
              ]),
            ),
            field(
              t("assistant-ui.possible_payment_allocation"),
              select("payments", choices.payments, [
                ["recorded", t("assistant-ui.confirmed_links_only")],
                ["earliest", t("assistant-ui.earliest_compatible_assessment")],
                ["latest", t("assistant-ui.latest_compatible_assessment")],
              ]),
            ),
            field(
              t("assistant-ui.payment_amounts"),
              select("paymentAmount", choices.paymentAmount, amounts),
            ),
            field(
              t("assistant-ui.reconstruction_method"),
              select("method", choices.method ?? "", [
                ["", t("assistant-ui.use_selected_reconstruction_method")],
                ...methodOptions(),
              ]),
            ),
          ),
        ],
        t("assistant-ui.compare_custom_scenario"),
        (data) => {
          const custom = Object.fromEntries(
            [...data.entries()].filter(([, value]) => value !== ""),
          ) as ScenarioChoices;
          save(
            {
              ...model,
              annual: { ...model.annual!, assistance: { ...help, custom } },
            },
            t("assistant-ui.custom_assumptions_saved"),
          );
        },
      ),
    ),
  );
  return section;
}
