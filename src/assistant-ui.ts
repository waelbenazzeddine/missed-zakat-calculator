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
const methodOptions = methods.map((key) => [key, methodNames[key]] as const);
const labels: Record<Assistance["events"][number]["kind"], string> = {
  "monthly-savings": "Typical monthly net savings",
  "monthly-income": "Monthly income or allowance, with percentage saved",
  gift: "Gift received · eligible amount available to this pool",
  inheritance: "Inheritance · independent wealth, recorded for review",
  sale: "Sale or proceeds increasing eligible wealth",
  expense: "Major expense or extra living cost",
  "valuation-rise": "Increase in value of existing eligible investments",
  "valuation-fall": "Decrease in value of existing eligible investments",
  transfer: "Internal transfer · zero net change",
  "eligible-purchase":
    "Purchase with existing cash inside the eligible pool · zero net change",
  independent: "Separate acquisition · recorded for review",
};
const why = (value: string) => el("p", { class: "muted" }, value);
const date = (key: string, initial = "") => valueInput(key, initial, "date");
function amounts(low = "", upper = "") {
  return el(
    "div",
    { class: "fields two" },
    field("Amount or lower amount (EUR)", valueInput("low", low)),
    field("Upper amount (optional)", valueInput("high", upper)),
  );
}
function range(data: FormData, defaultLow = "") {
  const min = value(data, "low") || defaultLow;
  return { min, max: value(data, "high") || min };
}

export function reconstructionPanel(model: Save, save: SaveAction) {
  const plan = model.annual!;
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
    "Reconstruction settings",
    [
      field(
        "Reconstruction method",
        select("method", help.method, methodOptions),
      ),
      toggle(
        "use",
        "Use unreviewed proposals in estimated scenarios",
        help.useProposals,
      ),
      why(
        "Choose a method to see proposed balances. You can use them individually or include them together.",
      ),
    ],
    "Update reconstruction",
    (data) =>
      store(
        {
          method: value(data, "method") as Assistance["method"],
          useProposals: data.has("use"),
        },
        "Reconstruction updated.",
      ),
  );
  const memoryMode = select("certainty", "estimate", [
    ["estimate", "Remembered amount"],
    ["exact", "Exact amount"],
    ["range", "Range"],
  ]);
  const history = el(
    "details",
    { class: "record-section", ...(help.memories.length ? { open: "" } : {}) },
    el("summary", {}, "Balances you remember"),
    why(
      "Add a balance even when you only remember its month or year. Exact assessment-date balances take priority.",
    ),
    ...help.memories.map((entry) =>
      el(
        "p",
        {},
        dateWindowText(entry.when) +
          " · EUR " +
          entry.value.min +
          (entry.value.min !== entry.value.max ? " to " + entry.value.max : ""),
        button(
          "Remove balance",
          () =>
            store(
              { memories: help.memories.filter((row) => row.id !== entry.id) },
              "Remembered balance removed.",
            ),
          "text-button",
        ),
      ),
    ),
    annualForm(
      "Remembered balance",
      [
        el(
          "div",
          { class: "fields two" },
          field("When you held this balance", dateText("when", "", true)),
          field("Preferred date (optional)", date("preferred")),
          field("Balance evidence", memoryMode),
        ),
        amounts(),
        why(dateHelp),
        field("Balance note (optional)", valueInput("note", "")),
      ],
      "Add remembered balance",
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
          "Remembered balance added.",
        );
      },
    ),
  );
  const kind = select(
    "kind",
    "monthly-savings",
    flowKinds.map((key) => [key, labels[key]]),
  );
  const monthlyEnd = field("Last date of the monthly period", date("through"));
  const rate = field(
    "Percentage of gross income saved",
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
    el("summary", {}, "Income, savings and significant events"),
    why(
      "Add one monthly savings or income record for each period. Enter major expenses separately only if your usual savings excluded them. If a gift had its own Hawl, use the separate acquisition category.",
    ),
    ...help.events.map((entry) =>
      el(
        "p",
        {},
        labels[entry.kind] +
          " · " +
          dateWindowText(entry.when) +
          (entry.through ? " through " + entry.through : "") +
          " · EUR " +
          entry.value.min +
          (entry.value.max !== entry.value.min ? " to " + entry.value.max : ""),
        button(
          "Remove event",
          () =>
            store(
              { events: help.events.filter((row) => row.id !== entry.id) },
              "Event removed.",
            ),
          "text-button",
        ),
      ),
    ),
    annualForm(
      "Financial event",
      [
        el(
          "div",
          { class: "fields two" },
          field("Event type", kind),
          field("Event date or start", dateText("when", "", true)),
          field("Preferred event date (optional)", date("preferred")),
          monthlyEnd,
          rate,
        ),
        amounts(),
        why(dateHelp),
        field("Event note (optional)", valueInput("note", "")),
      ],
      "Add financial event",
      (data) => {
        const category = kind.value as Assistance["events"][number]["kind"];
        const neutral = [
          "transfer",
          "eligible-purchase",
          "independent",
          "inheritance",
        ].includes(category);
        if (category === "monthly-income" && !value(data, "rate"))
          throw new Error("Enter the percentage you typically saved.");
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
          "Financial event added.",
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
    el("summary", {}, "Period ranges and cash-flow coverage"),
    why(
      "Use a range only if it applies throughout those dates. Set cash-flow coverage if your reported movements account for the full change over that period.",
    ),
    ...help.limits.map((entry) =>
      el(
        "p",
        {},
        entry.from +
          " to " +
          entry.to +
          " · EUR " +
          entry.value.min +
          " to " +
          entry.value.max,
        button(
          "Remove range",
          () =>
            store(
              { limits: help.limits.filter((row) => row.id !== entry.id) },
              "Period range removed.",
            ),
          "text-button",
        ),
      ),
    ),
    annualForm(
      "Period wealth range",
      [
        el(
          "div",
          { class: "fields two" },
          field("Range starts", date("from")),
          field("Range ends", date("through")),
        ),
        field(
          "Lowest wealth throughout (EUR)",
          valueInput("low", "", "text", true),
        ),
        field(
          "Highest wealth throughout (EUR)",
          valueInput("high", "", "text", true),
        ),
      ],
      "Add period range",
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
          "Period range added.",
        ),
    ),
    annualForm(
      "Cash-flow coverage",
      [
        el(
          "div",
          { class: "fields two" },
          field("Coverage starts", date("from", help.coverage?.from)),
          field("Coverage ends", date("through", help.coverage?.to)),
        ),
        toggle(
          "attest",
          "These records account for all net changes during this period",
          !!help.coverage,
        ),
      ],
      "Save coverage",
      (data) => {
        const from = value(data, "from");
        const to = value(data, "through");
        if ((from || to) && !data.has("attest"))
          throw new Error(
            "Confirm complete flow coverage or clear both dates.",
          );
        store(
          { coverage: data.has("attest") ? { from, to } : undefined },
          "Cash-flow coverage updated.",
        );
      },
    ),
  );
  const projection = candidateBalances(model);
  const proposals = el(
    "section",
    { class: "record-section" },
    el("h4", {}, "Annual reconstruction proposals"),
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
      "Proposal review saved.",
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
        "Add surrounding balances, a period range or documented movements to generate proposals.",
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
        row.date +
          (estimated
            ? " · EUR " + low + (low !== high ? " to " + high : "")
            : ""),
      ),
      why(
        row.issue ??
          row.source + (saved ? " · " + saved.decision : " · proposed"),
      ),
      el(
        "div",
        { class: "actions" },
        estimated && !row.issue
          ? button("Accept estimate", () => review(row.date, "accepted"))
          : null,
        saved?.decision !== "rejected"
          ? button("Leave unknown", () => review(row.date, "rejected"))
          : button("Review proposal again", () => review(row.date)),
      ),
    );
    const change = el(
      "details",
      {},
      el("summary", {}, "Edit estimate or enter a range"),
      annualForm(
        "Edit proposal for " + row.date,
        [amounts(low, high)],
        "Save proposal amount",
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
    el("summary", {}, "Reconstruct missing balances"),
    policy,
    history,
    events,
    limits,
    proposals,
  );
}

const eur = (amount: bigint) =>
  "EUR " +
  displayAmount(
    (amount < 0n ? -amount : amount) + COST_SCALE / 200n,
    COST_SCALE,
    2,
  );
const status = (scenario: AnnualScenario) =>
  scenario.report.total === undefined
    ? "Unresolved"
    : eur(scenario.report.total) +
      (scenario.report.status === "partial" ? " · partial subtotal" : "");

export function comparisonPanel(
  model: Save,
  comparison: Comparison,
  save: SaveAction,
) {
  const { central, confirmed, lower, higher, custom, impacts, schedules } =
    comparison;
  const section = el(
    "section",
    {
      class: "record-section annual-scenarios",
      "aria-label": "Scenario comparison",
    },
    el("h3", {}, "Compare estimates"),
    why(
      "These scenarios use the same calculation policy. The checks cover the reported records and evaluated dates. The intervening history remains an assumption.",
    ),
    schedules
      ? why(
          schedules.evaluated +
            " start dates evaluated · " +
            schedules.complete +
            " complete estimates · " +
            schedules.minCount +
            " to " +
            schedules.maxCount +
            " scheduled assessments" +
            (schedules.exhaustive ? "" : " · sampled date range"),
        )
      : null,
  );
  const groups = [
    ["Confirmed information", confirmed],
    ["Central reconstruction", central],
    ["Lower estimated scenario", lower],
    ["Higher estimated scenario", higher],
    ["Custom scenario", custom],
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
        el("th", { scope: "col" }, "Scenario"),
        el("th", { scope: "col" }, "Outstanding"),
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
          ...scenario.possibleCredits.map(
            (entry) =>
              "Possible credit " +
              eur(entry.amount) +
              " for " +
              entry.date +
              " · assumes payment on " +
              entry.paidOn +
              " and valid allocation.",
          ),
          ...(scenario.report === central.report ? [] : scenario.report.issues),
        ].map((text) => el("li", {}, text)),
      ),
    );
    if (scenario !== central && scenario !== confirmed) {
      detail.append(
        why(
          scenario.label +
            " · " +
            scenario.report.rows.length +
            " scheduled dates",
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
        el("td", {}, status(scenario)),
      ),
    );
  }
  table.append(body);
  section.append(table);
  if (higher && lower?.report.total !== higher.report.total)
    section.append(
      why(
        "Optional precaution · the higher scenario is one amount to consider. The actual obligation depends on your historical circumstances.",
      ),
    );
  if (impacts.length) {
    const ranking = el(
      "section",
      { class: "record-section", "aria-label": "Sensitivity analysis" },
      el("h3", {}, "Which details are worth checking?"),
      why(
        "Each row compares evaluated changes from the central reconstruction. Effects can interact and should not be added.",
      ),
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
                  ? "Impact unresolved"
                  : eur(entry.impact) + " difference"),
            ),
            el("span", {}, entry.question),
            entry.evaluated
              ? el(
                  "small",
                  {},
                  entry.evaluated +
                    " alternatives evaluated" +
                    (entry.exhaustive ? " across all dates" : ""),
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
    ["early", "Earlier"],
    ["central", "Working date"],
    ["late", "Later"],
  ] as const;
  const amounts = [
    ["low", "Lower"],
    ["central", "Working value"],
    ["high", "Higher"],
  ] as const;
  section.append(
    el(
      "details",
      { class: "record-section", ...(custom ? { open: "" } : {}) },
      el("summary", {}, "Choose custom assumptions"),
      annualForm(
        "Custom scenario assumptions",
        [
          el(
            "div",
            { class: "fields two" },
            field(
              "First qualifying date",
              select("start", choices.start, dates),
            ),
            field(
              "Dates of events and remembered balances",
              select("events", choices.events, dates),
            ),
            field(
              "Drop and recovery dates",
              select("interruptions", choices.interruptions, dates),
            ),
            field(
              "Wealth and event amounts",
              select("wealth", choices.wealth, amounts),
            ),
            field(
              "Historical Nisab range",
              select("prices", choices.prices, amounts),
            ),
            field(
              "Historical valuation basis",
              select("valuation", choices.valuation ?? "regular", [
                ["regular", "Prefer dated references"],
                ["monthly", "Prefer supplied monthly averages"],
              ]),
            ),
            field(
              "Possible payment allocation",
              select("payments", choices.payments, [
                ["recorded", "Confirmed links only"],
                ["earliest", "Earliest compatible assessment"],
                ["latest", "Latest compatible assessment"],
              ]),
            ),
            field(
              "Payment amounts",
              select("paymentAmount", choices.paymentAmount, amounts),
            ),
            field(
              "Reconstruction method",
              select("method", choices.method ?? "", [
                ["", "Use selected reconstruction method"],
                ...methodOptions,
              ]),
            ),
          ),
        ],
        "Compare custom scenario",
        (data) => {
          const custom = Object.fromEntries(
            [...data.entries()].filter(([, value]) => value !== ""),
          ) as ScenarioChoices;
          save(
            {
              ...model,
              annual: { ...model.annual!, assistance: { ...help, custom } },
            },
            "Custom assumptions saved.",
          );
        },
      ),
    ),
  );
  return section;
}
