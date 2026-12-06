import { content, sample, screens } from "./content.js";
import { markGraphic, monograms, wordmarks } from "./lettering.js";

const number = (value) => `<bdi dir="ltr">${value}</bdi>`;
const amount = (value, copy) =>
  `<span class="p-money">${number(value)} <span>${copy.currency}</span></span>`;

const readout = (label, value) => `
  <label class="p-field">
    <span>${label}</span>
    <input dir="ltr" class="p-numeric" value="${value}" readonly />
  </label>`;

function renderTable(first, second, rows) {
  return `<table class="p-table">
    <thead><tr><th scope="col">${first}</th><th scope="col">${second}</th></tr></thead>
    <tbody>${rows
      .map(
        ([label, value, detail]) => `
      <tr><th scope="row">${label}${detail ? `<small>${detail}</small>` : ""}</th><td>${value}</td></tr>`,
      )
      .join("")}
    </tbody>
  </table>`;
}

function reportTotal(copy) {
  return `<div class="p-total">
    <p class="p-total-label">${copy.estimateTitle}</p>
    <p class="p-amount">${amount(sample.total, copy)}</p>
    <dl class="p-range">
      <dt>${copy.estimatedScenarios}</dt>
      <dd>${amount(sample.range[0], copy)} ${copy.to} ${amount(sample.range[1], copy)}</dd>
    </dl>
    <p class="p-help">${copy.rangeHelp}</p>
  </div>`;
}

function contextAside(screen, copy) {
  if (screen === "estimate") return reportTotal(copy);
  if (screen === "payments") {
    return `<dl class="p-context"><dt>${copy.nisab}</dt><dd>${copy.lowerNisab}</dd></dl>`;
  }
  return `<dl class="p-context">
    <dt>${copy.working}</dt><dd>${number(sample.working)}</dd>
    <dt>${copy.through}</dt><dd>${number(sample.through)}</dd>
  </dl>`;
}

const screenContent = {
  period(copy) {
    return `<p class="p-intro">${copy.periodHelp}</p>
      <div class="p-fields">
        ${readout(copy.first, sample.first)}
        ${readout(copy.through, sample.through)}
        ${readout(copy.preferred, sample.working)}
        <div class="p-field"><span>${copy.schedule}</span><p class="p-text-readout">${copy.anniversary}</p></div>
      </div>`;
  },
  savings(copy) {
    return `<p class="p-intro">${copy.savingsHelp}</p>
      ${renderTable(copy.dueDate, copy.savings, [
        [
          number(sample.dates[0]),
          amount(sample.balances[0], copy),
          copy.estimateBasis,
        ],
        [
          number(sample.dates[1]),
          amount(sample.balances[1], copy),
          copy.exactBasis,
        ],
      ])}
      <details class="p-details">
        <summary>${copy.reconstruct}</summary>
        <h4>${copy.memory}</h4>
        ${renderTable(copy.dueDate, copy.savings, [
          [number(sample.working), amount("8,000.00", copy)],
          [number(sample.dates[1]), amount(sample.balances[1], copy)],
        ])}
      </details>`;
  },
  payments(copy) {
    return `<p class="p-intro">${copy.paymentsHelp}</p>
      <div class="p-fields">
        ${readout(copy.cutoff, sample.through)}
        ${readout(copy.datePaid, sample.paymentMonth)}
        ${readout(copy.amountPaid, sample.payment[0])}
        ${readout(copy.upperPayment, sample.payment[1])}
      </div>`;
  },
  estimate(copy) {
    return `<h4 class="p-table-title">${copy.calculation}</h4>
      ${renderTable(copy.dueDate, copy.dueAmount, [
        [
          number(sample.dates[0]),
          amount(sample.due[0], copy),
          copy.estimateBasis,
        ],
        [number(sample.dates[1]), amount(sample.due[1], copy), copy.exactBasis],
      ])}
      <details class="p-details">
        <summary>${copy.compare}</summary>
        ${renderTable(copy.scenario, copy.dueAmount, [
          [copy.low, amount(sample.range[0], copy)],
          [copy.central, amount(sample.total, copy)],
          [copy.high, amount(sample.range[1], copy)],
        ])}
      </details>`;
  },
};

export function renderPreview(frame, options) {
  const { locale, screen, layout, wordmark, monogram, headerTreatment } =
    options;
  const copy = content[locale];
  const active = screens.indexOf(screen);
  const latin = wordmarks.find(({ id }) => id === wordmark);
  const arabic = monograms.find(({ id }) => id === monogram);
  const gradient = headerTreatment !== "solid";
  const animatedHeader = gradient && headerTreatment !== "light";
  const split = layout === "split";
  const results = screen === "estimate";

  frame.lang = locale;
  frame.dir = locale === "ar" ? "rtl" : "ltr";
  frame.innerHTML = `
    <div class="p-app" data-layout="${layout}" data-screen="${screen}">
      <header class="p-brandbar${gradient ? ` gradient gradient-${headerTreatment}` : ""}" ${animatedHeader ? "data-motion" : ""}>
        <div class="p-brand">
          ${arabic ? markGraphic(arabic, "monogram") : ""}
          ${latin ? `<span class="p-wordmark" role="img" aria-label="taharri" lang="en" dir="ltr">${markGraphic(latin, "wordmark")}</span>` : `<span class="p-brand-text">${copy.brand}</span>`}
        </div>
        <p class="p-brand-context">${copy.app}</p>
      </header>
      <div class="p-workspace">
        <nav class="p-steps" aria-label="${copy.steps}">
          ${screens
            .map(
              (name, i) => `
            <button type="button" class="p-step" data-screen-link="${name}" ${i === active ? 'aria-current="step"' : ""}><span>${copy.labels[i]}</span></button>`,
            )
            .join("")}
        </nav>
        <div class="p-body">
          <h3 class="p-title" tabindex="-1">${copy.titles[active]}</h3>
          ${!split && results ? reportTotal(copy) : ""}
          ${layout === "rail" && !results ? contextAside(screen, copy) : ""}
          <div class="p-content">
            ${split ? `<aside class="p-aside">${contextAside(screen, copy)}</aside>` : ""}
            <div class="p-main">
              ${screenContent[screen](copy)}
              <div class="p-actions">
                ${active > 0 ? `<button type="button" class="p-back" data-screen-link="${screens[active - 1]}">${copy.back}</button>` : ""}
                ${active < screens.length - 1 ? `<button type="button" class="p-next" data-screen-link="${screens[active + 1]}">${copy.next[active]}</button>` : ""}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`;
}
