import { t } from "./i18n";
import "./style.css";
import "./taharri.css";
import identity from "./assets/identity/taharri-horizontal-reversed.svg?inline";
import favicon from "./assets/identity/favicon.svg?inline";
import {
  chooseLanguage,
  decimalInput,
  language,
  localDateLabel,
  localDecimal,
  setLanguage,
  tr,
  type Language,
} from "./i18n";
import CalculationWorker from "./calculation-worker?worker&inline";
import type { WorkerReply, WorkerRequest } from "./calculation-worker";
import { civil, ordinal } from "./calendar";
import { annualView } from "./annual-ui";
import { annualScope, currencyLocked } from "./annual";
import { importPrices, importTransactions, parseCsv } from "./csv";
import {
  button,
  el,
  field,
  formData,
  link,
  select,
  toggle,
  valueInput,
} from "./dom";
import { editor, names, rowSummary } from "./editors";
import { annualExchangeData, bundled, bundledMetals } from "./dataset";
import type { Result } from "./engine";
import type { Comparison } from "./scenarios";
import type { FxDataset, MetalDataset } from "./market";
import { readFxFile } from "./fx-files";
import { CBAR_PAGE, loadMetalFiles, PINK_FILE, PINK_PAGE } from "./metal-files";
import { printResults } from "./results";
import { calculationCurrency, saveSchema, type RowKey } from "./schema";
import {
  FILE_LIMIT,
  localDate,
  newSave,
  readSave,
  validationMessage,
} from "./storage";

const root = document.querySelector<HTMLElement>("#app")!;
document.head.append(
  el("link", { rel: "icon", type: "image/svg+xml", href: favicon }),
);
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
let archivedAnnualFx: FxDataset | undefined;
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
const annualFx = () => {
  const currency = model.annual?.currency;
  const version = model.annual?.currencyDataset;
  if (!currency || currency === "EUR" || currency === "USD") return undefined;
  const current = annualExchangeData[currency];
  return current.metadata.version === version
    ? current
    : archivedAnnualFx?.metadata.version === version
      ? archivedAnnualFx
      : undefined;
};
const currencyVersions = Object.fromEntries(
  Object.entries(annualExchangeData).map(([code, value]) => [
    code,
    value.metadata.version,
  ]),
);

function currencyControl() {
  const current = model.annual?.currency ?? "EUR";
  const control = select(
    "currency",
    current,
    calculationCurrency.options.map((code) => [code, code]),
  );
  control.disabled = currencyLocked(model);
  return el(
    "div",
    { class: "currency-field" },
    field(
      tr("Calculation currency", "Devise du calcul", "عملة الحساب"),
      control,
    ),
    control.disabled
      ? el(
          "small",
          {},
          tr(
            "Start a new calculation to change currency.",
            "Lancez un nouveau calcul pour changer de devise.",
            "ابدأ حسابًا جديدًا لتغيير العملة.",
          ),
        )
      : null,
    el(
      "details",
      { class: "inline-help" },
      el(
        "summary",
        {},
        tr("Currency coverage", "Couverture des devises", "تغطية العملات"),
      ),
      el(
        "p",
        {},
        tr(
          "EUR uses dated metal prices. Other supported currencies also need an ECB rate.",
          "L’EUR utilise les cours datés des métaux. Les autres devises prises en charge nécessitent aussi un taux de la BCE.",
          "يستخدم اليورو أسعار المعادن المؤرخة. وتحتاج العملات الأخرى المدعومة أيضًا إلى سعر صرف من البنك المركزي الأوروبي.",
        ),
      ),
      el(
        "ul",
        {},
        ...Object.entries({
          USD: activeFx() ?? bundled,
          ...annualExchangeData,
        }).map(([code, dataset]) =>
          el(
            "li",
            {},
            el("bdi", { dir: "ltr" }, code),
            " · ",
            localDateLabel(dataset.metadata.first),
            tr(" to ", " à ", " إلى "),
            localDateLabel(dataset.metadata.last),
          ),
        ),
      ),
      el(
        "p",
        {},
        tr(
          "SAR, AED and MAD have no validated bundled series.",
          "Aucune série intégrée validée pour le SAR, l’AED ou le MAD.",
          "لا تتوفّر سلاسل مضمّنة متحقَّق منها للريال السعودي أو الدرهم الإماراتي أو الدرهم المغربي.",
        ),
      ),
    ),
  );
}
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
const steps = () => [
  t("app.period_and_policy"),
  t("app.wealth_evidence"),
  t("app.payments_and_prices"),
  t("app.results"),
];
const theme = "missed-zakat-theme";

function readPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Optional preferences. */
  }
}

const languagePreference = "taharri-language";
function applyLanguage(next: Language) {
  setLanguage(next);
  document.documentElement.lang = next;
  document.documentElement.dir = next === "ar" ? "rtl" : "ltr";
  document.title =
    "Taharri · " +
    tr(
      "Missed Zakat Calculator",
      "Calculateur de rattrapage de la zakat",
      "حاسبة الزكاة عن السنوات الماضية",
    );
}

function changeLanguage(next: Language) {
  if (next === language()) return;
  const controls = 'input:not([type="file"]), select, textarea';
  const assetIndexes = [
    ...root.querySelectorAll<HTMLElement>("main .asset-list > [data-index]"),
  ].map((asset) => Number(asset.dataset.index));
  const drafts = [
    ...root
      .querySelector("main")!
      .querySelectorAll<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >(controls),
  ].map((control) => ({
    name: control.name,
    value:
      control instanceof HTMLInputElement && control.inputMode === "decimal"
        ? decimalInput(control.value)
        : control.value,
    checked: control instanceof HTMLInputElement && control.checked,
  }));
  const disclosed = [
    ...root.querySelectorAll<HTMLDetailsElement>("main details"),
  ].map((element) => element.open);
  const recalculate = advanced
    ? Boolean(result || worker)
    : Boolean(comparison || worker);
  if (recalculate && worker) {
    worker.terminate();
    worker = undefined;
  }
  applyLanguage(next);
  storePreference(languagePreference, next);
  feedback("");
  render(false);
  root
    .querySelector("main .asset-list")
    ?.dispatchEvent(
      new CustomEvent("restore-assets", { detail: assetIndexes }),
    );
  const elements = root
    .querySelector("main")!
    .querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >(controls);
  elements.forEach((element, index) => {
    const saved = drafts[index];
    if (!saved || saved.name !== element.name) return;
    const changed = element.value !== saved.value;
    element.value =
      element instanceof HTMLInputElement && element.inputMode === "decimal"
        ? localDecimal(saved.value)
        : saved.value;
    if (element instanceof HTMLInputElement && element.type === "checkbox")
      element.checked = saved.checked;
    if (changed && element instanceof HTMLSelectElement && element.form)
      element.dispatchEvent(new Event("change"));
  });
  root
    .querySelectorAll<HTMLDetailsElement>("main details")
    .forEach((element, index) => {
      if (index in disclosed) element.open = disclosed[index];
    });
  root
    .querySelector<HTMLElement>("#language-control")
    ?.focus({ preventScroll: true });
  if (recalculate && (advanced ? step === 3 : annualStep === 3))
    startCalculation(advanced ? "advanced" : "assisted", false);
}

let motionPaused = readPreference("taharri-motion") === "paused";
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
function syncMotion() {
  document.documentElement.toggleAttribute(
    "data-motion-paused",
    motionPaused || document.hidden,
  );
  const control = document.querySelector<HTMLButtonElement>("#motion-control");
  if (!control) return;
  control.disabled = reducedMotion.matches;
  const label = reducedMotion.matches
    ? t("app.reduced_motion_active")
    : motionPaused
      ? t("app.resume_motion")
      : t("app.pause_motion");
  control.setAttribute("aria-label", label);
  control.title = label;
  control.replaceChildren(
    headerIcon(motionPaused && !reducedMotion.matches ? "play" : "pause"),
  );
}

const iconPaths = {
  theme: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0v18m0-16 7 11m-7-7 5 8",
  pause: "M9 5v14m6-14v14",
  play: "m8 5 11 7-11 7Z",
};
function headerIcon(name: keyof typeof iconPaths) {
  const namespace = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(namespace, "svg");
  const path = document.createElementNS(namespace, "path");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("focusable", "false");
  path.setAttribute("d", iconPaths[name]);
  icon.append(path);
  return icon;
}

function iconLabel(control: HTMLButtonElement, label: string) {
  control.setAttribute("aria-label", label);
  control.title = label;
}
const mastObserver = new IntersectionObserver(([entry]) => {
  entry.target.toggleAttribute("data-in-view", entry.isIntersecting);
});
const scrollObserver = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const region = target.closest<HTMLElement>(".assessment-scroll");
    if (region)
      region.tabIndex = region.scrollWidth > region.clientWidth ? 0 : -1;
  }
});
reducedMotion.addEventListener("change", syncMotion);
document.addEventListener("visibilitychange", syncMotion);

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
  feedback(t("app.save_exported_store_it_privately_because_it"));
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
      throw new Error(t("app.file_must_be_smaller_than_mb"));
    const text = await file.text();
    if (revision !== epoch)
      throw new Error(t("app.the_session_changed_while_the_file_was"));
    if (kind === "json") {
      update(readSave(text));
      advanced = !model.annual;
      annualStep = model.annual?.started ? 1 : 0;
      annualEdit = undefined;
      step = 0;
      csv = undefined;
      priceCsv = undefined;
      edit = undefined;
      feedback(t("app.save_imported_review_the_evidence_and_policy"));
    } else if (kind === "csv") {
      csv = parseCsv(text);
      feedback(t("app.csv_loaded_map_the_columns_and_confirm"));
    } else {
      priceCsv = parseCsv(text);
      feedback(t("app.price_csv_loaded_enter_its_source_to"));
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
    tabindex: "-1",
    "aria-hidden": "true",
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
  const oldTop = root.querySelector<HTMLElement>(".masthead");
  if (!oldTop || oldTop.dataset.language !== language()) {
    const localeControl = select("language", language(), [
      ["en", "English"],
      ["fr", "Français"],
      ["ar", "العربية"],
    ]);
    localeControl.id = "language-control";
    localeControl.setAttribute("aria-label", tr("Language", "Langue", "اللغة"));
    localeControl.dir = "auto";
    [...localeControl.options].forEach((option) => {
      option.lang = option.value;
    });
    localeControl.addEventListener("change", () =>
      changeLanguage(localeControl.value as Language),
    );
    const top = el(
      "header",
      { class: "masthead", "data-language": language() },
      el(
        "div",
        { class: "shell mast-content" },
        el("img", {
          class: "identity",
          src: identity,
          width: "151",
          height: "35",
          alt: tr(t("app.taharri"), t("app.taharri"), "تحرّي"),
        }),
        el(
          "div",
          { class: "actions top-actions" },
          localeControl,
          button(
            dark ? t("app.light_theme") : t("app.dark_theme"),
            () => {
              dark = !dark;
              setTheme();
              const control =
                root.querySelector<HTMLButtonElement>("#theme-control");
              if (control)
                iconLabel(
                  control,
                  dark ? t("app.light_theme") : t("app.dark_theme"),
                );
              root
                .querySelectorAll(".timeline")
                .forEach((chart) =>
                  chart.dispatchEvent(new Event("theme-change")),
                );
            },
            "text-button",
          ),
          button(
            t("app.pause_motion"),
            () => {
              motionPaused = !motionPaused;
              storePreference(
                "taharri-motion",
                motionPaused ? "paused" : "playing",
              );
              syncMotion();
            },
            "text-button",
          ),
        ),
      ),
    );
    const [themeButton, motionButton] = top.querySelectorAll("button");
    themeButton.id = "theme-control";
    motionButton.id = "motion-control";
    iconLabel(themeButton, dark ? t("app.light_theme") : t("app.dark_theme"));
    themeButton.replaceChildren(headerIcon("theme"));
    if (oldTop) {
      mastObserver.unobserve(oldTop);
      oldTop.replaceWith(top);
      const skip = root.querySelector(".skip-link");
      if (skip)
        skip.textContent = tr(
          "Skip to calculator",
          "Aller au calculateur",
          "تخطَّ إلى الحاسبة",
        );
    } else
      root.append(
        el(
          "a",
          { class: "visually-hidden skip-link", href: "#main-content" },
          tr("Skip to calculator", "Aller au calculateur", "تخطَّ إلى الحاسبة"),
        ),
        top,
      );
    mastObserver.observe(top);
    syncMotion();
  }
  const main = el(
    "main",
    { class: "shell", id: "main-content", tabindex: "-1" },
    el(
      "section",
      { class: "heading" },
      el("h1", {}, t("app.missed_zakat_calculator")),
      el(
        "div",
        { class: "actions save-actions" },
        filePicker("json", t("app.import_save")),
        button(t("app.export_save"), download),
      ),
    ),
  );
  const nav = el("nav", {
    "aria-label": t("app.calculator_steps"),
    class: "steps",
  });
  const visibleSteps = advanced
    ? steps()
    : [t("app.period"), t("app.savings"), t("app.payments"), t("app.estimate")];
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
  const content = el("div", { class: "workspace-content" });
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
        el("h3", {}, t("app.original_exchange_rate_snapshot_unavailable")),
        el("p", {}, t("app.load_the_original_exchange_rate_snapshot_to")),
        fxPicker(),
        button(t("app.use_bundled_snapshot"), () => {
          update({ ...model, dataset: bundled.metadata.version });
          feedback(t("app.market_snapshot_updated_for_the_next_calculation"));
          render(false);
        }),
      ),
    );
  }
  const currency = model.annual?.currency;
  if (
    !advanced &&
    currency &&
    currency !== "EUR" &&
    currency !== "USD" &&
    !annualFx()
  ) {
    body.append(
      el(
        "aside",
        { class: "callout" },
        el(
          "h3",
          {},
          tr(
            "Saved currency data unavailable",
            "Taux de change enregistrés indisponibles",
            "أسعار الصرف المحفوظة غير متاحة",
          ),
        ),
        fxPicker(currency),
        button(t("app.use_bundled_snapshot"), () => {
          update({
            ...model,
            annual: {
              ...model.annual!,
              currencyDataset: currencyVersions[currency],
            },
          });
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
        el("h3", {}, t("app.review_legacy_save")),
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
        el("h3", {}, t("app.saved_metal_data_unavailable")),
        el("p", {}, t("app.load_the_same_market_file_to_reproduce")),
        marketPanel(),
      ),
    );
  if (advanced) {
    if (step === 0) content.append(period());
    if (step === 1) content.append(wealth());
    if (step === 2) content.append(paymentsAndPrices());
    if (step === 3) content.append(results());
  } else {
    content.append(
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
        exchange: annualFx(),
        currencyVersions,
        currencyControl: annualStep === 0 ? currencyControl() : null,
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
  const review = annualScope(model);
  const context =
    !advanced && model.annual?.started && annualStep !== 0
      ? el(
          "aside",
          { class: "review-context" },
          el("h2", {}, t("app.review_period")),
          el(
            "dl",
            {},
            el(
              "dt",
              {},
              tr("Calculation currency", "Devise du calcul", "عملة الحساب"),
            ),
            el(
              "dd",
              {},
              el("bdi", { dir: "ltr" }, review.annual?.currency ?? "EUR"),
            ),
            el("dt", {}, t("app.working_first_date")),
            el("dd", {}, el("bdi", {}, localDateLabel(review.period.from))),
            el("dt", {}, t("app.review_through")),
            el("dd", {}, el("bdi", {}, localDateLabel(review.period.to))),
            el("dt", {}, t("app.monetary_nisab")),
            el(
              "dd",
              {},
              {
                lower: t("app.lower_of_gold_and_silver"),
                gold: t("app.gold"),
                silver: t("app.silver"),
              }[review.policy.nisab],
            ),
          ),
        )
      : null;
  body.append(
    el(
      "div",
      { class: context ? "workgrid has-context" : "workgrid" },
      content,
      context,
    ),
  );
  const footer = el(
    "footer",
    { class: "shell foot" },
    el(
      "nav",
      { class: "links", "aria-label": t("app.resources") },
      link(
        t("app.methodology"),
        "https://github.com/waelbenazzeddine/missed-zakat-calculator/blob/main/docs/FIQH.md",
      ),
      link(
        t("app.financial_sources"),
        "https://github.com/waelbenazzeddine/missed-zakat-calculator/blob/main/data/SOURCES.md",
      ),
      link(
        t("app.github"),
        "https://github.com/waelbenazzeddine/missed-zakat-calculator",
      ),
    ),
    button(
      t("app.clear_session"),
      () => {
        if (
          !window.confirm(
            t("app.clear_all_information_in_this_session_exported"),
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
        feedback(t("app.session_cleared"));
        render(true);
      },
      "text-button",
    ),
  );
  const options = main.querySelector(".save-actions")!;
  options.append(
    el(
      "div",
      { class: "mode-control" },
      button(
        advanced ? t("app.use_annual_estimate") : t("app.advanced_calculation"),
        () => {
          if (
            !advanced &&
            model.annual?.currency &&
            model.annual.currency !== "EUR"
          ) {
            feedback(
              tr(
                "Advanced calculation uses EUR and physical-metal pools. Export this calculation before starting a separate session.",
                "Le calcul avancé utilise des patrimoines en EUR et en métaux physiques. Exportez ce calcul avant de lancer une session séparée.",
                "يستخدم الحساب المتقدّم أموالًا باليورو ومعادن مادية. صدّر هذا الحساب قبل بدء جلسة منفصلة.",
              ),
              true,
            );
            render(false);
            return;
          }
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
    ),
  );
  main.append(nav, body);
  const previous = root.querySelector("main");
  if (previous) {
    previous
      .querySelectorAll(".assessment-scroll, .assessment-table")
      .forEach((item) => scrollObserver.unobserve(item));
    previous.replaceWith(main);
    root.querySelector("footer")?.replaceWith(footer);
  } else root.append(main, footer);
  main
    .querySelectorAll(".assessment-scroll, .assessment-table")
    .forEach((item) => scrollObserver.observe(item));
  if (focus) {
    const heading = content.querySelector<HTMLElement>("h2");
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
    tabindex: "-1",
    "aria-hidden": "true",
    "aria-label": t("app.load_metal_data"),
  });
  input.addEventListener("change", async () => {
    const revision = epoch;
    if (!input.files?.length || importing) return;
    importing = true;
    try {
      const active = await loadMetalFiles([...input.files]);
      if (epoch !== revision)
        throw new Error(t("app.the_session_changed_while_loading_select_the"));
      update({ ...model, metalDataset: active.version });
      metals = active;
      feedback(t("app.historical_metal_data_loaded"));
    } catch (issue) {
      feedback(validationMessage(issue), true);
    } finally {
      importing = false;
      render(false);
    }
  });
  const selection = select("annualNisab", model.policy.nisab, [
    ["lower", t("app.lower_of_gold_and_silver")],
    ["silver", t("app.silver")],
    ["gold", t("app.gold")],
  ]);
  selection.addEventListener("change", () => {
    update({ ...model, policy: { ...model.policy, nisab: selection.value } });
    render(false);
  });
  return el(
    "section",
    { class: "record-section market-panel" },
    ordinary
      ? el("h3", {}, t("app.historical_nisab"))
      : el("h3", {}, t("app.metal_data")),
    ordinary ? field(t("app.monetary_nisab"), selection) : null,
    active
      ? el(
          "p",
          { class: "muted" },
          active.source +
            " · " +
            (active.frequency === "monthly"
              ? t("app.monthly_averages_for_estimates")
              : t("app.dated_reference_quotes")) +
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
          t("app.choose_market_dataset_for_automatic_nisab_or"),
        ),
    active === bundledMetals
      ? el(
          "p",
          { class: "muted" },
          t(
            "app.retrieved",
            bundledMetals.metadata.retrieved,
            marketFreshness(bundledMetals.metadata.last),
          ),
        )
      : null,
    ordinary
      ? el(
          "p",
          { class: "muted" },
          t(
            "app.ecb_exchange_rates_latest_available_retrieved",
            (activeFx() ?? bundled).metadata.last,
            (activeFx() ?? bundled).metadata.retrieved,
            marketFreshness(
              (activeFx() ?? bundled).metadata.last,
              activeFx() ?? bundled,
            ),
          ),
        )
      : null,
    model.metalDataset !== bundledMetals.version
      ? button(t("app.use_bundled_daily_prices"), () => {
          update({ ...model, metalDataset: bundledMetals.version });
          feedback(t("app.bundled_daily_metal_prices_are_active"));
          render(false);
        })
      : null,
    el(
      "details",
      {},
      el("summary", {}, t("app.other_price_sources")),
      el(
        "div",
        { class: "actions" },
        link(t("app.download_world_bank_monthly_prices"), PINK_FILE),
        button(t("app.load_metal_data"), () => input.click()),
        input,
        fxPicker(),
        model.metalDataset
          ? button(
              t("app.use_manual_quotes_only"),
              () => {
                update({ ...model, metalDataset: undefined });
                feedback(t("app.manual_price_records_are_active"));
                render(false);
              },
              "text-button",
            )
          : null,
      ),
      link(
        t("app.public_dataset_refresh_history"),
        "https://github.com/waelbenazzeddine/missed-zakat-calculator/actions/workflows/market-data.yml",
      ),
      el("p", {}, t("app.monthly_prices_are_estimates_for_the_month")),
      el(
        "p",
        {},
        link(
          t("app.national_bank_of_ukraine_open_data_and"),
          bundledMetals.metadata.catalog,
        ),
        " · ",
        link(t("app.world_bank_pink_sheet"), PINK_PAGE),
        " · ",
        link(t("app.central_bank_of_azerbaijan"), CBAR_PAGE),
      ),
    ),
    ordinary ? records("prices", true) : null,
  );
}

function marketFreshness(latest: string, fx?: FxDataset) {
  const today = localDate();
  const age = ordinal(today) - ordinal(latest);
  if (age <= 0) return t("app.the_latest_reference_date_is_available");
  if (age > 10)
    return t("app.recent_coverage_is_stale_historical_observations_remain");
  const weekday = new Date(today + "T00:00:00Z").getUTCDay();
  if (fx && (weekday === 0 || weekday === 6 || fx.closures.includes(today)))
    return t("app.today_is_market_closure_for_this_series");
  return age <= (fx ? 4 : 1)
    ? t("app.the_latest_release_may_still_be_pending")
    : t("app.recent_reference_dates_are_missing_from_this");
}

function fxPicker(currency: "USD" | "GBP" | "CAD" | "CHF" = "USD") {
  const input = el("input", {
    type: "file",
    accept: ".json",
    "aria-label": t("app.load_original_ecb_snapshot"),
    class: "visually-hidden",
    tabindex: "-1",
    "aria-hidden": "true",
  });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file || importing) return;
    importing = true;
    const revision = epoch;
    try {
      const restored = await readFxFile(file, currency);
      if (revision !== epoch)
        throw new Error(
          t("app.the_session_changed_while_loading_the_snapshot"),
        );
      if (
        restored.metadata.version !==
        (currency === "USD" ? model.dataset : model.annual?.currencyDataset)
      )
        throw new Error(t("app.choose_the_exact_ecb_version_recorded_in"));
      if (currency === "USD") archivedFx = restored;
      else archivedAnnualFx = restored;
      update(model);
      feedback(t("app.original_ecb_snapshot_restored"));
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
    button(t("app.load_original_ecb_snapshot"), () => input.click()),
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
    step > 0 ? button(t("app.back"), () => navigate(step - 1)) : null,
    button(label, () => navigate(next), "primary"),
  );
}

function period() {
  const section = start(
    t("app.set_your_calculation_period"),
    t("app.choose_the_historical_dates_and_the_policy"),
  );
  const form = el("form", {
    class: "settings",
    "aria-label": t("app.calculation_settings"),
  });
  const warnings = el("p", { role: "alert", class: "error" });
  const { policy } = model;
  const shift =
    policy.offsets.length > 1 ? "alternatives" : String(policy.offsets[0]);
  const advanced = el(
    "details",
    {},
    el("summary", {}, t("app.calendar_debt_and_continuity_assumptions")),
    el(
      "div",
      { class: "fields two" },
      field(
        t("app.within_day_hawl_interruptions"),
        select("basis", policy.basis, [
          ["conservative", t("app.allow_gaps_in_unconfirmed_continuity")],
          ["daily", t("app.assume_end_of_day_continuity")],
        ]),
      ),
      field(
        t("app.tabular_hijri_convention"),
        select("offset", shift, [
          ["0", t("app.civil_tabular")],
          ["-2", t("app.civil_tabular_days")],
          ["-1", t("app.civil_tabular_day")],
          ["1", t("app.civil_tabular_day_2")],
          ["2", t("app.civil_tabular_days_2")],
          ["alternatives", t("app.compare_tabular_offsets_to")],
        ]),
      ),
      field(
        t("app.usd_exchange_rate_convention"),
        select("fx", policy.fx, [
          ["exact", t("app.use_the_dated_ecb_observation")],
          [
            "closure-reference",
            t("app.allow_recent_reference_on_documented_closures"),
          ],
        ]),
      ),
    ),
    el(
      "p",
      { class: "muted" },
      t("app.the_calculation_uses_one_lunar_year_and"),
    ),
    toggle(
      "independent",
      t("app.have_confirmed_that_any_separate_wealth_pools"),
      policy.independent,
    ),
  );
  form.append(
    el(
      "div",
      { class: "fields three" },
      field(
        t("app.first_date"),
        valueInput("first", model.period.from, "date", true),
      ),
      field(
        t("app.reference_date"),
        valueInput("last", model.period.to, "date", true),
      ),
      field(
        t("app.monetary_nisab"),
        select("nisab", model.policy.nisab, [
          ["lower", t("app.lower_of_gold_and_silver")],
          ["gold", t("app.gold_pure")],
          ["silver", t("app.silver_pure")],
        ]),
      ),
    ),
    el(
      "p",
      { class: "context" },
      t("app.gold_and_silver_bullion_can_be_tracked"),
    ),
    advanced,
    warnings,
    el(
      "div",
      { class: "actions continuation" },
      el(
        "button",
        { type: "submit", class: "primary" },
        t("app.save_and_continue"),
      ),
    ),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = formData(form);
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
      el("h3", {}, t("app.policy_sources")),
      el("p", {}, t("app.the_lower_threshold_ruling_and_gold_and")),
      el(
        "div",
        { class: "links" },
        link(
          t("app.ibn_baz_on_monetary_nisab"),
          "https://binbaz.org.sa/fatwas/5774/%D9%85%D9%82%D8%AF%D8%A7%D8%B1-%D9%86%D8%B5%D8%A7%D8%A8-%D8%A7%D9%84%D8%B9%D9%85%D9%84%D8%A9-%D8%A7%D9%84%D9%88%D8%B1%D9%82%D9%8A%D8%A9",
        ),
        link(
          t("app.islamweb_on_the_threshold_conventions"),
          "https://www.islamweb.net/en/fatwa/86321/",
        ),
        link(
          t("app.us_naval_observatory_calendar"),
          "https://aa.usno.navy.mil/data/islamic_observances",
        ),
      ),
    ),
  );
  return section;
}

function records(key: RowKey, collapsed = false) {
  const [title, singular] = names()[key];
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
            t("app.edit"),
            () => {
              edit = { key, id: row.id };
              render(false);
              document
                .querySelector<HTMLElement>(".editor input, .editor select")
                ?.focus();
            },
            "text-button",
          );
          modify.setAttribute("aria-label", t("app.edit_2", singular, title));
          const remove = button(
            t("app.delete"),
            () => {
              try {
                update({
                  ...model,
                  [key]: items.filter((item) => item.id !== row.id),
                });
                edit = undefined;
                feedback(t("app.record_deleted"));
              } catch (issue) {
                feedback(validationMessage(issue), true);
              }
              render(false);
            },
            "text-button",
          );
          remove.setAttribute("aria-label", t("app.delete_2", singular, title));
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
      const previous = button(t("app.previous_records"), () => {
        recordPages[key] = page - 1;
        render(false);
      });
      const next = button(t("app.more_records"), () => {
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
          feedback(t("app.saved", singular));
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
      button(t("app.add", singular), () => {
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
    t("app.record_what_you_know"),
    t("app.add_dated_amounts_and_use_period_limit"),
  );
  section.append(
    records("observations"),
    records("constraints"),
    records("continuity", true),
    records("events", true),
    records("flows", true),
    csvPanel(),
    actions(2, t("app.continue_to_payments_and_prices")),
  );
  return section;
}

function csvPanel() {
  const panel = el(
    "details",
    { class: "record-section" },
    el("summary", {}, t("app.import_transaction_csv")),
  );
  panel.append(
    el(
      "p",
      { class: "muted" },
      t("app.use_comma_separated_rows_with_iso_dates"),
    ),
    filePicker("csv", t("app.load_transaction_csv")),
  );
  if (!csv) return panel;
  panel.open = true;
  const rows = csv;
  const choices = [
    ["", t("app.choose_column")],
    ...rows[0].map((entry) => [entry, entry]),
  ] as [string, string][];
  const form = el(
    "form",
    { class: "editor" },
    el("h4", {}, t("app.column_mapping")),
    el(
      "div",
      { class: "fields three" },
      field(t("app.date_column"), select("date", "", choices)),
      field(t("app.signed_amount_column"), select("amount", "", choices)),
      field(t("app.category_column"), select("category", "", choices)),
      field(
        t("app.eur_wealth_pool"),
        select(
          "pool",
          model.pools[0].id,
          model.pools
            .filter((p) => p.unit === "EUR")
            .map((p) => [p.id, p.name]),
        ),
      ),
      field(
        t("app.first_transaction_date"),
        valueInput("from", civil(ordinal(model.period.from) + 1), "date", true),
      ),
      field(
        t("app.last_transaction_date"),
        valueInput("to", model.period.to, "date", true),
      ),
      field(
        t("app.aggregate_opening_wealth_at_previous_close"),
        valueInput("opening", "", "text", true),
      ),
    ),
    toggle("coverage", t("app.these_records_cover_all_net_changes_in"), false),
  );
  const message = el("p", { role: "alert", class: "error" });
  form.append(
    message,
    el(
      "button",
      { type: "submit", class: "primary" },
      t("app.import_movements"),
    ),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = formData(form);
    const get = (key: string) => String(data.get(key));
    try {
      if (!data.has("coverage"))
        throw new Error(
          t("app.confirm_complete_coverage_of_the_transaction_period"),
        );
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
      feedback(t("app.transaction_reconstruction_imported"));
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
    t("app.record_payments_and_prices"),
    t("app.link_payments_to_the_relevant_due_dates"),
  );
  const meta = (activeFx() ?? bundled).metadata;
  const complete = toggle(
    "completeLedger",
    t("app.have_accounted_for_all_payments_that_could"),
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
      el("h3", {}, t("app.bundled_market_data")),
      el(
        "p",
        {},
        t(
          "app.european_central_bank_business_day_usd_per",
          meta.count.toLocaleString("en"),
          meta.first,
          meta.last,
          meta.retrieved,
        ),
      ),
      el("p", {}, t("app.dated_metal_quotes_apply_to_their_effective")),
      el("p", {}, marketFreshness(meta.last, activeFx() ?? bundled)),
      link(
        t("app.ecb_reference_rates_and_publication_rules"),
        "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html",
      ),
    ),
    actions(3, t("app.review_calculation")),
  );
  return section;
}

function pricePanel() {
  const panel = el(
    "details",
    { class: "record-section" },
    el("summary", {}, t("app.import_historical_price_csv")),
  );
  panel.append(
    el(
      "p",
      { class: "muted" },
      t("app.use_columns_date_benchmark_and_value_enter"),
    ),
    filePicker("prices", t("app.load_historical_price_csv")),
  );
  if (!priceCsv) return panel;
  const rows = priceCsv;
  panel.open = true;
  const message = el("p", { role: "alert", class: "error" });
  const form = el(
    "form",
    { class: "editor", "aria-label": t("app.historical_price_csv") },
    el(
      "div",
      { class: "fields two" },
      field(t("app.csv_price_source"), valueInput("source", "", "text", true)),
      field(
        t("app.csv_retrieval_date_optional"),
        valueInput("retrieved", "", "date"),
      ),
    ),
    message,
    el(
      "button",
      { type: "submit", class: "primary" },
      t("app.import_dated_prices"),
    ),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = formData(form);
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
      feedback(t("app.historical_prices_imported"));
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
    t("app.review_your_calculation"),
    t("app.check_the_period_wealth_evidence_and_ledger"),
  );
  const summary = el(
    "dl",
    { class: "metrics" },
    el(
      "div",
      {},
      el("dt", {}, t("app.period")),
      el("dd", {}, model.period.from + " to " + model.period.to),
    ),
    el(
      "div",
      {},
      el("dt", {}, t("app.monetary_nisab")),
      el(
        "dd",
        {},
        model.policy.nisab === "lower"
          ? t("app.lower_of_gold_and_silver")
          : model.policy.nisab === "gold"
            ? t("app.gold")
            : t("app.silver"),
      ),
    ),
    el(
      "div",
      {},
      el("dt", {}, t("app.wealth_evidence")),
      el(
        "dd",
        {},
        t(
          "app.observations_period_limits",
          model.observations.length,
          model.constraints.length,
        ),
      ),
    ),
    el(
      "div",
      {},
      el("dt", {}, t("app.payment_and_price_records")),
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
    worker ? t("app.calculating") : t("app.calculate_zakat"),
    () => startCalculation("advanced"),
    "primary",
  );
  calculateButton.disabled = Boolean(worker);
  stage.append(
    summary,
    el(
      "div",
      { class: "actions continuation" },
      button(t("app.back"), () => navigate(2)),
      calculateButton,
    ),
  );
  if (result) stage.append(printResults(result, model));
  return stage;
}

function startCalculation(
  mode: "advanced" | "assisted" = "advanced",
  focusResult = true,
) {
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
      if (
        focusResult &&
        ((advanced && step === 3) || (!advanced && annualStep === 3))
      )
        document.querySelector<HTMLElement>(".result-state")?.focus();
    };
    active.onmessage = (event: MessageEvent<WorkerReply>) => finish(event.data);
    active.onerror = () =>
      finish({
        error: t("app.the_calculation_worker_could_not_start_in"),
      });
    active.postMessage({
      model,
      dataset: activeFx() ?? bundled,
      metals: activeMetals(),
      mode,
      exchange: annualFx(),
      language: language(),
    } satisfies WorkerRequest);
  } catch (issue) {
    worker?.terminate();
    worker = undefined;
    feedback(validationMessage(issue), true);
  }
  render(false);
}

const savedLanguage = readPreference(languagePreference);
applyLanguage(
  chooseLanguage(savedLanguage ? [savedLanguage] : navigator.languages),
);
setTheme();
render(false);
