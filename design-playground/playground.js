import { markGraphic, monograms, wordmarks } from "./lettering.js";
import { renderPreview } from "./preview.js";

const byId = (id) => document.getElementById(id);
const wordmarkControl = byId("wordmark");
const monogramControl = byId("monogram");
const screenControl = byId("screen");
const deviceControl = byId("device");
const deck = byId("preview-deck");
const frames = [...deck.querySelectorAll("[data-preview]")];

const palette = [
  ["ink", "Ink"],
  ["midnight", "Midnight blue"],
  ["slate", "Slate blue"],
  ["brown", "Warm brown"],
  ["ivory", "Ivory"],
  ["stone", "Stone"],
  ["secondary", "Secondary text"],
];

for (const [token, name] of palette) {
  const swatch = document.createElement("div");
  swatch.className = "swatch";
  swatch.style.setProperty("--swatch", `var(--${token})`);
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(`--${token}`)
    .trim();
  swatch.innerHTML = `<dt>${name}</dt><dd>${value.toUpperCase()}</dd>`;
  byId("swatches").append(swatch);
}

const motionControl = byId("toggle-motion");
const reduction = matchMedia("(prefers-reduced-motion: reduce)");
let motionPaused = false;

function updateMotion() {
  document.documentElement.toggleAttribute(
    "data-motion-paused",
    motionPaused || reduction.matches || document.hidden,
  );
  motionControl.disabled = reduction.matches;
  motionControl.textContent = reduction.matches
    ? "Reduced motion active"
    : motionPaused
      ? "Resume motion"
      : "Pause motion";
}

const observer = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    target.toggleAttribute("data-in-view", isIntersecting);
  }
});

document
  .querySelectorAll("[data-motion]")
  .forEach((surface) => observer.observe(surface));
document.addEventListener("visibilitychange", updateMotion);
reduction.addEventListener("change", updateMotion);
motionControl.addEventListener("click", () => {
  motionPaused = !motionPaused;
  updateMotion();
});
updateMotion();

function updatePreviews() {
  const device = deviceControl.value;
  deck.dataset.device = device;
  const options = {
    layout: byId("layout").value,
    screen: screenControl.value,
    locale: byId("locale").value,
    headerTreatment: byId("header-treatment").value,
    wordmark: wordmarkControl.value,
    monogram: monogramControl.value,
  };

  for (const [index, frame] of frames.entries()) {
    const previousGradient = frame.querySelector("[data-motion]");
    if (previousGradient) observer.unobserve(previousGradient);
    frame.hidden =
      device !== "both" && device !== (index === 0 ? "desktop" : "mobile");
    if (frame.hidden) {
      frame.replaceChildren();
      continue;
    }
    renderPreview(frame, options);
    const gradient = frame.querySelector("[data-motion]");
    if (gradient) observer.observe(gradient);
  }
}

function populateStudies(studies, control, grid, kind) {
  for (const study of studies) {
    control.add(new Option(study.name, study.id));
    const button = document.createElement("button");
    button.type = "button";
    button.className = "specimen-button";
    button.dataset.study = study.id;
    button.setAttribute("aria-pressed", "false");
    const source = study.source
      ? `<span dir="rtl" lang="ar">${study.source}</span>`
      : "";
    button.innerHTML = `<span class="specimen-art">${markGraphic(study, kind)}</span><span class="specimen-caption">${study.name}${source}</span>`;
    button.addEventListener("click", () => {
      control.value = control.value === study.id ? "" : study.id;
      syncLettering();
    });
    grid.append(button);
  }
}

const wordmarkGrid = byId("wordmarks");
const monogramGrid = byId("monograms");
const clear = byId("clear-marks");
populateStudies(wordmarks, wordmarkControl, wordmarkGrid, "wordmark");
populateStudies(monograms, monogramControl, monogramGrid, "monogram");

function syncLettering() {
  for (const [grid, control] of [
    [wordmarkGrid, wordmarkControl],
    [monogramGrid, monogramControl],
  ]) {
    for (const button of grid.querySelectorAll("[data-study]")) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.study === control.value),
      );
    }
  }
  const labels = [wordmarkControl, monogramControl]
    .filter((control) => control.value)
    .map((control) => control.selectedOptions[0].textContent);
  byId("specimen-selection").textContent = labels.length
    ? `In preview · ${labels.join(" + ")}`
    : "No lettering selected for preview.";
  clear.disabled = labels.length === 0;
  updatePreviews();
}

wordmarkControl.addEventListener("change", syncLettering);
monogramControl.addEventListener("change", syncLettering);
clear.addEventListener("click", () => {
  const selected =
    wordmarkGrid.querySelector('[aria-pressed="true"]') ??
    monogramGrid.querySelector('[aria-pressed="true"]');
  wordmarkControl.value = "";
  monogramControl.value = "";
  syncLettering();
  selected?.focus();
});

byId("ground").addEventListener("change", (event) => {
  byId("specimens").dataset.ground = event.target.value;
});
for (const control of deck.previousElementSibling.querySelectorAll("select")) {
  if (control !== wordmarkControl && control !== monogramControl) {
    control.addEventListener("change", updatePreviews);
  }
}

deck.addEventListener("click", (event) => {
  const link = event.target.closest("[data-screen-link]");
  if (!link || link.dataset.screenLink === screenControl.value) return;
  const frame = link.closest("[data-preview]");
  screenControl.value = link.dataset.screenLink;
  updatePreviews();
  frame.querySelector(".p-title").focus();
});

updatePreviews();
