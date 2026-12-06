# Missed Zakat Calculator

An English, offline calculator for missed Zakat al-Maal. Enter annual savings as exact amounts, approximations, ranges, or unknown. The calculator proposes lunar dates, looks up historical Nisab, and records past payments. Use actual due dates and established eligibility if you know them.

## Run locally

Requires Node.js 22.13 or newer. Python 3.11 or newer is used for the optional data tooling.

```sh
npm ci
npm run dev
```

Open the local address printed by Vite. Build and preview the production file with the following commands.

```sh
npm run build
npm run preview
```

For offline use, open `dist/index.html` directly in a modern browser. It includes the daily NBU gold and silver reference snapshot and ECB exchange rates. The hosted and standalone builds use the same file.

## Use the calculator

1. Enter the date or year savings probably first reached Nisab. Choose known due dates if you can identify the obligations in the review period.
2. Record your eligible savings near each due date. Use statements, employment dates, major expenses, and remembered savings to reconstruct what you reasonably can. Enter known or reasonably remembered interruptions and recovery dates. Exclude recently acquired independent wealth from its parent's assessment and account for its own Hawl.
3. Record prior payments, confirm which assessments they covered, and review the historical price source. The bundled snapshot is active by default. You can load the World Bank monthly workbook, CBAR daily XML, or another supported dataset, or enter dated quotes.
4. Review the total and the calculation by date. A partial result identifies unresolved dates. Scenario amounts use specified inputs. The higher scenario is available as optional precaution. Use **Print report** or **Export save**.

Open **Advanced calculation** for classified assets and fine grams, independent pools, detailed evidence, historical payment allocation, and conditional bounds. An unavailable upper limit means the model did not establish a finite ceiling. [Fiqh](docs/FIQH.md) · [Mathematics](docs/MATHEMATICS.md) · [Limitations](docs/LIMITATIONS.md)

### Local CSV inputs

- **Transactions** use comma-separated rows with an ISO date, a signed EUR amount, and a confirmed category. Map the three headers in the UI. Categories are `income`, `expense`, `transfer`, `acquisition`, `sale`, `debt-repayment`, `zakat-paid`, and `net`. Enter the previous close's aggregate eligible wealth and confirm the ledger covers every movement for the full selected window. Both legs of a transfer must balance on the same civil date. Record the change in eligible wealth for an acquisition, since a purchase inside the same pool can have zero net effect.
- **Historical prices** use `date,benchmark,value` with optional `upper`. Benchmarks are `gold` or `silver` in EUR per pure gram or `usd` in USD per EUR. Enter the source and retrieval date if known. Transactions and prices are imported locally and validated before the current session changes. [Data sources and an optional CBAR converter](data/SOURCES.md)

## Privacy and reproducibility

Financial inputs live in browser memory. Only the theme preference is retained by the application between sessions. **Clear session** deletes live financial data. Downloaded JSON and printed reports contain financial information and are under your control. No account, telemetry, runtime CDN, or network API is required.

JSON saves include user evidence, policies, and market snapshot identifiers. Keep the original standalone HTML and any separately loaded public market files with the save for long-term reproducibility. If the matching snapshot is unavailable, load it or explicitly switch prices. Legacy and V2 saves keep their detailed evidence and open in Advanced calculation. [Architecture and persistence](docs/ARCHITECTURE.md)

## Validate

```sh
npm run format:check
npm run lint
npm run typecheck
npm run data:validate
npm run test:data
npm test
npm audit
npm run build
npx playwright install chromium
npm run test:e2e
```

Refresh the public datasets with `python prepare_data.py` and `python scripts/nbu_metals.py`. The optional Chromium test for the original World Bank file reads its path from `ZAKAT_PINK_WORKBOOK`. [Market sources](data/SOURCES.md)

The application policies await independent review by a qualified scholar. [Scholarly review questions](docs/SCHOLARLY_REVIEW.md)

The code is released under the MIT License. The ECB and NBU datasets retain their separate terms. [Code license](LICENSE) · [Data attribution](data/SOURCES.md)
