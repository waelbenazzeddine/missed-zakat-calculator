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

export const statusLabel: Record<Result["status"], string> = {
  exact: "Exact within the selected policy",
  bounded: "Conditional interval",
  conditional: "Conditional interval · feasibility unproven",
  unbounded: "No finite upper bound established",
  insufficient: "Insufficient evidence",
  infeasible: "Conflicting evidence",
  unresolved: "Classification or policy unresolved",
};

function show(range: Band, unit: string, scale: bigint = COST_SCALE): string {
  const decimals = unit === "EUR" ? 2 : 3;
  const exact = range.lo === range.hi;
  const lower = displayAmount(
    range.lo,
    scale,
    exact ? exactPlaces(range.lo, scale, decimals) : decimals,
  );
  if (exact) return lower + " " + unit;
  if (range.hi === null) return lower + " " + unit + " or more";
  return (
    lower + " to " + displayAmount(range.hi, scale, decimals, true) + " " + unit
  );
}

export function printResults(result: Result, model: Save) {
  const unitName = (unit: string) =>
    unit === "EUR" ? "EUR" : "g fine " + unit;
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
          model.period.from + " through " + model.period.to,
        ),
        el("h2", { id: "report-heading" }, "Outstanding Zakat"),
      ),
      button("Print report", () => window.print(), "secondary print-button"),
    ),
    el(
      "p",
      { class: "result-state", "data-state": result.status, tabindex: "-1" },
      statusLabel[result.status],
    ),
    el(
      "p",
      { class: "muted" },
      "Continuous Hawl · tabular civil Hijri · " +
        (model.policy.nisab === "lower"
          ? "lower of gold and silver"
          : model.policy.nisab) +
        " monetary Nisab · no unpaid debt deduction",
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
          "Guaranteed lower",
          displayAmount(
            totals.outstanding.lo,
            COST_SCALE,
            pool.unit === "EUR" ? 2 : 3,
          ) +
            " " +
            unit,
        ),
        metric(
          "Guaranteed upper",
          totals.outstanding.hi === null
            ? "Unavailable"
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
          "Assessment range across histories",
          show(totals.assessed, unit),
        ),
        metric(
          "Payment credit range across histories",
          show(totals.credited, unit),
        ),
      ),
    );
    if (result.status !== "exact")
      summary.append(
        el(
          "p",
          { class: "muted" },
          "Assessment, credit and outstanding endpoints can come from different histories. The outstanding range is calculated separately.",
        ),
      );
    if (settlementEur)
      summary.append(
        el(
          "p",
          { class: "muted" },
          "Reference-date EUR equivalent of outstanding metal quantity · " +
            show(settlementEur, "EUR") +
            ". " +
            settlementProvenance?.join("; "),
        ),
      );
    else if (settlementProvenance)
      summary.append(
        el(
          "p",
          { class: "muted" },
          settlementProvenance.join("; ") + ". Obligation remains in grams.",
        ),
      );
    section.append(summary);
  }
  if (result.pools.length)
    section.append(
      el(
        "p",
        { class: "muted" },
        "The interval encloses results allowed by the model. Its endpoints may be outer limits. A missing finite ceiling leaves the upper amount unresolved.",
      ),
    );
  if (result.issues.length)
    section.append(
      el(
        "aside",
        { class: "callout" },
        el("h3", {}, "Evidence and assumptions"),
        el("ul", {}, ...result.issues.map((message) => el("li", {}, message))),
        el(
          "p",
          {},
          "A documented wealth ceiling, historical price range, or confirmed Hawl date can narrow a result.",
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
        el("h3", {}, "Payments recorded"),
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
                  : "Date unknown",
                show(band(entry.value), unitName(entry.unit), SCALE),
                entry.kind,
                entry.due ? "linked to " + entry.due : "",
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
  const title = el("h3", {}, "Anniversary audit · " + result.pool.name);
  let page = 0;
  const pageSize = 25;
  function showPage() {
    content.replaceChildren();
    if (!result.audit.length) {
      content.append(
        el(
          "p",
          { class: "muted" },
          "No assessment is possible in the selected period under this evidence and policy.",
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
          ? el("small", {}, "At assessment · " + show(row.historicalEur, "EUR"))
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
                ? "Confirmed by modeled histories"
                : "Potential Hawl completion",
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
            el("small", {}, "Eligible unpaid debt deduction · zero"),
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
              ? el("small", {}, "Unapplied excess · " + show(row.excess, unit))
              : null,
          ),
          el("td", {}, show(row.outstanding, unit)),
        ),
      );
    }
    const table = el(
      "table",
      {},
      el(
        "caption",
        {},
        "2.5% rate per completed lunar year. Values on possible dates are conditional on assessment taking place.",
      ),
      el(
        "thead",
        {},
        el(
          "tr",
          {},
          ...[
            "Gregorian and Hijri",
            "Net wealth and evidence",
            "Nisab and provenance",
            "Assessed",
            "Allocated",
            "Outstanding",
          ].map((header) => el("th", { scope: "col" }, header)),
        ),
      ),
      body,
    );
    content.append(table);
    if (result.audit.length > pageSize) {
      const previous = button("Previous dates", () => {
        page--;
        showPage();
      });
      const next = button("More dates", () => {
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
          row.certain ? "Hawl completed" : "Possible Hawl completion",
          "Wealth " + show(row.evidence.wealth, unit, SCALE),
          row.evidence.method.join(", "),
          row.evidence.assets.join(", "),
          "Unpaid debt deduction 0",
          "Nisab " + show(row.evidence.threshold.band, unit, SCALE),
          [...row.evidence.threshold.provenance, ...row.evidence.sources].join(
            ", ",
          ),
          "Assessed " + show(row.assessed, unit),
          "Allocated " + show(row.credited, unit),
          "Outstanding " + show(row.outstanding, unit),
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
        point(entry.date, band(entry.total), "point", "Wealth observation"),
      ),
    ...scope(model.constraints).map((entry) =>
      point(
        entry.from,
        band(entry.total),
        "window",
        "Period-wide constraint",
        SCALE,
        entry.to,
      ),
    ),
    ...result.audit.flatMap((entry) => [
      point(
        entry.date,
        entry.evidence.wealth,
        "event",
        entry.certain ? "Hawl completed" : "Possible anniversary",
      ),
      ...(!entry.evidence.threshold.missing &&
      entry.evidence.threshold.band.hi !== null
        ? [point(entry.date, entry.evidence.threshold.band, "nisab", "Nisab")]
        : []),
    ]),
    ...scope(model.payments)
      .filter((entry) => entry.from && entry.unit === pool.unit)
      .map((entry) =>
        point(
          entry.from!,
          band(entry.value),
          "payment",
          "Recorded " + entry.kind,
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
          "Cumulative assessment",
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
      el("h3", {}, "Evidence timeline · " + pool.name),
      el(
        "p",
        { class: "muted" },
        result.unknownWealth +
          " days without a documented ceiling. Blank spans have no plotted evidence.",
      ),
    ),
  );
  if (!visible.length) {
    figure.append(
      el("p", { class: "muted" }, "Enter wealth evidence to plot this period."),
    );
    return figure;
  }
  const canvas = el("canvas", {
    role: "img",
    "aria-label": "Chronological evidence and Hawl events",
    width: "960",
    height: "250",
  });
  const colors: Record<PlotPoint["kind"], string> = {
    point: "#00856c",
    window: "#65a68f",
    nisab: "#be7826",
    event: "#7f64ad",
    payment: "#237eaa",
    cumulative: "#a9516c",
  };
  const ctx = canvas.getContext("2d");
  const mode = select("plotMode", "all", [
    ["all", "All evidence"],
    ["point", "Observations"],
    ["window", "Wealth limits"],
    ["nisab", "Nisab"],
    ["event", "Hawl events"],
    ["payment", "Payments"],
    ["cumulative", "Cumulative assessed"],
  ]);
  const label = el("output", { class: "plot-value", "aria-live": "polite" });
  const scrub = el("input", {
    type: "range",
    min: "0",
    max: String(visible.length - 1),
    value: "0",
    "aria-label": "Explore chart observations",
  });
  const left = 73,
    right = 938,
    top = 18,
    bottom = 216;
  const start = ordinal(model.period.from),
    end = ordinal(model.period.to);
  const x = (date: string) =>
    left +
    ((Math.max(start, Math.min(end, ordinal(date))) - start) * (right - left)) /
      Math.max(1, end - start);
  const filtered = () =>
    visible.filter(
      (entry) => mode.value === "all" || entry.kind === mode.value,
    );
  const formatter = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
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
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = "13px system-ui";
    ctx.fillStyle = ink;
    for (let i = 0; i <= 4; i++) {
      const height = y((peak * i) / 4);
      ctx.strokeStyle = line;
      ctx.beginPath();
      ctx.moveTo(left, height);
      ctx.lineTo(right, height);
      ctx.stroke();
      ctx.fillText(
        new Intl.NumberFormat("en", { notation: "compact" }).format(
          (peak * i) / 4,
        ),
        5,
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
          startX,
          high,
          Math.max(2, endX - startX),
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
          selected.date,
          selected.label,
          formatter.format(selected.lower) +
            (selected.upper === null
              ? " or more"
              : selected.upper === selected.lower
                ? ""
                : " to " + formatter.format(selected.upper)),
        ].join(" · ")
      : "No evidence of this type.";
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
  figure.append(field("Chart series", mode), canvas, scrub, label);
  requestAnimationFrame(paint);
  figure.addEventListener("theme-change", paint);
  return figure;
}
