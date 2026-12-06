---
name: Taharri
description: A worksheet for reviewing and estimating missed Zakat.
colors:
  slate: "#2e3a59"
  midnight: "#1c2233"
  brown: "#9a664b"
  stone: "#d9d1c5"
  ivory: "#f6f1e8"
  ink: "#181817"
  surface: "#fdfbf7"
  panel: "#efe8dc"
  muted: "#65615b"
  line: "#c9c0b3"
  control-line: "#8d8275"
  accent-soft: "#e9e9ee"
  warning: "#8a332e"
  chart-warm: "#8c573f"
  dark-bg: "#17191f"
  dark-surface: "#222630"
  dark-panel: "#242a37"
  dark-muted: "#c2bac0"
  dark-line: "#4d5261"
  dark-control-line: "#777e92"
  dark-accent: "#c7d4f5"
  dark-accent-soft: "#303b54"
  dark-accent-ink: "#182135"
  dark-warning: "#ffb7ab"
  dark-chart-warm: "#d6a58e"
typography:
  body:
    fontFamily: 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif'
    fontSize: "1rem"
    lineHeight: 1.55
  body-ar:
    fontFamily: '"IBM Plex Sans Arabic", Inter, sans-serif'
    fontSize: "1rem"
    lineHeight: 1.65
  headline:
    fontSize: "1.8rem"
    fontWeight: 615
    lineHeight: 1.22
    letterSpacing: "-0.027em"
  title:
    fontSize: "1.55rem"
    fontWeight: 615
    lineHeight: 1.22
    letterSpacing: "-0.027em"
  headline-compact:
    fontSize: "1.45rem"
    fontWeight: 615
    lineHeight: 1.22
    letterSpacing: "-0.027em"
  title-compact:
    fontSize: "1.3rem"
    fontWeight: 615
    lineHeight: 1.22
    letterSpacing: "-0.027em"
  report-total:
    fontSize: "3.2rem"
    fontWeight: 580
    lineHeight: 1.15
    letterSpacing: "-0.025em"
  metadata:
    fontSize: "0.8125rem"
  field-label:
    fontSize: "0.87rem"
    fontWeight: 650
  action:
    fontSize: "0.86rem"
    fontWeight: 650
  step:
    fontSize: "0.9rem"
    fontWeight: 650
rounded:
  fieldset: "4px"
  control: "7px"
  editor: "8px"
spacing:
  field-label-gap: "5px"
  action-gap: "8px"
  field-gap: "14px"
  workspace-start: "24px"
  workspace-end: "48px"
  split-gap: "2.5rem"
components:
  button-primary:
    backgroundColor: "{colors.slate}"
    textColor: "{colors.surface}"
    typography: "{typography.action}"
    rounded: "{rounded.control}"
    padding: "8px 13px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.action}"
    rounded: "{rounded.control}"
    padding: "8px 13px"
  button-text:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.action}"
    rounded: "{rounded.control}"
    padding: "8px 13px"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 10px"
  step:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    typography: "{typography.step}"
    padding: "8px 11px"
  editor:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.editor}"
  review-context:
    backgroundColor: "{colors.panel}"
    padding: "0.9rem 1rem 1rem"
  notice:
    backgroundColor: "{colors.accent-soft}"
    padding: "11px 15px"
  assessment-table:
    backgroundColor: "{colors.surface}"
---

## Overview

**Creative North Star** — A worksheet with evidence in view.

Taharri (تحرّي) gives dates, assumptions and amounts a clear reading order. A compact, expressive masthead gives way to a quiet calculator with persistent workflow steps, restrained utility copy and visible report evidence.

- Use the exact Incised Latin wordmark and Fold Arabic monogram from [the production identity assets](src/assets/identity). The masthead uses the ivory horizontal lockup. Use the ink lockup on light grounds and the Fold favicon on midnight.
- Keep the lockup as approved artwork in every locale. Position it at the reading start and localize its alternative text.

## Colors

Slate is the light theme’s action, link and selection color. Midnight and brown frame the masthead, and brown also rules the review context. Stone outlines the header language control. Ivory is the approved workspace canvas, with ink for text, quiet panel and field fills, and a distinct border tone for inputs.

The dark theme maps the same roles to dark surfaces, ivory text and a pale slate accent. Warning tones accompany written status or error messages. Charts use the theme accent and a corresponding warm chart tone.

## Typography

Use the bundled Inter in English and French and IBM Plex Sans Arabic with Inter fallback in Arabic. Inter is the approved UI font. The drawn wordmark carries the expressive lettering. Arabic uses normal heading spacing and a more generous body line height.

Use concise, sentence-case labels. Save the largest type for the estimate total (`clamp(1.8rem, 4vw, 3.2rem)`, weight 580). Set comparable figures in tabular numerals, align amounts to reading end and allow evidence text to wrap.

## Layout

- The centered shell tops out at 1120px. Desktop side gutters start at 36px and step down to 21px at 780px and 16px at 500px. The masthead is at least 66px tall, dropping to 58px at 500px. The lockup scales from 151px to 117px there.
- **Split desktop.** Keep the four workflow steps above the calculator. Once the assisted review period is set, place the period and nisab context at reading end beside the evidence, in a 13–15rem column.
- **Simplified Worksheet.** At 850px and below, put the compact context below the main worksheet. At 520px annual rows stack. At 500px fields become a single column and the four steps share the width. Let detailed tables scroll inside their own region.
- English and French read LTR. Arabic sets the document to RTL. Use logical alignment and spacing. Isolate displayed dates where needed and preserve LTR editing for date patterns and decimal values.

## Elevation & Depth

Establish depth with flat fills, thin separators and small changes in tone. The primary masthead gradient is a slate-to-brown diagonal with a midnight scrim and a 22-second ease-in-out sweep. Animate the background layer alone. Pause it on request, offscreen and in hidden tabs. Respect reduced motion and retain the static gradient.

## Shapes

Use softly squared controls and editors, plain ruled rows and simple top or inline-start rules for context and notices. Keep the approved Incised and Fold geometry and their relative placement intact.

## Components

- **Masthead controls.** Use a labeled native language select and 44px icon buttons with localized accessible names. Use an ivory focus outline on the masthead.
- **Workflow and actions.** Mark the active step with an accent underline, increased weight and `aria-current="step"`. Use a solid primary action for progression, bordered secondary actions for save utilities and text buttons for quiet actions.
- **Fields and disclosures.** Use visible labels, native form controls, visible keyboard focus and compact inline help. Keep optional detail in native disclosures. Place actionable errors beside the relevant control and announce status and errors through their respective roles.
- **Review and evidence.** Keep the review context to dates and nisab. Give report tables semantic headers and let the annual assessment amount column anchor the reading end. Use rules, headings and alignment to organize evidence.

## Do's and Don'ts

- **Do** keep the keyboard skip link, visible two-pixel focus outlines and localized control names. Check text and control contrast in light and dark themes against WCAG 2.2 AA, including the masthead across its motion cycle. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)
- **Do** make assumptions, errors and next actions legible in plain language.
- **Do** scope the Impeccable exceptions to approved Inter for UI text, approved Ivory for the brand canvas, and the Primary gradient animation on the masthead background. The gradient leaves labels and controls stationary and gives the reader control over motion.
