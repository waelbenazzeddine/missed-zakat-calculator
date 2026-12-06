import { annualDates, estimateAnnual, newAnnualRow } from "./annual";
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
import type { AnnualRow, Payment, Save } from "./schema";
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
  comparison?: Comparison;
  comparing?: boolean;
  comparisonFailed?: boolean;
  retryComparison: () => void;
};

const MISSED_YEARS =
  "https://binbaz.org.sa/fatwas/11692/كيفية-التوبة-لمن-امتنع-عن-إخراج-الزكاة-لعدة-سنوات";
const MISSED_AMOUNTS = "https://old.binothaimeen.net/content/7920";
const headings = [
  "Choose the period",
  "Enter your past savings",
  "Review previous payments",
  "Your missed Zakat",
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
  return form(
    "Historical period",
    [
      el(
        "div",
        { class: "fields two" },
        field("First date or year", start),
        field("Review through", dateInput("to", model.period.to, true)),
        field(
          "Preferred first date (optional)",
          dateInput("preferred", plan.start?.preferred ?? ""),
        ),
      ),
      field(
        "Assessment dates",
        select("schedule", plan.schedule, [
          ["estimate", "Estimate lunar anniversaries"],
          ["known", "I know all my actual due dates"],
        ]),
      ),
      el(
        "p",
        { class: "muted" },
        "Start when your savings probably first reached Nisab. " +
          dateHelp +
          " The middle of an approximate period is the working date unless you choose another. If you know the due dates, enter the first period you want to review.",
      ),
    ],
    "Continue to savings",
    (data) => {
      const first = value(data, "from");
      const to = value(data, "to");
      const schedule =
        value(data, "schedule") === "known" ? "known" : "estimate";
      const start = parseDateWindow(
        first,
        value(data, "preferred"),
        model.policy.offsets[0],
      );
      if (start.from > to || (start.preferred && start.preferred > to))
        throw new Error(
          "The first date or preferred date must be on or before the review date.",
        );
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
          },
        },
        "",
        1,
      );
    },
  );
}

function balances(view: View, section: HTMLElement) {
  const { model, edit, save } = view;
  const plan = model.annual!;
  const known = plan.schedule === "known";
  const dates = annualDates(model);
  const entries = new Map(plan.rows.map((row) => [row.date, row]));
  const forgotten = plan.rows.filter((row) => !dates.includes(row.date));
  if (!plan.started) {
    section.append(
      el("p", {}, "Choose the historical period to see the dates to review."),
      button("Choose the period", () => view.go(0)),
    );
    return;
  }
  section.append(
    el(
      "p",
      { class: "intro" },
      known
        ? "Enter the eligible savings you had at each actual due date. Add separate dates for independently acquired savings when their Hawl ended on a different day."
        : "Enter the eligible savings you had near each date. Use statements or what you reasonably remember. Record any recent independent savings separately, and leave gaps where you cannot estimate an amount.",
    ),
  );
  if (known)
    section.append(
      form(
        "Add an actual due date",
        [field("Actual due date", dateInput("date", "", true))],
        "Add due date",
        (data) => {
          const date = value(data, "date");
          if (date < model.period.from || date > model.period.to)
            throw new Error("Choose a date in the review period.");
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
        "There are no assessment dates on the current schedule. Add the date your savings recovered if a drop interrupted the Hawl.",
      ),
    );
  if (!known && plan.start && plan.start.from !== plan.start.to)
    section.append(
      el(
        "p",
        { class: "callout" },
        "Working first date · " +
          model.period.from +
          ". Other dates in " +
          plan.start.from +
          " through " +
          plan.start.to +
          " are evaluated in the comparison.",
      ),
    );
  for (const date of dates) {
    const row = entries.get(date);
    const wealth = row?.wealth;
    const summary = wealth
      ? (wealth.kind === "estimate" ? "About " : "") +
        "EUR " +
        wealth.value.min +
        (wealth.kind === "range" ? " to " + wealth.value.max : "")
      : row?.eligibility === "none"
        ? "No Zakat due"
        : "Savings unknown";
    const action = button("Edit savings", () => edit(date), "text-button");
    action.setAttribute("aria-label", "Edit savings for " + date);
    const remove = button(
      "Remove date",
      () =>
        save(
          {
            ...model,
            annual: {
              ...plan,
              rows: plan.rows.filter((entry) => entry.date !== date),
            },
          },
          "Date removed.",
        ),
      "text-button",
    );
    remove.setAttribute("aria-label", "Remove date " + date);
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
            el("strong", {}, date),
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
        el("h3", {}, "Balances outside this schedule"),
        el(
          "p",
          {},
          "Use these records to update the new dates, or restore the earlier schedule.",
        ),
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
              "Remove saved balance",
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
                  "Saved balance removed.",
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
    ["unknown", "Unknown"],
    ["estimate", "Approximate"],
    ["exact", "Exact"],
    ["range", "Range"],
  ]);
  const lower = valueInput("wealthMin", row.wealth?.value.min ?? "");
  const upper = field(
    "Highest amount (EUR)",
    valueInput(
      "wealthMax",
      row.wealth?.kind === "range" ? row.wealth.value.max! : "",
    ),
  );
  const recent = field(
    "Recent savings included above (EUR)",
    valueInput("recentMin", row.recent ?? ""),
  );
  const eligibility = select("eligibility", row.eligibility, [
    ["estimate", "Estimate from the balance and historical Nisab"],
    ["established", "I know a Hawl completed while I held Nisab"],
    ["none", "I know there was no obligation for this date"],
    ["review", "Unsure after a major change"],
  ]);
  const lowField = field("Savings or lower amount (EUR)", lower);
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
    "Savings for " + row.date,
    [
      el(
        "div",
        { class: "fields two" },
        field("How well do you know the amount?", kind),
        field("Eligibility", eligibility),
      ),
      el("div", { class: "fields two" }, lowField, upper),
      el(
        "details",
        {},
        el("summary", {}, "Recent savings or a major change"),
        el(
          "p",
          { class: "muted" },
          "Exclude known independent savings that were still too recent for their own Hawl. Transfers between your accounts leave total wealth unchanged. Include amounts only once.",
        ),
        recent,
        field("Note (optional)", valueInput("note", row.note)),
      ),
    ],
    "Save savings",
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
        "Savings saved.",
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
    el("summary", {}, "Periods when savings fell below Nisab"),
    el(
      "p",
      { class: "muted" },
      "Use the dates you know or reasonably remember. A true drop below Nisab restarts the lunar year when savings reach it again. A purchase can matter if it reduced your total eligible wealth.",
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
              ? " · below Nisab through " + row.belowThrough
              : " · recovery date unknown"),
        button(
          "Remove interruption",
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
              "Interruption removed.",
            ),
          "text-button",
        ),
      ),
    ),
    form(
      "Add a savings interruption",
      [
        el(
          "div",
          { class: "fields two" },
          field("Fell below Nisab", dateText("from", "", true)),
          field("Reached Nisab again (if known)", dateText("resumed")),
          field("Preferred drop date (optional)", dateInput("preferredDrop")),
          field(
            "Preferred recovery date (optional)",
            dateInput("preferredRecovery"),
          ),
        ),
        el("p", { class: "muted" }, dateHelp),
        toggle(
          "below",
          "Savings stayed below Nisab through " + model.period.to,
          false,
        ),
      ],
      "Add interruption",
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
            "Choose a recovery date or confirm savings stayed below Nisab.",
          );
        if (
          drop.from < (plan.start?.from ?? model.period.from) ||
          drop.to > model.period.to ||
          (recovery && recovery.to > model.period.to)
        )
          throw new Error(
            "Enter interruption dates within this review period.",
          );
        const interruptions = [
          ...plan.interruptions,
          { from, resumed, belowThrough, drop, recovery },
        ].sort((a, b) => a.from.localeCompare(b.from));
        save(
          { ...model, annual: { ...plan, interruptions } },
          "Interruption saved. Check the revised due dates.",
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
    ["", "Unknown"],
    ...dates.map((date) => [date, date] as const),
  ]);
  const paidOn = dateText("paid");
  return form(
    "Record a past payment",
    [
      el(
        "div",
        { class: "fields two" },
        field("Assessment this payment covered", dueSelect),
        field("Date paid (if known)", paidOn),
        field("Preferred payment date (optional)", dateInput("preferred")),
        field(
          "Payment kind",
          select("kind", "zakat", [
            ["zakat", "Zakat or possible Zakat"],
            ["charity", "Voluntary charity"],
          ]),
        ),
        field("Amount paid (EUR)", valueInput("paymentMin", "")),
        field(
          "Upper estimate (if using a range)",
          valueInput("paymentMax", ""),
        ),
      ),
      el(
        "p",
        { class: "muted" },
        dateHelp + " You can leave the date or amount blank.",
      ),
      toggle("approximate", "The payment amount is approximate", false),
      toggle(
        "confirmed",
        "This was valid Zakat for the selected assessment and was paid by the payment cutoff",
        false,
      ),
    ],
    "Record payment",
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
          "Use detailed payment allocation for an advance payment.",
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
        unit: "EUR",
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
        "Payment recorded.",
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
      "Record each earlier payment once. Confirm which assessment it covered so the calculator can credit it.",
    ),
    form(
      "Payment review settings",
      [
        field(
          "Count payments through",
          dateInput("through", plan.paymentsThrough ?? model.period.to, true),
        ),
        toggle(
          "complete",
          "I have accounted for all past payments, or I made none",
          model.policy.paymentsComplete,
        ),
      ],
      "Save payment review",
      (data) => {
        const through = value(data, "through");
        if (through < model.period.to)
          throw new Error(
            "The payment cutoff must be on or after the last review date.",
          );
        save(
          {
            ...model,
            policy: { ...model.policy, paymentsComplete: data.has("complete") },
            annual: { ...plan, paymentsThrough: through },
          },
          "Payment review saved.",
        );
      },
    ),
    paymentForm(view),
    view.detailedPayments,
    view.prices,
  );
}

function eur(amount: bigint, scale = COST_SCALE, up = false, exact = false) {
  return (
    "EUR " +
    displayAmount(amount, scale, exact ? exactPlaces(amount, scale, 2) : 2, up)
  );
}

function nisabValue(low: bigint, high: bigint) {
  if (low === high) return eur(low, SCALE);
  if (high - low <= SCALE / 100n)
    return "about " + eur((low + high) / 2n + SCALE / 200n, SCALE);
  return eur(low, SCALE) + " to " + eur(high, SCALE, true);
}

function results(view: View, section: HTMLElement) {
  if (view.comparisonFailed) {
    section.append(
      el("p", {}, "The comparison did not finish."),
      button("Retry comparison", view.retryComparison),
    );
    return;
  }
  if (view.comparing && !view.comparison) {
    section.append(el("p", { role: "status" }, "Evaluating annual scenarios…"));
    return;
  }
  const report =
    view.comparison?.central.report ??
    estimateAnnual(view.model, view.fx, view.metals);
  const lower = view.comparison?.lower?.report.total;
  const higher = view.comparison?.higher?.report.total;
  const estimateRange = view.comparison
    ? lower !== undefined && higher !== undefined && lower !== higher
      ? [lower, higher]
      : undefined
    : report.range;
  const plan = view.model.annual!;
  const showOutstanding = (value: bigint) =>
    report.status === "exact"
      ? eur(value, COST_SCALE, false, true)
      : eur(value + COST_SCALE / 200n);
  const resultLabel = {
    exact: "Outstanding Zakat for your confirmed dates",
    estimate: "Estimated outstanding Zakat",
    partial: "Partial estimate for assessed dates",
    insufficient: "More information is needed",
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
        ? button("Print report", () => window.print(), "secondary print-button")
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
            "Estimated scenarios · " +
              eur(estimateRange[0] + COST_SCALE / 200n) +
              " to " +
              eur(estimateRange[1] + COST_SCALE / 200n),
          ),
          el(
            "p",
            { class: "muted" },
            "Amounts shown are the smallest and largest complete estimates evaluated. The higher amount can inform an optional precautionary payment.",
          ),
        )
      : null,
    report.status === "partial"
      ? el(
          "p",
          { class: "muted" },
          "Some dates still need review and are excluded from this total.",
        )
      : null,
    plan.started
      ? el(
          "p",
          { class: "muted" },
          view.model.period.from +
            " to " +
            view.model.period.to +
            " · payments through " +
            (plan.paymentsThrough ?? view.model.period.to) +
            " · " +
            (view.model.policy.nisab === "lower"
              ? "lower of gold and silver"
              : view.model.policy.nisab) +
            " Nisab",
        )
      : null,
    ...report.issues.map((issue) => el("p", { class: "notice" }, issue)),
  );
  const details = el(
    "details",
    { class: "record-section annual-audit", open: "" },
    el("summary", {}, "Calculation by date"),
  );
  for (const row of report.rows) {
    const price = row.threshold;
    const entry = plan.rows.find((entry) => entry.date === row.date);
    const wealth = entry?.wealth;
    const projection = view.comparison?.central.timeline.find(
      (line) => line.date === row.date,
    );
    details.append(
      el(
        "div",
        { class: "annual-row" },
        el(
          "div",
          { class: "annual-line" },
          el("strong", {}, row.date),
          el("span", {}, row.issue ?? row.basis),
          row.outstanding === undefined
            ? null
            : el("strong", {}, showOutstanding(row.outstanding)),
        ),
        wealth
          ? el(
              "small",
              {},
              (wealth.kind === "estimate"
                ? "Approximate balance "
                : "Balance ") +
                "EUR " +
                wealth.value.min +
                (wealth.kind === "range" ? " to " + wealth.value.max : ""),
            )
          : null,
        !wealth && projection?.amount && row.assessed !== undefined
          ? el(
              "small",
              {},
              projection.source +
                " · " +
                eur(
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
              "Younger independent savings excluded · EUR " + entry.recent,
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
              (price.approximate ? "Estimated Nisab " : "Historical Nisab ") +
                nisabValue(price.band.lo, price.band.hi) +
                " · " +
                price.provenance.join(" · "),
            )
          : null,
        row.credit
          ? el(
              "small",
              {},
              "Payment credited " +
                eur(row.credit, COST_SCALE, false, report.status === "exact"),
            )
          : null,
        row.sensitivity
          ? el(
              "small",
              {},
              "Close to Nisab. A closer statement balance or dated market quote could change this result.",
            )
          : null,
      ),
    );
  }
  if (report.rows.length) output.append(details);
  output.append(
    el(
      "p",
      { class: "muted" },
      plan.schedule === "known"
        ? "The calculation uses the dates and completed Hawls you reported."
        : "Dates use a civil Hijri calendar. The estimate assumes savings reached Nisab near your first date and stayed eligible except where you reported a drop or a balance suggested one.",
    ),
    el(
      "details",
      { class: "record-section" },
      el("summary", {}, "Calculation rules and scholarly sources"),
      el(
        "p",
        {},
        "The calculation uses 2.5% of eligible savings at each completed lunar year and subtracts confirmed payments linked to that obligation. Unpaid debt and earlier unpaid Zakat do not reduce the historical assessment under this policy.",
      ),
      el(
        "p",
        {},
        "For incomplete records, use the dates and amounts you reasonably believe apply. Money received independently, such as a late salary or a gift, generally has its own Hawl.",
      ),
      el(
        "p",
        {},
        link("Ibn Baz on uncertain missed years", MISSED_YEARS),
        " · ",
        link("Ibn Uthaymin on uncertain balances", MISSED_AMOUNTS),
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
    el("h2", {}, headings[view.step]),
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
        button("Back", () => view.go(view.step - 1)),
        view.step === 1
          ? button("Continue to payments", () => view.go(2), "primary")
          : view.step === 2
            ? button("Review estimate", () => view.go(3), "primary")
            : null,
      ),
    );
  return section;
}
