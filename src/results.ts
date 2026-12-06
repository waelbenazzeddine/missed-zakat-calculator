import {
  isolate,
  language,
  localDateLabel,
  localDecimal,
  money,
  t,
  tr,
} from "./i18n";
import { civil, ordinal } from "./calendar";
import { button, el, field, select } from "./dom";
import type { PoolResult, Result } from "./engine";
import type { Save } from "./schema";
import {
  add,
  band,
  COST_SCALE,
  displayAmount,
  exactPlaces,
  SCALE,
  ZERO,
  type Band,
} from "./quantity";

export const statusLabel = (): Record<Result["status"], string> => ({
  exact: t("results.exact_within_the_selected_policy"),
  bounded: t("results.conditional_interval"),
  conditional: t("results.conditional_interval_feasibility_unproven"),
  unbounded: t("results.no_finite_upper_bound_established"),
  insufficient: t("results.insufficient_evidence"),
  infeasible: t("results.conflicting_evidence"),
  unresolved: t("results.classification_or_policy_unresolved"),
});

function show(range: Band, unit: string, scale: bigint = COST_SCALE): string {
  const decimals = unit === "EUR" ? 2 : 3;
  const exact = range.lo === range.hi;
  const lower = displayAmount(
    range.lo,
    scale,
    exact ? exactPlaces(range.lo, scale, decimals) : decimals,
  );
  if (exact) return money(lower, unit, false);
  if (range.hi === null)
    return t(
      "results.or_more",
      isolate(localDecimal(lower.replaceAll(",", ""), true)),
      isolate(unit),
    );
  const upper = displayAmount(range.hi, scale, decimals, true);
  return (
    isolate(
      language() === "en"
        ? lower
        : localDecimal(lower.replaceAll(",", ""), true),
    ) +
    tr(" to ", " à ", " إلى ") +
    money(upper, unit, false)
  );
}

export function printResults(result: Result, model: Save) {
  const unitName = (unit: string) =>
    unit === "EUR"
      ? "EUR"
      : unit === "gold"
        ? tr("g fine gold", "g d’or fin", "غرام ذهب خالص")
        : tr("g fine silver", "g d’argent fin", "غرام فضة خالصة");
  const section = el(
    "section",
    { class: "report", "aria-labelledby": "report-heading" },
    el(
      "div",
      { class: "section-heading" },
      el(
        "div",
        {},
        el(
          "p",
          { class: "eyebrow" },
          localDateLabel(model.period.from) +
            tr(" through ", " au ", " إلى ") +
            localDateLabel(model.period.to),
        ),
        el("h2", { id: "report-heading" }, t("results.outstanding_zakat")),
      ),
      button(
        t("annual-ui.print_report"),
        () => window.print(),
        "secondary print-button",
      ),
    ),
    el(
      "p",
      { class: "result-state", "data-state": result.status, tabindex: "-1" },
      statusLabel()[result.status],
    ),
    el(
      "p",
      { class: "muted" },
      t(
        "results.continuous_hawl_tabular_civil_hijri_monetary_nisab",
        model.policy.nisab === "lower"
          ? "lower of gold and silver"
          : model.policy.nisab,
      ),
    ),
  );
  for (const {
    pool,
    totals,
    settlementEur,
    settlementProvenance,
  } of result.pools) {
    const unit = unitName(pool.unit);
    const summary = el(
      "section",
      { class: "result-summary" },
      el("h3", {}, pool.name),
      el("p", { class: "total" }, show(totals.outstanding, unit)),
      el(
        "dl",
        { class: "metrics" },
        metric(
          t("results.guaranteed_lower"),
          displayAmount(
            totals.outstanding.lo,
            COST_SCALE,
            pool.unit === "EUR" ? 2 : 3,
          ) +
            " " +
            unit,
        ),
        metric(
          t("results.guaranteed_upper"),
          totals.outstanding.hi === null
            ? t("results.unavailable")
            : displayAmount(
                totals.outstanding.hi,
                COST_SCALE,
                pool.unit === "EUR" ? 2 : 3,
                true,
              ) +
                " " +
                unit,
        ),
        metric(
          t("results.assessment_range_across_histories"),
          show(totals.assessed, unit),
        ),
        metric(
          t("results.payment_credit_range_across_histories"),
          show(totals.credited, unit),
        ),
      ),
    );
    if (result.status !== "exact")
      summary.append(
        el(
          "p",
          { class: "muted" },
          t("results.assessment_credit_and_outstanding_endpoints_can_come"),
        ),
      );
    if (settlementEur)
      summary.append(
        el(
          "p",
          { class: "muted" },
          t(
            "results.reference_date_eur_equivalent_of_outstanding_metal",
            show(settlementEur, "EUR"),
            settlementProvenance?.join("; "),
          ),
        ),
      );
    else if (settlementProvenance)
      summary.append(
        el(
          "p",
          { class: "muted" },
          t(
            "results.obligation_remains_in_grams",
            settlementProvenance.join("; "),
          ),
        ),
      );
    section.append(summary);
  }
  if (result.pools.length)
    section.append(
      el(
        "p",
        { class: "muted" },
        t("results.the_interval_encloses_results_allowed_by_the"),
      ),
    );
  if (result.issues.length)
    section.append(
      el(
        "aside",
        { class: "callout" },
        el("h3", {}, t("results.evidence_and_assumptions")),
        el("ul", {}, ...result.issues.map((message) => el("li", {}, message))),
        el(
          "p",
          {},
          t("results.documented_wealth_ceiling_historical_price_range_or"),
        ),
      ),
    );
  if (model.payments.length) {
    const rows = [...model.payments].sort((a, b) =>
      (a.from ?? "").localeCompare(b.from ?? ""),
    );
    section.append(
      el(
        "section",
        { class: "ledger-report" },
        el("h3", {}, t("results.payments_recorded")),
        el(
          "ul",
          {},
          ...rows.map((entry) =>
            el(
              "li",
              {},
              [
                entry.from
                  ? entry.from === entry.to
                    ? entry.from
                    : entry.from + " to " + entry.to
                  : t("editors.date_unknown"),
                show(band(entry.value), unitName(entry.unit), SCALE),
                entry.kind,
                entry.due ? t("results.linked_to", entry.due) : "",
                entry.note,
              ]
                .filter(Boolean)
                .join(" · "),
            ),
          ),
        ),
      ),
    );
  }
  for (const pool of result.pools)
    section.append(timeline(pool, model), audits(pool));
  return section;
}

function metric(title: string, value: string) {
  return el("div", {}, el("dt", {}, title), el("dd", {}, value));
}

function audits(result: PoolResult) {
  const unit =
    result.pool.unit === "EUR" ? "EUR" : "g fine " + result.pool.unit;
  const content = el("div", { class: "table-wrap" });
  const title = el("h3", {}, t("results.anniversary_audit", result.pool.name));
  let page = 0;
  const pageSize = 25;
  function showPage() {
    content.replaceChildren();
    if (!result.audit.length) {
      content.append(
        el(
          "p",
          { class: "muted" },
          t("results.no_assessment_is_possible_in_the_selected"),
        ),
      );
      return;
    }
    const body = el("tbody");
    for (const row of result.audit.slice(
      page * pageSize,
      (page + 1) * pageSize,
    )) {
      const assessment = el(
        "td",
        {},
        show(row.assessed, unit),
        row.historicalEur
          ? el(
              "small",
              {},
              t("results.at_assessment", show(row.historicalEur, "EUR")),
            )
          : null,
        row.historicalProvenance
          ? el("small", {}, row.historicalProvenance.join(" · "))
          : null,
      );
      body.append(
        el(
          "tr",
          {},
          el(
            "th",
            { scope: "row" },
            row.date,
            el("small", {}, row.hijri.join(" / ")),
            el(
              "small",
              {},
              row.certain
                ? t("results.confirmed_by_modeled_histories")
                : t("results.potential_hawl_completion"),
            ),
          ),
          el(
            "td",
            {},
            show(row.evidence.wealth, unit, SCALE),
            el(
              "small",
              {},
              row.evidence.method.join(" · ") || "No wealth observation",
            ),
            ...row.evidence.assets.map((asset) => el("small", {}, asset)),
            el("small", {}, t("results.eligible_unpaid_debt_deduction_zero")),
          ),
          el(
            "td",
            {},
            show(row.evidence.threshold.band, unit, SCALE),
            el(
              "small",
              {},
              [
                ...row.evidence.threshold.provenance,
                ...row.evidence.sources,
              ].join(" · "),
            ),
          ),
          assessment,
          el(
            "td",
            {},
            show(row.credited, unit),
            el("small", {}, row.paymentSources.join(" · ")),
            row.excess.hi !== 0n
              ? el(
                  "small",
                  {},
                  t("results.unapplied_excess", show(row.excess, unit)),
                )
              : null,
          ),
          el("td", {}, show(row.outstanding, unit)),
        ),
      );
    }
    const table = el(
      "table",
      {},
      el("caption", {}, t("results.rate_per_completed_lunar_year_values_on")),
      el(
        "thead",
        {},
        el(
          "tr",
          {},
          ...[
            t("results.gregorian_and_hijri"),
            t("results.net_wealth_and_evidence"),
            t("results.nisab_and_provenance"),
            t("results.assessed"),
            t("results.allocated"),
            t("assistant-ui.outstanding"),
          ].map((header) => el("th", { scope: "col" }, header)),
        ),
      ),
      body,
    );
    content.append(table);
    if (result.audit.length > pageSize) {
      const previous = button(t("results.previous_dates"), () => {
        page--;
        showPage();
      });
      const next = button(t("results.more_dates"), () => {
        page++;
        showPage();
      });
      previous.disabled = page === 0;
      next.disabled = (page + 1) * pageSize >= result.audit.length;
      content.append(
        el(
          "div",
          { class: "actions paging" },
          previous,
          el(
            "span",
            {},
            page * pageSize +
              1 +
              "–" +
              Math.min((page + 1) * pageSize, result.audit.length) +
              " of " +
              result.audit.length,
          ),
          next,
        ),
      );
    }
  }
  showPage();
  const forPrint = el(
    "ol",
    { class: "print-audit" },
    ...result.audit.map((row) =>
      el(
        "li",
        {},
        [
          row.date + " · " + row.hijri.join(" / "),
          row.certain
            ? t("results.hawl_completed")
            : t("results.possible_hawl_completion"),
          t("results.wealth", show(row.evidence.wealth, unit, SCALE)),
          row.evidence.method.join(", "),
          row.evidence.assets.join(", "),
          t("results.unpaid_debt_deduction"),
          t("results.nisab", show(row.evidence.threshold.band, unit, SCALE)),
          [...row.evidence.threshold.provenance, ...row.evidence.sources].join(
            ", ",
          ),
          t("results.assessed_2", show(row.assessed, unit)),
          t("results.allocated_2", show(row.credited, unit)),
          t("results.outstanding", show(row.outstanding, unit)),
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    ),
  );
  return el("section", { class: "audit" }, title, content, forPrint);
}

type PlotPoint = {
  date: string;
  topDate?: string;
  lower: number;
  upper: number | null;
  label: string;
  kind: "point" | "window" | "nisab" | "event" | "payment" | "cumulative";
};
function timeline(result: PoolResult, model: Save) {
  const pool = result.pool;
  const scope = <T extends { poolId: string }>(rows: T[]) =>
    rows.filter((entry) => entry.poolId === pool.id);
  const number = (value: bigint, scale: bigint) =>
    Number(value) / Number(scale);
  const point = (
    date: string,
    value: Band,
    kind: PlotPoint["kind"],
    label: string,
    scale = SCALE,
    topDate?: string,
  ): PlotPoint => ({
    date,
    topDate,
    lower: number(value.lo, scale),
    upper: value.hi === null ? null : number(value.hi, scale),
    label,
    kind,
  });
  const points: PlotPoint[] = [
    ...scope(model.observations)
      .filter((entry) => entry.total.min !== "0" || entry.total.max !== null)
      .map((entry) =>
        point(
          entry.date,
          band(entry.total),
          "point",
          t("results.wealth_observation"),
        ),
      ),
    ...scope(model.constraints).map((entry) =>
      point(
        entry.from,
        band(entry.total),
        "window",
        t("results.period_wide_constraint"),
        SCALE,
        entry.to,
      ),
    ),
    ...result.audit.flatMap((entry) => [
      point(
        entry.date,
        entry.evidence.wealth,
        "event",
        entry.certain
          ? t("results.hawl_completed")
          : t("results.possible_anniversary"),
      ),
      ...(!entry.evidence.threshold.missing &&
      entry.evidence.threshold.band.hi !== null
        ? [
            point(
              entry.date,
              entry.evidence.threshold.band,
              "nisab",
              t("results.nisab_2"),
            ),
          ]
        : []),
    ]),
    ...scope(model.payments)
      .filter((entry) => entry.from && entry.unit === pool.unit)
      .map((entry) =>
        point(
          entry.from!,
          band(entry.value),
          "payment",
          t("results.recorded", entry.kind),
          SCALE,
          entry.to !== entry.from ? entry.to : undefined,
        ),
      ),
  ];
  if (
    result.audit.every(
      (entry) => entry.certain && entry.assessed.lo === entry.assessed.hi,
    )
  ) {
    let cumulative = ZERO;
    for (const entry of result.audit) {
      cumulative = add(cumulative, entry.assessed);
      points.push(
        point(
          entry.date,
          cumulative,
          "cumulative",
          t("results.cumulative_assessment"),
          COST_SCALE,
        ),
      );
    }
  }
  const visible = points
    .filter(
      ({ date, topDate }) =>
        (topDate ?? date) >= model.period.from && date <= model.period.to,
    )
    .sort(
      (a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind),
    );
  const figure = el(
    "figure",
    { class: "timeline" },
    el(
      "figcaption",
      {},
      el("h3", {}, t("results.evidence_timeline", pool.name)),
      el(
        "p",
        { class: "muted" },
        t(
          "results.days_without_documented_ceiling_blank_spans_have",
          result.unknownWealth,
        ),
      ),
    ),
  );
  if (!visible.length) {
    figure.append(
      el(
        "p",
        { class: "muted" },
        t("results.enter_wealth_evidence_to_plot_this_period"),
      ),
    );
    return figure;
  }
  const canvas = el("canvas", {
    role: "img",
    "aria-label": t("results.chronological_evidence_and_hawl_events"),
    width: "960",
    height: "250",
  });
  const ctx = canvas.getContext("2d");
  const mode = select("plotMode", "all", [
    ["all", t("results.all_evidence")],
    ["point", t("results.observations")],
    ["window", t("results.wealth_limits")],
    ["nisab", t("results.nisab_2")],
    ["event", t("results.hawl_events")],
    ["payment", t("app.payments")],
    ["cumulative", t("results.cumulative_assessed")],
  ]);
  const label = el("output", { class: "plot-value", "aria-live": "polite" });
  const scrub = el("input", {
    type: "range",
    min: "0",
    max: String(visible.length - 1),
    value: "0",
    "aria-label": t("results.explore_chart_observations"),
  });
  const rtl = language() === "ar";
  const left = rtl ? 22 : 73,
    right = rtl ? 887 : 938,
    top = 18,
    bottom = 216;
  const start = ordinal(model.period.from),
    end = ordinal(model.period.to);
  const x = (date: string) => {
    const distance =
      ((Math.max(start, Math.min(end, ordinal(date))) - start) *
        (right - left)) /
      Math.max(1, end - start);
    return rtl ? right - distance : left + distance;
  };
  const filtered = () =>
    visible.filter(
      (entry) => mode.value === "all" || entry.kind === mode.value,
    );
  const numberLocale = rtl ? "ar-u-nu-arab" : language();
  const formatter = new Intl.NumberFormat(numberLocale, {
    maximumFractionDigits: 2,
  });
  const axis = new Intl.NumberFormat(numberLocale, { notation: "compact" });
  function paint() {
    if (!ctx) return;
    const series = filtered();
    const selected = series[Number(scrub.value)];
    const peak = series.reduce(
      (max, entry) => Math.max(max, entry.lower, entry.upper ?? 0),
      1,
    );
    const y = (value: number) => bottom - (value * (bottom - top)) / peak;
    const palette = getComputedStyle(document.documentElement);
    const ink = palette.getPropertyValue("--muted").trim();
    const line = palette.getPropertyValue("--line").trim();
    const accent = palette.getPropertyValue("--accent").trim();
    const brown = palette.getPropertyValue("--chart-warm").trim();
    const colors: Record<PlotPoint["kind"], string> = {
      point: accent,
      window: ink,
      nisab: brown,
      event: accent,
      payment: brown,
      cumulative: ink,
    };
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = rtl ? '13px "IBM Plex Sans Arabic", Inter' : "13px Inter";
    ctx.fillStyle = ink;
    for (let i = 0; i <= 4; i++) {
      const height = y((peak * i) / 4);
      ctx.strokeStyle = line;
      ctx.beginPath();
      ctx.moveTo(left, height);
      ctx.lineTo(right, height);
      ctx.stroke();
      ctx.fillText(
        axis.format((peak * i) / 4),
        rtl ? right + 8 : 5,
        height + 4,
      );
    }
    for (let i = 0; i <= (end === start ? 0 : 4); i++) {
      const labelDate = civil(Math.round(start + ((end - start) * i) / 4));
      ctx.fillText(
        labelDate,
        Math.max(left - 32, Math.min(right - 73, x(labelDate) - 30)),
        bottom + 21,
      );
    }
    for (const item of series) {
      const startX = x(item.date);
      const endX = item.topDate ? x(item.topDate) : startX;
      const color = colors[item.kind];
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      const high = item.upper === null ? top : y(item.upper);
      const low = y(item.lower);
      ctx.globalAlpha = item.kind === "window" ? 0.18 : 0.82;
      if (item.topDate)
        ctx.fillRect(
          Math.min(startX, endX),
          high,
          Math.max(2, Math.abs(endX - startX)),
          Math.max(2, low - high),
        );
      else {
        ctx.beginPath();
        ctx.moveTo(startX, high);
        ctx.lineTo(startX, low);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(startX, low, item === selected ? 5 : 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    label.value = selected
      ? [
          localDateLabel(selected.date),
          selected.label,
          formatter.format(selected.lower) +
            (selected.upper === null
              ? t("results.or_more_2")
              : selected.upper === selected.lower
                ? ""
                : tr(" to ", " à ", " إلى ") +
                  formatter.format(selected.upper)),
        ].join(" · ")
      : t("results.no_evidence_of_this_type");
  }
  function update() {
    const series = filtered();
    scrub.max = String(Math.max(0, series.length - 1));
    scrub.value = "0";
    scrub.disabled = series.length < 2;
    paint();
  }
  mode.addEventListener("change", update);
  scrub.addEventListener("input", paint);
  canvas.addEventListener("pointerdown", (event) => {
    const target = (event.offsetX * canvas.width) / canvas.clientWidth;
    const series = filtered();
    if (!series.length) return;
    let closest = 0;
    for (let index = 1; index < series.length; index++)
      if (
        Math.abs(x(series[index].date) - target) <
        Math.abs(x(series[closest].date) - target)
      )
        closest = index;
    scrub.value = String(closest);
    paint();
  });
  figure.append(field(t("results.chart_series"), mode), canvas, scrub, label);
  requestAnimationFrame(paint);
  figure.addEventListener("theme-change", paint);
  return figure;
}
