# Taharri V3 verification

## Browser and design review

- Impeccable reviewed the production worksheet in three passes. The first grouped the workflow and moved supporting evidence into the Split context. The second refined type, forms, headings, status and report tables. The last addressed compact settings, date clarity, Arabic reading order, visible focus, dark transitions and narrow monetary columns.
- The Playwright matrix captures realistic reports at 375, 430, 768, 1024 and 1440 pixels in each language and both themes. The assisted workflow adds screenshots of reconstructed savings, financial events, payments, Nisab, scenarios and sensitivity. Screenshots from the final run are under `test-results/v3-complete/`.
- Keyboard checks cover the skip link, visible import and export buttons, and the independently scrollable table for long exact amounts. Six-figure amounts are tested on one line. The Arabic workflow verifies RTL metadata, Arabic-Indic date and amount entry, print, preference persistence and unchanged financial save content.
- The gradient’s 0% and 100% frames match pixel for pixel. The 50% frame differs. Manual pause, offscreen suspension, reduced motion and the 22-second cycle were checked. The masthead’s worst-case color calculation gives approximately 5.58:1 for ivory text after the midnight overlay. Captures of the loop and the 16, 24 and 32 pixel Fold favicon are under `test-results/v3-evidence/`.
- Axe reported no violations in 18 period-screen scans across all three languages, both themes and three widths. Playwright also checked reflow at 320 pixels. This is scoped browser verification. Scholarly, professional linguistic and independent accessibility reviews remain open.

## Release checks

`npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run data:validate`, `npm run test:data`, `npm test`, `npm audit`, `npm run build` and `npm run test:e2e` were run locally. The World Bank test was enabled using the publisher’s workbook through `ZAKAT_PINK_WORKBOOK`. The standalone test opens `dist/index.html` with the browser context offline and checks the calculation, fonts, logo, favicon and motion preference controls.

All 15 data tests, 93 domain tests and 21 Chromium tests passed. The browser run had zero skips, and `npm audit` reported zero vulnerabilities. The build produced a single `dist/index.html` file.

The design detector keeps narrow exceptions for the specified Inter face, approved ivory canvas and gradient background loop. The approved assets and runtime design tokens are documented in [DESIGN.md](../DESIGN.md). Coverage and reference snapshots are documented in [Financial sources](../data/SOURCES.md). Benchmark and startup details are in [Performance](PERFORMANCE.md).
