import { isolate, localDateLabel, money, t, tr } from "./i18n";
import {
  annualDates,
  currencyLocked,
  estimateAnnual,
  newAnnualRow,
  prepareAnnual,
} from "./annual";
import {
  annualForm as form,
  dateHelp,
  dateText,
  formValue as value,
} from "./annual-input";
import {
  dateWindowText,
  parseDateWindow,
  reviewStart,
  workingDate,
} from "./approximate-date";
import { comparisonPanel, reconstructionPanel } from "./assistant-ui";
import { displayHijri, ordinal } from "./calendar";
import { button, el, field, link, select, toggle, valueInput } from "./dom";
import type { FxDataset, MetalDataset } from "./market";
import { COST_SCALE, displayAmount, exactPlaces, SCALE } from "./quantity";
import {
  calculationCurrency,
  type AnnualRow,
  type CalculationCurrency,
  type Payment,
  type Save,
} from "./schema";
import { localDate } from "./storage";
import type { Comparison } from "./scenarios";

type View = {
  model: Save;
  step: number;
  save: (model: Save, message: string, next?: number) => void;
  go: (step: number) => void;
  editDate?: string;
  edit: (date?: string) => void;
  prices: HTMLElement;
  detailedPayments: HTMLElement;
  metals?: MetalDataset;
  fx: FxDataset;
  exchange?: FxDataset;
  currencyVersions: Readonly<Partial<Record<CalculationCurrency, string>>>;
  currencyControl: HTMLElement | null;
  comparison?: Comparison;
  comparing?: boolean;
  comparisonFailed?: boolean;
  retryComparison: () => void;
};

const MISSED_YEARS =
  "https://binbaz.org.sa/fatwas/11692/كيفية-التوبة-لمن-امتنع-عن-إخراج-الزكاة-لعدة-سنوات";
const MISSED_AMOUNTS = "https://old.binothaimeen.net/content/7920";
const headings = () => [
  t("annual-ui.choose_the_period"),
  t("annual-ui.enter_your_past_savings"),
  t("annual-ui.review_previous_payments"),
  t("annual-ui.your_missed_zakat"),
];

function dateInput(name: string, initial = "", required = false) {
  const input = valueInput(name, initial, "date", required);
  input.max = localDate();
  return input;
}

function period(view: View) {
  const { model, save } = view;
  const plan = model.annual!;
  const start = dateText(
    "from",
    plan.start
      ? dateWindowText(plan.start)
      : plan.started
        ? plan.yearOnly
          ? model.period.from.slice(0, 4)
          : model.period.from
        : "",
    true,
  );
  const editor = form(
    t("annual-ui.historical_period"),
    [
      el(
        "div",
        { class: "fields two" },
        field(t("annual-ui.first_date_or_year"), start),
        field(t("app.review_through"), dateInput("to", model.period.to, true)),
        field(
          t("annual-ui.preferred_first_date_optional"),
          dateInput("preferred", plan.start?.preferred ?? ""),
        ),
        view.currencyControl ?? el("span", { hidden: "" }),
      ),
      field(
        t("annual-ui.assessment_dates"),
        select("schedule", plan.schedule, [
          ["estimate", t("annual-ui.estimate_lunar_anniversaries")],
          ["known", t("annual-ui.know_all_my_actual_due_dates")],
        ]),
      ),
      el(
        "p",
        { class: "muted period-hint" },
        tr(
          "Start when savings likely reached Nisab. For known due dates, enter the start of the period you want to review.",
          "Commencez au moment où l’épargne a probablement atteint le nisab. Si vous connaissez les échéances, indiquez le début de la période à examiner.",
          "ابدأ من التاريخ الذي يُرجّح أن مدخراتك بلغت فيه النصاب. إن كنت تعرف مواعيد الاستحقاق، فأدخل بداية الفترة التي تريد مراجعتها.",
        ),
      ),
      el(
        "details",
        { class: "inline-help" },
        el(
          "summary",
          {},
          tr("Date formats", "Formats de date", "صيغ التواريخ"),
        ),
        el("p", {}, dateHelp()),
        el(
          "p",
          {},
          tr(
            "When a date is approximate, the calculator uses the midpoint unless you enter a preferred date.",
            "Pour une date approximative, le calcul retient le milieu de la période sauf si vous indiquez une date préférée.",
            "إذا كان التاريخ تقريبيًا، يُعتمد منتصف الفترة ما لم تدخل تاريخًا مفضّلًا.",
          ),
        ),
      ),
    ],
    t("annual-ui.continue_to_savings"),
    (data) => {
      const first = value(data, "from");
      const to = value(data, "to");
      const current = plan.currency ?? "EUR";
      const currency = calculationCurrency.parse(
        value(data, "currency") || current,
      );
      if (currency !== current && currencyLocked(model))
        throw new Error(
          tr(
            "Start a new calculation to change currency.",
            "Lancez un nouveau calcul pour changer de devise.",
            "ابدأ حسابًا جديدًا لتغيير العملة.",
          ),
        );
      const schedule =
        value(data, "schedule") === "known" ? "known" : "estimate";
      const start = parseDateWindow(
        first,
        value(data, "preferred"),
        model.policy.offsets[0],
      );
      if (start.from > to || (start.preferred && start.preferred > to))
        throw new Error(t("annual-ui.the_first_date_or_preferred_date_must"));
      const from = schedule === "known" ? start.from : reviewStart(start, to);
      const periodChanged =
        from !== model.period.from || to !== model.period.to;
      const paymentsThrough =
        plan.paymentsThrough && plan.paymentsThrough >= to
          ? plan.paymentsThrough
          : undefined;
      save(
        {
          ...model,
          period: { from, to },
          policy: {
            ...model.policy,
            paymentsComplete: model.policy.paymentsComplete && !periodChanged,
          },
          annual: {
            ...plan,
            started: true,
            schedule,
            yearOnly: undefined,
            start,
            paymentsThrough,
            ...(currency === current
              ? {}
              : {
                  currency: currency === "EUR" ? undefined : currency,
                  currencyDataset: view.currencyVersions[currency],
                }),
          },
        },
        "",
        1,
      );
    },
  );
  editor.classList.add("period-form");
  return editor;
}

function balances(view: View, section: HTMLElement) {
  const { model, edit, save } = view;
  const plan = model.annual!;
  const denomination = plan.currency ?? "EUR";
  const known = plan.schedule === "known";
  const dates = annualDates(model);
  const entries = new Map(plan.rows.map((row) => [row.date, row]));
  const forgotten = plan.rows.filter((row) => !dates.includes(row.date));
  if (!plan.started) {
    section.append(
      el("p", {}, t("annual-ui.choose_the_historical_period_to_see_the")),
      button(t("annual-ui.choose_the_period"), () => view.go(0)),
    );
    return;
  }
  section.append(
    el(
      "p",
      { class: "intro" },
      known
        ? t("annual-ui.enter_the_eligible_savings_you_had_at")
        : t("annual-ui.enter_the_eligible_savings_you_had_near"),
    ),
  );
  if (known)
    section.append(
      form(
        t("annual-ui.add_an_actual_due_date"),
        [field(t("annual-ui.actual_due_date"), dateInput("date", "", true))],
        t("annual-ui.add_due_date"),
        (data) => {
          const date = value(data, "date");
          if (date < model.period.from || date > model.period.to)
            throw new Error(t("annual-ui.choose_date_in_the_review_period"));
          if (!entries.has(date))
            save(
              {
                ...model,
                annual: {
                  ...plan,
                  rows: [...plan.rows, newAnnualRow(date, true)],
                },
              },
              "",
            );
          edit(date);
        },
      ),
    );
  if (!dates.length && !known)
    section.append(
      el(
        "p",
        { class: "callout" },
        t("annual-ui.there_are_no_assessment_dates_on_the"),
      ),
    );
  if (!known && plan.start && plan.start.from !== plan.start.to)
    section.append(
      el(
        "p",
        { class: "callout" },
        t(
          "annual-ui.working_first_date_other_dates_in_through",
          model.period.from,
          plan.start.from,
          plan.start.to,
        ),
      ),
    );
  for (const date of dates) {
    const row = entries.get(date);
    const wealth = row?.wealth;
    const summary = wealth
      ? (wealth.kind === "estimate" ? t("annual-ui.about") : "") +
        amountRange(
          wealth.value.min,
          wealth.kind === "range" ? wealth.value.max : null,
          denomination,
        )
      : row?.eligibility === "none"
        ? t("annual-ui.no_zakat_due")
        : t("annual-ui.savings_unknown");
    const action = button(
      t("annual-ui.edit_savings"),
      () => edit(date),
      "text-button",
    );
    action.setAttribute("aria-label", t("annual-ui.edit_savings_for", date));
    const remove = button(
      t("annual-ui.remove_date"),
      () =>
        save(
          {
            ...model,
            annual: {
              ...plan,
              rows: plan.rows.filter((entry) => entry.date !== date),
            },
          },
          t("annual-ui.date_removed"),
        ),
      "text-button",
    );
    remove.setAttribute("aria-label", t("annual-ui.remove_date_2", date));
    section.append(
      el(
        "div",
        { class: "annual-row" },
        el(
          "div",
          { class: "annual-line" },
          el(
            "div",
            {},
            el("strong", {}, el("bdi", {}, localDateLabel(date))),
            known
              ? null
              : el(
                  "small",
                  {},
                  displayHijri(ordinal(date), model.policy.offsets[0]),
                ),
          ),
          el("span", {}, summary),
          el("div", { class: "actions" }, action, known ? remove : null),
        ),
        view.editDate === date
          ? balanceForm(view, row ?? newAnnualRow(date, known))
          : null,
      ),
    );
  }
  if (forgotten.length)
    section.append(
      el(
        "div",
        { class: "callout" },
        el("h3", {}, t("annual-ui.balances_outside_this_schedule")),
        el("p", {}, t("annual-ui.use_these_records_to_update_the_new")),
        ...forgotten.map((row) =>
          el(
            "p",
            {},
            row.date +
              (row.wealth
                ? " · EUR " +
                  row.wealth.value.min +
                  (row.wealth.kind === "range"
                    ? " to " + row.wealth.value.max
                    : "")
                : ""),
            button(
              t("annual-ui.remove_saved_balance"),
              () =>
                save(
                  {
                    ...model,
                    annual: {
                      ...plan,
                      rows: plan.rows.filter(
                        (entry) => entry.date !== row.date,
                      ),
                    },
                  },
                  t("annual-ui.saved_balance_removed"),
                ),
              "text-button",
            ),
          ),
        ),
      ),
    );
  section.append(reconstructionPanel(model, save));
  if (!known) section.append(interruptions(view));
}

function balanceForm(view: View, row: AnnualRow) {
  const { model, save } = view;
  const plan = model.annual!;
  const kind = select("kind", row.wealth?.kind ?? "unknown", [
    ["unknown", t("annual-ui.unknown")],
    ["estimate", t("annual-ui.approximate")],
    ["exact", t("annual-ui.exact")],
    ["range", t("annual-ui.range")],
  ]);
  const lower = valueInput("wealthMin", row.wealth?.value.min ?? "");
  const upper = field(
    t("annual-ui.highest_amount_eur").replace(
      "EUR",
      isolate(view.model.annual?.currency ?? "EUR"),
    ),
    valueInput(
      "wealthMax",
      row.wealth?.kind === "range" ? row.wealth.value.max! : "",
    ),
  );
  const recent = field(
    t("annual-ui.recent_savings_included_above_eur").replace(
      "EUR",
      isolate(view.model.annual?.currency ?? "EUR"),
    ),
    valueInput("recentMin", row.recent ?? ""),
  );
  const eligibility = select("eligibility", row.eligibility, [
    ["estimate", t("annual-ui.estimate_from_the_balance_and_historical_nisab")],
    ["established", t("annual-ui.know_hawl_completed_while_held_nisab")],
    ["none", t("annual-ui.know_there_was_no_obligation_for_this")],
    ["review", t("annual-ui.unsure_after_major_change")],
  ]);
  const lowField = field(
    t("annual-ui.savings_or_lower_amount_eur").replace(
      "EUR",
      isolate(view.model.annual?.currency ?? "EUR"),
    ),
    lower,
  );
  function showFields() {
    const applies =
      eligibility.value === "estimate" || eligibility.value === "established";
    lowField.hidden = !applies || kind.value === "unknown";
    upper.hidden = !applies || kind.value !== "range";
    recent.hidden = !applies || kind.value === "unknown";
  }
  kind.addEventListener("change", showFields);
  eligibility.addEventListener("change", showFields);
  showFields();
  return form(
    t("annual-ui.savings_for", row.date),
    [
      el(
        "div",
        { class: "fields two" },
        field(t("annual-ui.how_well_do_you_know_the_amount"), kind),
        field(t("annual-ui.eligibility"), eligibility),
      ),
      el("div", { class: "fields two" }, lowField, upper),
      el(
        "details",
        {},
        el("summary", {}, t("annual-ui.recent_savings_or_major_change")),
        el(
          "p",
          { class: "muted" },
          t("annual-ui.exclude_known_independent_savings_that_were_still"),
        ),
        recent,
        field(t("annual-ui.note_optional"), valueInput("note", row.note)),
      ),
    ],
    t("annual-ui.save_savings"),
    (data) => {
      const status = eligibility.value as AnnualRow["eligibility"];
      const classification = kind.value as
        NonNullable<AnnualRow["wealth"]>["kind"] | "unknown";
      const applies = status === "estimate" || status === "established";
      const low = value(data, "wealthMin");
      const wealth =
        applies && classification !== "unknown"
          ? {
              kind: classification,
              value: {
                min: low,
                max:
                  classification === "range" ? value(data, "wealthMax") : low,
              },
            }
          : undefined;
      const saved: AnnualRow = {
        ...row,
        eligibility: status,
        wealth,
        recent: wealth ? value(data, "recentMin") || undefined : undefined,
        note: value(data, "note"),
      };
      save(
        {
          ...model,
          annual: {
            ...plan,
            rows: [
              ...plan.rows.filter((entry) => entry.date !== row.date),
              saved,
            ],
          },
        },
        t("annual-ui.savings_saved"),
      );
    },
  );
}

function interruptions({ model, save }: View) {
  const plan = model.annual!;
  return el(
    "details",
    {
      class: "record-section",
      ...(plan.interruptions.length ? { open: "" } : {}),
    },
    el("summary", {}, t("annual-ui.periods_when_savings_fell_below_nisab")),
    el(
      "p",
      { class: "muted" },
      t("annual-ui.use_the_dates_you_know_or_reasonably"),
    ),
    ...plan.interruptions.map((row) =>
      el(
        "p",
        {},
        (row.drop ? dateWindowText(row.drop) : row.from) +
          (row.resumed
            ? " to " +
              (row.recovery ? dateWindowText(row.recovery) : row.resumed)
            : row.belowThrough
              ? t("annual-ui.below_nisab_through", row.belowThrough)
              : t("annual-ui.recovery_date_unknown")),
        button(
          t("annual-ui.remove_interruption"),
          () =>
            save(
              {
                ...model,
                annual: {
                  ...plan,
                  interruptions: plan.interruptions.filter(
                    (entry) => entry !== row,
                  ),
                },
              },
              t("annual-ui.interruption_removed"),
            ),
          "text-button",
        ),
      ),
    ),
    form(
      t("annual-ui.add_savings_interruption"),
      [
        el(
          "div",
          { class: "fields two" },
          field(t("annual-ui.fell_below_nisab"), dateText("from", "", true)),
          field(
            t("annual-ui.reached_nisab_again_if_known"),
            dateText("resumed"),
          ),
          field(
            t("annual-ui.preferred_drop_date_optional"),
            dateInput("preferredDrop"),
          ),
          field(
            t("annual-ui.preferred_recovery_date_optional"),
            dateInput("preferredRecovery"),
          ),
        ),
        el("p", { class: "muted" }, dateHelp()),
        toggle(
          "below",
          t("annual-ui.savings_stayed_below_nisab_through", model.period.to),
          false,
        ),
      ],
      t("annual-ui.add_interruption"),
      (data) => {
        const drop = parseDateWindow(
          value(data, "from"),
          value(data, "preferredDrop"),
          model.policy.offsets[0],
        );
        const resumedInput = value(data, "resumed");
        const recovery = resumedInput
          ? parseDateWindow(
              resumedInput,
              value(data, "preferredRecovery"),
              model.policy.offsets[0],
            )
          : undefined;
        const from = workingDate(drop);
        const resumed = recovery ? workingDate(recovery) : undefined;
        const belowThrough = data.has("below") ? model.period.to : undefined;
        if (resumed && belowThrough)
          throw new Error(
            t("annual-ui.choose_recovery_date_or_confirm_savings_stayed"),
          );
        if (
          drop.from < (plan.start?.from ?? model.period.from) ||
          drop.to > model.period.to ||
          (recovery && recovery.to > model.period.to)
        )
          throw new Error(
            t("annual-ui.enter_interruption_dates_within_this_review_period"),
          );
        const interruptions = [
          ...plan.interruptions,
          { from, resumed, belowThrough, drop, recovery },
        ].sort((a, b) => a.from.localeCompare(b.from));
        save(
          { ...model, annual: { ...plan, interruptions } },
          t("annual-ui.interruption_saved_check_the_revised_due_dates"),
          1,
        );
      },
    ),
  );
}

function paymentForm({ model, save }: View) {
  const plan = model.annual!;
  const dates = annualDates(model);
  const dueSelect = select("due", "", [
    ["", t("annual-ui.unknown")],
    ...dates.map((date) => [date, date] as const),
  ]);
  const paidOn = dateText("paid");
  return form(
    t("annual-ui.record_past_payment"),
    [
      el(
        "div",
        { class: "fields two" },
        field(t("annual-ui.assessment_this_payment_covered"), dueSelect),
        field(t("annual-ui.date_paid_if_known"), paidOn),
        field(
          t("annual-ui.preferred_payment_date_optional"),
          dateInput("preferred"),
        ),
        field(
          t("annual-ui.payment_kind"),
          select("kind", "zakat", [
            ["zakat", t("annual-ui.zakat_or_possible_zakat")],
            ["charity", t("annual-ui.voluntary_charity")],
          ]),
        ),
        field(
          t("annual-ui.amount_paid_eur").replace(
            "EUR",
            isolate(model.annual?.currency ?? "EUR"),
          ),
          valueInput("paymentMin", ""),
        ),
        field(
          t("annual-ui.upper_estimate_if_using_range"),
          valueInput("paymentMax", ""),
        ),
      ),
      el(
        "p",
        { class: "muted" },
        t("annual-ui.you_can_leave_the_date_or_amount", dateHelp()),
      ),
      toggle(
        "approximate",
        t("annual-ui.the_payment_amount_is_approximate"),
        false,
      ),
      toggle(
        "confirmed",
        t("annual-ui.this_was_valid_zakat_for_the_selected"),
        false,
      ),
    ],
    t("annual-ui.record_payment"),
    (data) => {
      const charity = value(data, "kind") === "charity";
      const due = charity ? undefined : value(data, "due") || undefined;
      const raw = value(data, "paid");
      const when = raw
        ? parseDateWindow(
            raw,
            value(data, "preferred"),
            model.policy.offsets[0],
          )
        : undefined;
      const known = data.has("confirmed") && Boolean(due) && !charity;
      if (known && when && when.to < due!)
        throw new Error(
          t("annual-ui.use_detailed_payment_allocation_for_an_advance"),
        );
      const first = when?.from ?? (known ? due : undefined);
      const last =
        when?.to ??
        (known ? (plan.paymentsThrough ?? model.period.to) : undefined);
      const lower = value(data, "paymentMin");
      const min = lower || "0";
      const max = value(data, "paymentMax") || lower || null;
      const payment: Payment = {
        id: crypto.randomUUID(),
        poolId: model.pools[0].id,
        unit: model.annual?.currency ?? "EUR",
        due,
        kind: charity ? "charity" : known ? "zakat" : "unallocated",
        confirmed: known,
        from: first,
        to: last,
        when,
        approximate: data.has("approximate") || min !== max,
        value: { min, max },
        note: "",
      };
      save(
        { ...model, payments: [...model.payments, payment] },
        t("annual-ui.payment_recorded"),
      );
    },
  );
}

function payments(view: View, section: HTMLElement) {
  const { model, save } = view;
  const plan = model.annual!;
  section.append(
    el(
      "p",
      { class: "intro" },
      t("annual-ui.record_each_earlier_payment_once_confirm_which"),
    ),
    form(
      t("annual-ui.payment_review_settings"),
      [
        field(
          t("annual-ui.count_payments_through"),
          dateInput("through", plan.paymentsThrough ?? model.period.to, true),
        ),
        toggle(
          "complete",
          t("annual-ui.have_accounted_for_all_past_payments_or"),
          model.policy.paymentsComplete,
        ),
      ],
      t("annual-ui.save_payment_review"),
      (data) => {
        const through = value(data, "through");
        if (through < model.period.to)
          throw new Error(t("annual-ui.the_payment_cutoff_must_be_on_or"));
        save(
          {
            ...model,
            policy: { ...model.policy, paymentsComplete: data.has("complete") },
            annual: { ...plan, paymentsThrough: through },
          },
          t("annual-ui.payment_review_saved"),
        );
      },
    ),
    paymentForm(view),
    view.detailedPayments,
    view.prices,
  );
}

function amountRange(min: string, max: string | null, currency: string) {
  return (
    money(min, currency) +
    (max === null || min === max
      ? ""
      : tr(
          " to " + max,
          " à " + money(max, currency),
          " إلى " + money(max, currency),
        ))
  );
}

function results(view: View, section: HTMLElement) {
  if (view.comparisonFailed) {
    section.append(
      el("p", {}, t("annual-ui.the_comparison_did_not_finish")),
      button(t("annual-ui.retry_comparison"), view.retryComparison),
    );
    return;
  }
  if (view.comparing && !view.comparison) {
    section.append(
      el("p", { role: "status" }, t("annual-ui.evaluating_annual_scenarios")),
    );
    return;
  }
  const report =
    view.comparison?.central.report ??
    estimateAnnual(
      view.model,
      view.fx,
      view.metals,
      prepareAnnual(view.model, view.fx, view.metals, view.exchange),
    );
  const lower = view.comparison?.lower?.report.total;
  const higher = view.comparison?.higher?.report.total;
  const estimateRange = view.comparison
    ? lower !== undefined && higher !== undefined && lower !== higher
      ? [lower, higher]
      : undefined
    : report.range;
  const plan = view.model.annual!;
  const denomination = plan.currency ?? "EUR";
  const format = (
    amount: bigint,
    scale = COST_SCALE,
    up = false,
    exact = false,
  ) =>
    money(
      displayAmount(
        amount,
        scale,
        exact ? exactPlaces(amount, scale, 2) : 2,
        up,
      ),
      denomination,
    );
  const nisabValue = (low: bigint, high: bigint) => {
    if (low === high) return format(low, SCALE);
    if (high - low <= SCALE / 100n)
      return (
        tr("about ", "environ ", "نحو ") +
        format((low + high) / 2n + SCALE / 200n, SCALE)
      );
    return (
      format(low, SCALE) +
      tr(" to ", " à ", " إلى ") +
      format(high, SCALE, true)
    );
  };
  const showOutstanding = (value: bigint) =>
    report.status === "exact"
      ? format(value, COST_SCALE, false, true)
      : format(value + COST_SCALE / 200n);
  const resultLabel = {
    exact: t("annual-ui.outstanding_zakat_for_your_confirmed_dates"),
    estimate: t("annual-ui.estimated_outstanding_zakat"),
    partial: t("annual-ui.partial_estimate_for_assessed_dates"),
    insufficient: t("annual-ui.more_information_is_needed"),
  }[report.status];
  const output = el(
    "section",
    { class: "report annual-report" },
    el(
      "div",
      { class: "section-heading" },
      el(
        "h3",
        { class: "result-state", "data-state": report.status, tabindex: "-1" },
        resultLabel,
      ),
      report.total !== undefined
        ? button(
            t("annual-ui.print_report"),
            () => window.print(),
            "secondary print-button",
          )
        : null,
    ),
    report.total === undefined
      ? null
      : el("p", { class: "total" }, showOutstanding(report.total)),
    estimateRange
      ? el(
          "div",
          { class: "estimate-range" },
          el(
            "strong",
            {},
            t(
              "annual-ui.estimated_scenarios_to",
              format(estimateRange[0] + COST_SCALE / 200n),
              format(estimateRange[1] + COST_SCALE / 200n),
            ),
          ),
          el(
            "p",
            { class: "muted" },
            t("annual-ui.amounts_shown_are_the_smallest_and_largest"),
          ),
        )
      : null,
    report.status === "partial"
      ? el(
          "p",
          { class: "muted" },
          t("annual-ui.some_dates_still_need_review_and_are"),
        )
      : null,
    plan.started
      ? el(
          "p",
          { class: "muted" },
          t(
            "annual-ui.to_payments_through_nisab",
            view.model.period.from,
            view.model.period.to,
            plan.paymentsThrough ?? view.model.period.to,
            view.model.policy.nisab === "lower"
              ? tr(
                  "lower of gold and silver",
                  "le plus bas de l’or et de l’argent",
                  "الأدنى من الذهب والفضة",
                )
              : view.model.policy.nisab === "gold"
                ? t("app.gold")
                : t("app.silver"),
          ),
        )
      : null,
    ...report.issues.map((issue) => el("p", { class: "notice" }, issue)),
  );
  const details = el(
    "details",
    { class: "record-section annual-audit", open: "" },
    el("summary", {}, t("annual-ui.calculation_by_date")),
  );
  const dates = el("tbody", {});
  for (const row of report.rows) {
    const price = row.threshold;
    const entry = plan.rows.find((entry) => entry.date === row.date);
    const wealth = entry?.wealth;
    const projection = view.comparison?.central.timeline.find(
      (line) => line.date === row.date,
    );
    dates.append(
      el(
        "tr",
        {},
        el("th", { scope: "row" }, el("bdi", {}, localDateLabel(row.date))),
        el(
          "td",
          { class: "assessment-evidence" },
          el("p", {}, row.issue ?? row.basis),
          wealth
            ? el(
                "small",
                {},
                (wealth.kind === "estimate"
                  ? t("annual-ui.approximate_balance")
                  : t("annual-ui.balance")) +
                  amountRange(
                    wealth.value.min,
                    wealth.kind === "range" ? wealth.value.max : null,
                    denomination,
                  ),
              )
            : null,
          !wealth && projection?.amount && row.assessed !== undefined
            ? el(
                "small",
                {},
                projection.source +
                  " · " +
                  format(
                    (projection.amount.lo +
                      (projection.amount.hi ?? projection.amount.lo)) /
                      2n,
                    SCALE,
                  ),
              )
            : null,
          entry?.recent
            ? el(
                "small",
                {},
                t(
                  "annual-ui.younger_independent_savings_excluded_eur",
                  entry.recent,
                ).replace("EUR", isolate(denomination)),
              )
            : null,
          entry?.note ? el("small", {}, entry.note) : null,
          price &&
            !price.missing &&
            price.band.hi !== null &&
            price.band.hi >= price.band.lo
            ? el(
                "small",
                {},
                (price.approximate
                  ? t("annual-ui.estimated_nisab")
                  : t("annual-ui.historical_nisab")) +
                  nisabValue(price.band.lo, price.band.hi) +
                  " · " +
                  price.provenance.join(" · "),
              )
            : null,
          row.credit
            ? el(
                "small",
                {},
                t(
                  "annual-ui.payment_credited",
                  format(
                    row.credit,
                    COST_SCALE,
                    false,
                    report.status === "exact",
                  ),
                ),
              )
            : null,
          row.sensitivity
            ? el(
                "small",
                {},
                t("annual-ui.close_to_nisab_closer_statement_balance_or"),
              )
            : null,
        ),
        el(
          "td",
          { class: "assessment-amount" },
          row.outstanding === undefined
            ? t("assistant-ui.unresolved")
            : showOutstanding(row.outstanding),
        ),
      ),
    );
  }
  const table = el(
    "table",
    {
      class: "assessment-table",
    },
    el(
      "thead",
      {},
      el(
        "tr",
        {},
        el("th", { scope: "col" }, tr("Due date", "Échéance", "الاستحقاق")),
        el("th", { scope: "col" }, tr("Assessment", "Évaluation", "التقييم")),
        el("th", { scope: "col" }, t("assistant-ui.outstanding")),
      ),
    ),
    dates,
  );
  details.append(
    el(
      "div",
      {
        class: "assessment-scroll",
        role: "region",
        "aria-label": t("annual-ui.calculation_by_date"),
      },
      table,
    ),
  );
  if (report.rows.length) output.append(details);
  output.append(
    el(
      "p",
      { class: "muted" },
      plan.schedule === "known"
        ? t("annual-ui.the_calculation_uses_the_dates_and_completed")
        : t("annual-ui.dates_use_civil_hijri_calendar_the_estimate"),
    ),
    el(
      "details",
      { class: "record-section" },
      el("summary", {}, t("annual-ui.calculation_rules_and_scholarly_sources")),
      el("p", {}, t("annual-ui.the_calculation_uses_of_eligible_savings_at")),
      el("p", {}, t("annual-ui.for_incomplete_records_use_the_dates_and")),
      el(
        "p",
        {},
        link(t("annual-ui.ibn_baz_on_uncertain_missed_years"), MISSED_YEARS),
        " · ",
        link(t("annual-ui.ibn_uthaymin_on_uncertain_balances"), MISSED_AMOUNTS),
      ),
    ),
  );
  section.append(output);
  if (view.comparison)
    section.append(comparisonPanel(view.model, view.comparison, view.save));
}

export function annualView(view: View) {
  const section = el(
    "section",
    { class: "stage annual-stage" },
    el("h2", {}, headings()[view.step]),
  );
  if (view.step === 0) section.append(period(view));
  if (view.step === 1) balances(view, section);
  if (view.step === 2) payments(view, section);
  if (view.step === 3) results(view, section);
  if (view.step > 0)
    section.append(
      el(
        "div",
        { class: "actions continuation" },
        button(t("app.back"), () => view.go(view.step - 1)),
        view.step === 1
          ? button(
              t("annual-ui.continue_to_payments"),
              () => view.go(2),
              "primary",
            )
          : view.step === 2
            ? button(
                t("annual-ui.review_estimate"),
                () => view.go(3),
                "primary",
              )
            : null,
      ),
    );
  return section;
}
