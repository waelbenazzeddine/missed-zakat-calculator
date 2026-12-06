import "./style.css";
import CalculationWorker from "./calculation-worker?worker&inline";
import type { WorkerReply, WorkerRequest } from "./calculation-worker";
import { civil, ordinal } from "./calendar";
import { annualView } from "./annual-ui";
import { annualScope } from "./annual";
import { importPrices, importTransactions, parseCsv } from "./csv";
import { button, el, field, link, select, toggle, valueInput } from "./dom";
import { editor, names, rowSummary } from "./editors";
import { bundled, bundledMetals } from "./dataset";
import type { Result } from "./engine";
import type { Comparison } from "./scenarios";
import type { FxDataset, MetalDataset } from "./market";
import { readFxFile } from "./fx-files";
import { CBAR_PAGE, loadMetalFiles, PINK_FILE, PINK_PAGE } from "./metal-files";
import { printResults } from "./results";
import { saveSchema, type RowKey } from "./schema";
import {
  FILE_LIMIT,
  localDate,
  newSave,
  readSave,
  validationMessage,
} from "./storage";

const root = document.querySelector<HTMLElement>("#app")!;
const defaultAnnual = {
  started: false,
  schedule: "estimate",
  rows: [],
  interruptions: [],
} as const;
const initialModel = () => ({
  ...newSave(),
  metalDataset: bundledMetals.version,
  annual: { ...defaultAnnual, rows: [], interruptions: [] },
});
let model = saveSchema.parse(initialModel());
let advanced = false;
let annualStep = 0;
let annualEdit: string | undefined;
let metals: MetalDataset | undefined;
let archivedFx: FxDataset | undefined;
const activeFx = () =>
  model.dataset === bundled.metadata.version
    ? bundled
    : archivedFx?.metadata.version === model.dataset
      ? archivedFx
      : undefined;
const activeMetals = () =>
  model.metalDataset === bundledMetals.version
    ? bundledMetals
    : metals?.version === model.metalDataset
      ? metals
      : undefined;
let step = 0;
let edit: { key: RowKey; id: string | null } | undefined;
let result: Result | undefined;
let comparison: Comparison | undefined;
let attemptedAnnual = -1;
let notice = "";
let error = false;
let importing = false;
let worker: Worker | undefined;
let epoch = 0;
let csv: string[][] | undefined;
let priceCsv: string[][] | undefined;
const recordPages: Partial<Record<RowKey, number>> = {};
const steps = [
  "Period and policy",
  "Wealth evidence",
  "Payments and prices",
  "Results",
];
const theme = "missed-zakat-theme";

function readTheme() {
  try {
    return localStorage.getItem(theme);
  } catch {
    return null;
  }
}

let dark =
  readTheme() === "dark" ||
  (readTheme() === null && matchMedia("(prefers-color-scheme: dark)").matches);
function setTheme() {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  try {
    localStorage.setItem(theme, dark ? "dark" : "light");
  } catch {
    /* Local preferences are optional. */
  }
}

function update(next: unknown) {
  model = saveSchema.parse(next);
  worker?.terminate();
  worker = undefined;
  result = undefined;
  comparison = undefined;
  epoch++;
}

function feedback(message: string, isError = false) {
  notice = message;
  error = isError;
}

function navigate(position: number) {
  step = position;
  edit = undefined;
  feedback("");
  render(true);
}

function download() {
  const blob = new Blob([JSON.stringify(model, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = el("a", {
    href: url,
    download: "zakat-" + model.period.to + ".json",
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  feedback(
    "Save exported. Store it privately because it can contain personal financial information.",
  );
  render(false);
}

async function openFile(
  input: HTMLInputElement,
  kind: "json" | "csv" | "prices",
) {
  const file = input.files?.[0];
  if (!file || importing) return;
  importing = true;
  const revision = epoch;
  try {
    if (file.size > FILE_LIMIT)
      throw new Error("File must be smaller than 4 MB.");
    const text = await file.text();
    if (revision !== epoch)
      throw new Error(
        "The session changed while the file was reading. Import it again.",
      );
    if (kind === "json") {
      update(readSave(text));
      advanced = !model.annual;
      annualStep = model.annual?.started ? 1 : 0;
      annualEdit = undefined;
      step = 0;
      csv = undefined;
      priceCsv = undefined;
      edit = undefined;
      feedback(
        "Save imported. Review the evidence and policy before calculating.",
      );
    } else if (kind === "csv") {
      csv = parseCsv(text);
      feedback(
        "CSV loaded. Map the columns and confirm coverage to import the transactions.",
      );
    } else {
      priceCsv = parseCsv(text);
      feedback("Price CSV loaded. Enter its source to add the dated values.");
    }
  } catch (issue) {
    feedback(validationMessage(issue), true);
  } finally {
    importing = false;
    render(false);
  }
}

function filePicker(kind: "json" | "csv" | "prices", label: string) {
  const input = el("input", {
    type: "file",
    accept: kind === "json" ? ".json,application/json" : ".csv,text/csv",
    class: "visually-hidden",
    "aria-label": label,
  });
  input.addEventListener("change", () => {
    void openFile(input, kind);
  });
  return el(
    "span",
    { class: "file-control" },
    button(label, () => input.click()),
    input,
  );
}

function render(focus: boolean) {
  root.replaceChildren();
  const top = el(
    "header",
    { class: "masthead" },
    el(
      "div",
      { class: "shell mast-content" },
      el(
        "div",
        { class: "identity" },
        el("span", { class: "brand-mark", "aria-hidden": "true" }),
        el("span", {}, "Zakat workspace"),
      ),
      el(
        "div",
        { class: "actions top-actions" },
        button(
          dark ? "Light theme" : "Dark theme",
          () => {
            dark = !dark;
            setTheme();
            render(false);
          },
          "text-button",
        ),
        filePicker("json", "Import save"),
        button("Export save", download),
      ),
    ),
  );
  const main = el(
    "main",
    { class: "shell" },
    el(
      "section",
      { class: "heading" },
      el("p", { class: "eyebrow" }, "Zakat al-Maal"),
      el("h1", {}, "Missed Zakat Calculator"),
      el(
        "p",
        {},
        "Reconstruct your past wealth and see how the available evidence affects what you may owe.",
      ),
    ),
  );
  const nav = el("nav", { "aria-label": "Calculator steps", class: "steps" });
  const visibleSteps = advanced
    ? steps
    : ["Period", "Savings", "Payments and Nisab", "Estimate"];
  visibleSteps.forEach((name, i) => {
    const active = i === (advanced ? step : annualStep);
    const item = button(
      name,
      () => (advanced ? navigate(i) : goAnnual(i)),
      active ? "step active" : "step",
    );
    if (active) item.setAttribute("aria-current", "step");
    nav.append(item);
  });
  const body = el("div", { class: "workspace" });
  const feedbackNode = el(
    "p",
    {
      class: error ? "notice error" : "notice",
      role: error ? "alert" : "status",
    },
    notice,
  );
  if (!notice) feedbackNode.hidden = true;
  body.append(feedbackNode);
  if (!activeFx()) {
    body.append(
      el(
        "aside",
        { class: "callout" },
        el("h3", {}, "Original exchange-rate snapshot unavailable"),
        el(
          "p",
          {},
          "Load the original exchange-rate snapshot to reproduce the saved calculation. Select the bundled snapshot to recalculate with newer data.",
        ),
        fxPicker(),
        button("Use bundled snapshot", () => {
          update({ ...model, dataset: bundled.metadata.version });
          feedback("Market snapshot updated for the next calculation.");
          render(false);
        }),
      ),
    );
  }
  if (model.migrationNotes.length) {
    body.append(
      el(
        "aside",
        { class: "callout" },
        el("h3", {}, "Review legacy save"),
        el(
          "ul",
          {},
          ...model.migrationNotes.map((entry) => el("li", {}, entry)),
        ),
      ),
    );
  }
  if (
    model.metalDataset &&
    !activeMetals() &&
    (advanced ? step : annualStep) !== 2
  )
    body.append(
      el(
        "aside",
        { class: "callout" },
        el("h3", {}, "Saved metal data unavailable"),
        el(
          "p",
          {},
          "Load the same market file to reproduce the calculation, or choose different data explicitly.",
        ),
        marketPanel(),
      ),
    );
  if (advanced) {
    if (step === 0) body.append(period());
    if (step === 1) body.append(wealth());
    if (step === 2) body.append(paymentsAndPrices());
    if (step === 3) body.append(results());
  } else {
    body.append(
      annualView({
        model: annualScope(model),
        step: annualStep,
        editDate: annualEdit,
        go: goAnnual,
        edit(date) {
          annualEdit = date;
          render(false);
          document
            .querySelector<HTMLElement>(".annual-row .editor select")
            ?.focus();
        },
        save(next, message, position) {
          update(
            model.annual?.reviewPeriod && next.annual
              ? {
                  ...next,
                  period: model.period,
                  annual: { ...next.annual, reviewPeriod: next.period },
                }
              : next,
          );
          annualEdit = undefined;
          if (position !== undefined) annualStep = position;
          feedback(message);
          render(position !== undefined);
        },
        prices: annualStep === 2 ? marketPanel(true) : el("div", {}),
        detailedPayments:
          annualStep === 2 ? records("payments", true) : el("div", {}),
        metals: activeMetals(),
        fx: activeFx() ?? bundled,
        comparison,
        comparing: Boolean(
          model.annual?.started &&
          annualStep === 3 &&
          !comparison &&
          (attemptedAnnual !== epoch || worker),
        ),
        comparisonFailed: Boolean(
          model.annual?.started &&
          annualStep === 3 &&
          !comparison &&
          attemptedAnnual === epoch &&
          !worker,
        ),
        retryComparison: () => startCalculation("assisted"),
      }),
    );
    if (
      annualStep === 3 &&
      model.annual?.started &&
      !comparison &&
      !worker &&
      attemptedAnnual !== epoch
    ) {
      const current = epoch;
      queueMicrotask(() => {
        if (
          !advanced &&
          annualStep === 3 &&
          current === epoch &&
          !worker &&
          attemptedAnnual !== epoch
        )
          startCalculation("assisted");
      });
    }
  }
  const footer = el(
    "footer",
    { class: "shell foot" },
    el(
      "p",
      {},
      "Your session stays in this browser. Export a save before closing the page.",
    ),
    button(
      "Clear session",
      () => {
        if (
          !window.confirm(
            "Clear all information in this session? Exported files remain on your device.",
          )
        )
          return;
        update(initialModel());
        advanced = false;
        annualStep = 0;
        annualEdit = undefined;
        metals = undefined;
        step = 0;
        edit = undefined;
        csv = undefined;
        priceCsv = undefined;
        feedback("Session cleared.");
        render(true);
      },
      "text-button",
    ),
  );
  main.append(
    el(
      "div",
      { class: "mode-control" },
      button(
        advanced ? "Use annual estimate" : "Advanced calculation",
        () => {
          advanced = !advanced;
          if (!advanced && !model.annual)
            update({
              ...model,
              metalDataset: model.metalDataset ?? bundledMetals.version,
              annual: { ...defaultAnnual, rows: [], interruptions: [] },
            });
          edit = undefined;
          annualEdit = undefined;
          feedback("");
          render(true);
        },
        "text-button",
      ),
      advanced
        ? el(
            "small",
            {},
            "Detailed records and conditional mathematical bounds",
          )
        : null,
    ),
    nav,
    body,
  );
  root.append(top, main, footer);
  if (focus) {
    const heading = body.querySelector<HTMLElement>("h2");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus({ preventScroll: true });
    if (window.scrollY > nav.offsetTop) nav.scrollIntoView({ block: "start" });
  }
}

function goAnnual(position: number) {
  annualStep = position;
  annualEdit = undefined;
  edit = undefined;
  feedback("");
  render(true);
}

function marketPanel(ordinary = false) {
  const active = activeMetals();
  const input = el("input", {
    type: "file",
    accept: ".xlsx,.xml,.json",
    multiple: "",
    class: "visually-hidden",
    "aria-label": "Load metal data",
  });
  input.addEventListener("change", async () => {
    const revision = epoch;
    if (!input.files?.length || importing) return;
    importing = true;
    try {
      const active = await loadMetalFiles([...input.files]);
      if (epoch !== revision)
        throw new Error(
          "The session changed while loading. Select the files again.",
        );
      update({ ...model, metalDataset: active.version });
      metals = active;
      feedback("Historical metal data loaded.");
    } catch (issue) {
      feedback(validationMessage(issue), true);
    } finally {
      importing = false;
      render(false);
    }
  });
  const selection = select("annualNisab", model.policy.nisab, [
    ["lower", "Lower of gold and silver"],
    ["silver", "Silver"],
    ["gold", "Gold"],
  ]);
  selection.addEventListener("change", () => {
    update({ ...model, policy: { ...model.policy, nisab: selection.value } });
    render(false);
  });
  return el(
    "section",
    { class: "record-section market-panel" },
    ordinary ? el("h3", {}, "Historical Nisab") : el("h3", {}, "Metal data"),
    ordinary ? field("Monetary Nisab", selection) : null,
    active
      ? el(
          "p",
          { class: "muted" },
          active.source +
            " · " +
            (active.frequency === "monthly"
              ? "monthly averages for estimates"
              : "dated reference quotes") +
            " · " +
            active.observations[0][0] +
            " to " +
            active.observations.at(-1)![0] +
            " · " +
            active.observations.length.toLocaleString("en") +
            " records.",
        )
      : el(
          "p",
          { class: "muted" },
          "Choose a market dataset for automatic Nisab or enter your own dated prices.",
        ),
    active === bundledMetals
      ? el(
          "p",
          { class: "muted" },
          "Retrieved " +
            bundledMetals.metadata.retrieved +
            ". " +
            marketFreshness(bundledMetals.metadata.last),
        )
      : null,
    ordinary
      ? el(
          "p",
          { class: "muted" },
          "ECB exchange rates · latest available " +
            (activeFx() ?? bundled).metadata.last +
            " · retrieved " +
            (activeFx() ?? bundled).metadata.retrieved +
            ". " +
            marketFreshness(
              (activeFx() ?? bundled).metadata.last,
              activeFx() ?? bundled,
            ),
        )
      : null,
    model.metalDataset !== bundledMetals.version
      ? button("Use bundled daily prices", () => {
          update({ ...model, metalDataset: bundledMetals.version });
          feedback("Bundled daily metal prices are active.");
          render(false);
        })
      : null,
    el(
      "details",
      {},
      el("summary", {}, "Other price sources"),
      el(
        "div",
        { class: "actions" },
        link("Download World Bank monthly prices", PINK_FILE),
        button("Load metal data", () => input.click()),
        input,
        fxPicker(),
        model.metalDataset
          ? button(
              "Use manual quotes only",
              () => {
                update({ ...model, metalDataset: undefined });
                feedback("Manual price records are active.");
                render(false);
              },
              "text-button",
            )
          : null,
      ),
      link(
        "Public dataset refresh history",
        "https://github.com/waelbenazzeddine/missed-zakat-calculator/actions/workflows/market-data.yml",
      ),
      el(
        "p",
        {},
        "Monthly prices are estimates for the month of the assessment. Use a dated quote if savings were close to Nisab. Load official CBAR daily XML files together, or a separately prepared market JSON file.",
      ),
      el(
        "p",
        {},
        link(
          "National Bank of Ukraine · open data and license",
          bundledMetals.metadata.catalog,
        ),
        " · ",
        link("World Bank Pink Sheet", PINK_PAGE),
        " · ",
        link("Central Bank of Azerbaijan", CBAR_PAGE),
      ),
    ),
    ordinary ? records("prices", true) : null,
  );
}

function marketFreshness(latest: string, fx?: FxDataset) {
  const today = localDate();
  const age = ordinal(today) - ordinal(latest);
  if (age <= 0) return "The latest reference date is available.";
  if (age > 10)
    return "Recent coverage is stale. Historical observations remain usable.";
  const weekday = new Date(today + "T00:00:00Z").getUTCDay();
  if (fx && (weekday === 0 || weekday === 6 || fx.closures.includes(today)))
    return "Today is a market closure for this series.";
  return age <= (fx ? 4 : 1)
    ? "The latest release may still be pending."
    : "Recent reference dates are missing from this snapshot.";
}

function fxPicker() {
  const input = el("input", {
    type: "file",
    accept: ".json",
    "aria-label": "Load original ECB snapshot",
    class: "visually-hidden",
  });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file || importing) return;
    importing = true;
    const revision = epoch;
    try {
      const restored = await readFxFile(file);
      if (revision !== epoch)
        throw new Error("The session changed while loading the snapshot.");
      if (restored.metadata.version !== model.dataset)
        throw new Error("Choose the exact ECB version recorded in this save.");
      archivedFx = restored;
      update(model);
      feedback("Original ECB snapshot restored.");
    } catch (issue) {
      feedback(validationMessage(issue), true);
    } finally {
      importing = false;
      render(false);
    }
  });
  return el(
    "span",
    { class: "file-control" },
    button("Load original ECB snapshot", () => input.click()),
    input,
  );
}

function start(title: string, description: string) {
  return el(
    "section",
    { class: "stage" },
    el("h2", {}, title),
    el("p", { class: "intro" }, description),
  );
}

function actions(next: number, label: string) {
  return el(
    "div",
    { class: "actions continuation" },
    step > 0 ? button("Back", () => navigate(step - 1)) : null,
    button(label, () => navigate(next), "primary"),
  );
}

function period() {
  const section = start(
    "Set your calculation period",
    "Choose the historical dates and the policy that applies to your wealth.",
  );
  const form = el("form", {
    class: "settings",
    "aria-label": "Calculation settings",
  });
  const warnings = el("p", { role: "alert", class: "error" });
  const { policy } = model;
  const shift =
    policy.offsets.length > 1 ? "alternatives" : String(policy.offsets[0]);
  const advanced = el(
    "details",
    {},
    el("summary", {}, "Calendar, debt and continuity assumptions"),
    el(
      "div",
      { class: "fields two" },
      field(
        "Within-day Hawl interruptions",
        select("basis", policy.basis, [
          ["conservative", "Allow gaps in unconfirmed continuity"],
          ["daily", "Assume end-of-day continuity"],
        ]),
      ),
      field(
        "Tabular Hijri convention",
        select("offset", shift, [
          ["0", "Civil tabular"],
          ["-2", "Civil tabular −2 days"],
          ["-1", "Civil tabular −1 day"],
          ["1", "Civil tabular +1 day"],
          ["2", "Civil tabular +2 days"],
          ["alternatives", "Compare tabular offsets −2 to +2"],
        ]),
      ),
      field(
        "USD exchange-rate convention",
        select("fx", policy.fx, [
          ["exact", "Use the dated ECB observation"],
          [
            "closure-reference",
            "Allow a recent reference on documented closures",
          ],
        ]),
      ),
    ),
    el(
      "p",
      { class: "muted" },
      "The calculation uses one lunar year, 2.5% and continuous eligibility. It makes no deduction for unpaid debt. The civil tabular calendar can differ from a local moon-sighting calendar.",
    ),
    toggle(
      "independent",
      "I have confirmed that any separate wealth pools can be assessed independently",
      policy.independent,
    ),
  );
  form.append(
    el(
      "div",
      { class: "fields three" },
      field("First date", valueInput("first", model.period.from, "date", true)),
      field(
        "Reference date",
        valueInput("last", model.period.to, "date", true),
      ),
      field(
        "Monetary Nisab",
        select("nisab", model.policy.nisab, [
          ["lower", "Lower of gold and silver"],
          ["gold", "Gold · 85 g pure"],
          ["silver", "Silver · 595 g pure"],
        ]),
      ),
    ),
    el(
      "p",
      { class: "context" },
      "Gold and silver bullion can be tracked in pure grams when independently assessed. Wealth owned before puberty can be included.",
    ),
    advanced,
    warnings,
    el(
      "div",
      { class: "actions continuation" },
      el("button", { type: "submit", class: "primary" }, "Save and continue"),
    ),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const get = (key: string) => String(data.get(key));
    try {
      update({
        ...model,
        annual: model.annual?.started
          ? {
              ...model.annual,
              reviewPeriod: model.annual.reviewPeriod ?? model.period,
            }
          : model.annual,
        period: { from: get("first"), to: get("last") },
        policy: {
          ...policy,
          nisab: get("nisab"),
          basis: get("basis"),
          offsets:
            get("offset") === "alternatives"
              ? [-2, -1, 0, 1, 2]
              : [Number(get("offset"))],
          fx: get("fx"),
          independent: data.has("independent"),
        },
      });
      navigate(1);
    } catch (issue) {
      warnings.textContent = validationMessage(issue);
    }
  });
  section.append(
    form,
    records("pools"),
    el(
      "aside",
      { class: "callout" },
      el("h3", {}, "Policy sources"),
      el(
        "p",
        {},
        "The lower-threshold ruling and gold- and silver-based views differ. The software policy is awaiting independent scholarly review.",
      ),
      el(
        "div",
        { class: "links" },
        link(
          "Ibn Baz on monetary Nisab",
          "https://binbaz.org.sa/fatwas/5774/%D9%85%D9%82%D8%AF%D8%A7%D8%B1-%D9%86%D8%B5%D8%A7%D8%A8-%D8%A7%D9%84%D8%B9%D9%85%D9%84%D8%A9-%D8%A7%D9%84%D9%88%D8%B1%D9%82%D9%8A%D8%A9",
        ),
        link(
          "Islamweb on the threshold conventions",
          "https://www.islamweb.net/en/fatwa/86321/",
        ),
        link(
          "US Naval Observatory calendar",
          "https://aa.usno.navy.mil/data/islamic_observances",
        ),
      ),
    ),
  );
  return section;
}

function records(key: RowKey, collapsed = false) {
  const [title, singular] = names[key];
  const items = model[key];
  const body = el("div", { class: "records-body" });
  if (!items.length)
    body.append(
      el("p", { class: "empty" }, "No " + title.toLowerCase() + " entered."),
    );
  else {
    const pageSize = 25;
    const page = Math.min(
      recordPages[key] ?? 0,
      Math.ceil(items.length / pageSize) - 1,
    );
    const visible = items.slice(page * pageSize, (page + 1) * pageSize);
    body.append(
      el(
        "ul",
        { class: "records" },
        ...visible.map((row) => {
          const [title, detail] = rowSummary(key, row, model);
          const modify = button(
            "Edit",
            () => {
              edit = { key, id: row.id };
              render(false);
              document
                .querySelector<HTMLElement>(".editor input, .editor select")
                ?.focus();
            },
            "text-button",
          );
          modify.setAttribute("aria-label", "Edit " + singular + " " + title);
          const remove = button(
            "Delete",
            () => {
              try {
                update({
                  ...model,
                  [key]: items.filter((item) => item.id !== row.id),
                });
                edit = undefined;
                feedback("Record deleted.");
              } catch (issue) {
                feedback(validationMessage(issue), true);
              }
              render(false);
            },
            "text-button",
          );
          remove.setAttribute("aria-label", "Delete " + singular + " " + title);
          return el(
            "li",
            {},
            el(
              "div",
              {},
              el("strong", {}, title),
              detail ? el("small", {}, detail) : null,
            ),
            el("div", { class: "actions" }, modify, remove),
          );
        }),
      ),
    );
    if (visible.length < items.length) {
      const previous = button("Previous records", () => {
        recordPages[key] = page - 1;
        render(false);
      });
      const next = button("More records", () => {
        recordPages[key] = page + 1;
        render(false);
      });
      previous.disabled = page === 0;
      next.disabled = (page + 1) * pageSize >= items.length;
      body.append(
        el(
          "div",
          { class: "actions paging" },
          previous,
          el(
            "span",
            { class: "muted" },
            page * pageSize +
              1 +
              "–" +
              Math.min((page + 1) * pageSize, items.length) +
              " of " +
              items.length,
          ),
          next,
        ),
      );
    }
  }
  if (edit?.key === key) {
    const record = edit;
    body.append(
      editor(
        key,
        model,
        record.id,
        (row) => {
          const rows = record.id
            ? items.map((item) => (item.id === record.id ? row : item))
            : [...items, row];
          update({ ...model, [key]: rows });
          edit = undefined;
          feedback("Saved " + singular + ".");
          render(false);
        },
        () => {
          edit = undefined;
          render(false);
        },
      ),
    );
  } else {
    body.append(
      button("Add " + singular, () => {
        edit = { key, id: null };
        render(false);
        document
          .querySelector<HTMLElement>(".editor input, .editor select")
          ?.focus();
      }),
    );
  }
  if (!collapsed)
    return el(
      "section",
      { class: "record-section" },
      el("h3", {}, title),
      body,
    );
  const container = el(
    "details",
    { class: "record-section" },
    el("summary", {}, title + (items.length ? " (" + items.length + ")" : "")),
    body,
  );
  container.open = edit?.key === key || items.length > 0;
  return container;
}

function wealth() {
  const section = start(
    "Record what you know",
    "Add dated amounts and use a period limit only when it applies throughout the stated dates.",
  );
  section.append(
    records("observations"),
    records("constraints"),
    records("continuity", true),
    records("events", true),
    records("flows", true),
    csvPanel(),
    actions(2, "Continue to payments and prices"),
  );
  return section;
}

function csvPanel() {
  const panel = el(
    "details",
    { class: "record-section" },
    el("summary", {}, "Import a transaction CSV"),
  );
  panel.append(
    el(
      "p",
      { class: "muted" },
      "Use comma-separated rows with ISO dates, signed EUR amounts and confirmed categories. Include both sides of any same-day internal transfer.",
    ),
    filePicker("csv", "Load transaction CSV"),
  );
  if (!csv) return panel;
  panel.open = true;
  const rows = csv;
  const choices = [
    ["", "Choose column"],
    ...rows[0].map((entry) => [entry, entry]),
  ] as [string, string][];
  const form = el(
    "form",
    { class: "editor" },
    el("h4", {}, "Column mapping"),
    el(
      "div",
      { class: "fields three" },
      field("Date column", select("date", "", choices)),
      field("Signed amount column", select("amount", "", choices)),
      field("Category column", select("category", "", choices)),
      field(
        "EUR wealth pool",
        select(
          "pool",
          model.pools[0].id,
          model.pools
            .filter((p) => p.unit === "EUR")
            .map((p) => [p.id, p.name]),
        ),
      ),
      field(
        "First transaction date",
        valueInput("from", civil(ordinal(model.period.from) + 1), "date", true),
      ),
      field(
        "Last transaction date",
        valueInput("to", model.period.to, "date", true),
      ),
      field(
        "Aggregate opening wealth at previous close",
        valueInput("opening", "", "text", true),
      ),
    ),
    toggle(
      "coverage",
      "These records cover all net changes in this pool for the selected dates",
      false,
    ),
  );
  const message = el("p", { role: "alert", class: "error" });
  form.append(
    message,
    el("button", { type: "submit", class: "primary" }, "Import movements"),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const get = (key: string) => String(data.get(key));
    try {
      if (!data.has("coverage"))
        throw new Error("Confirm complete coverage of the transaction period.");
      update(
        importTransactions(model, rows, {
          poolId: get("pool"),
          date: get("date"),
          amount: get("amount"),
          category: get("category"),
          from: get("from"),
          to: get("to"),
          opening: get("opening"),
        }),
      );
      csv = undefined;
      feedback("Transaction reconstruction imported.");
      render(false);
    } catch (issue) {
      message.textContent = validationMessage(issue);
    }
  });
  panel.append(form);
  return panel;
}

function paymentsAndPrices() {
  const section = start(
    "Record payments and prices",
    "Link payments to the relevant due dates and supply quotes or price ranges for historical metal valuations.",
  );
  const meta = (activeFx() ?? bundled).metadata;
  const complete = toggle(
    "completeLedger",
    "I have accounted for all payments that could apply, including any with uncertain dates or amounts",
    model.policy.paymentsComplete,
  );
  complete.querySelector("input")!.addEventListener("change", (event) => {
    update({
      ...model,
      policy: {
        ...model.policy,
        paymentsComplete: (event.currentTarget as HTMLInputElement).checked,
      },
    });
  });
  section.append(
    records("payments"),
    complete,
    marketPanel(),
    records("prices"),
    pricePanel(),
    el(
      "aside",
      { class: "callout" },
      el("h3", {}, "Bundled market data"),
      el(
        "p",
        {},
        "European Central Bank · " +
          meta.count.toLocaleString("en") +
          " business-day USD-per-EUR observations from " +
          meta.first +
          " through " +
          meta.last +
          ". Retrieved " +
          meta.retrieved +
          ".",
      ),
      el(
        "p",
        {},
        "Dated metal quotes apply to their effective date. Monthly averages are available in the annual estimate.",
      ),
      el("p", {}, marketFreshness(meta.last, activeFx() ?? bundled)),
      link(
        "ECB reference rates and publication rules",
        "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html",
      ),
    ),
    actions(3, "Review calculation"),
  );
  return section;
}

function pricePanel() {
  const panel = el(
    "details",
    { class: "record-section" },
    el("summary", {}, "Import a historical price CSV"),
  );
  panel.append(
    el(
      "p",
      { class: "muted" },
      "Use columns date, benchmark, and value. Enter gold and silver in EUR per pure gram or usd in USD per EUR. Import only dated observations.",
    ),
    filePicker("prices", "Load historical price CSV"),
  );
  if (!priceCsv) return panel;
  const rows = priceCsv;
  panel.open = true;
  const message = el("p", { role: "alert", class: "error" });
  const form = el(
    "form",
    { class: "editor", "aria-label": "Historical price CSV" },
    el(
      "div",
      { class: "fields two" },
      field("CSV price source", valueInput("source", "", "text", true)),
      field(
        "CSV retrieval date (optional)",
        valueInput("retrieved", "", "date"),
      ),
    ),
    message,
    el("button", { type: "submit", class: "primary" }, "Import dated prices"),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    try {
      update(
        importPrices(
          model,
          rows,
          String(data.get("source")),
          String(data.get("retrieved")) || undefined,
        ),
      );
      priceCsv = undefined;
      feedback("Historical prices imported.");
      render(false);
    } catch (issue) {
      message.textContent = validationMessage(issue);
    }
  });
  panel.append(form);
  return panel;
}

function results() {
  const stage = start(
    "Review your calculation",
    "Check the period, wealth evidence, and ledger before calculating.",
  );
  const summary = el(
    "dl",
    { class: "metrics" },
    el(
      "div",
      {},
      el("dt", {}, "Period"),
      el("dd", {}, model.period.from + " to " + model.period.to),
    ),
    el(
      "div",
      {},
      el("dt", {}, "Monetary Nisab"),
      el(
        "dd",
        {},
        model.policy.nisab === "lower"
          ? "Lower of gold and silver"
          : model.policy.nisab === "gold"
            ? "Gold"
            : "Silver",
      ),
    ),
    el(
      "div",
      {},
      el("dt", {}, "Wealth evidence"),
      el(
        "dd",
        {},
        model.observations.length +
          " observations · " +
          model.constraints.length +
          " period limits",
      ),
    ),
    el(
      "div",
      {},
      el("dt", {}, "Payment and price records"),
      el(
        "dd",
        {},
        model.payments.length +
          " payments · " +
          model.prices.length +
          " prices",
      ),
    ),
  );
  const calculateButton = button(
    worker ? "Calculating…" : "Calculate Zakat",
    () => startCalculation("advanced"),
    "primary",
  );
  calculateButton.disabled = Boolean(worker);
  stage.append(
    summary,
    el(
      "div",
      { class: "actions continuation" },
      button("Back", () => navigate(2)),
      calculateButton,
    ),
  );
  if (result) stage.append(printResults(result, model));
  return stage;
}

function startCalculation(mode: "advanced" | "assisted" = "advanced") {
  if (mode === "assisted") attemptedAnnual = epoch;
  try {
    const active = new CalculationWorker();
    worker = active;
    feedback("");
    const finish = (reply: WorkerReply) => {
      if (worker !== active) return;
      active.terminate();
      worker = undefined;
      if ("result" in reply) result = reply.result;
      else if ("comparison" in reply) comparison = reply.comparison;
      else feedback(reply.error, true);
      render(false);
      if ((advanced && step === 3) || (!advanced && annualStep === 3))
        document.querySelector<HTMLElement>(".result-state")?.focus();
    };
    active.onmessage = (event: MessageEvent<WorkerReply>) => finish(event.data);
    active.onerror = () =>
      finish({
        error: "The calculation worker could not start in this browser.",
      });
    active.postMessage({
      model,
      dataset: activeFx() ?? bundled,
      metals: activeMetals(),
      mode,
    } satisfies WorkerRequest);
  } catch (issue) {
    worker?.terminate();
    worker = undefined;
    feedback(validationMessage(issue), true);
  }
  render(false);
}

setTheme();
render(false);
