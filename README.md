# Missed Zakat Calculator

An English, offline calculator for missed Zakat al-Maal. Enter actual due dates when known, or use approximate dates, remembered balances and significant financial events to reconstruct a historical estimate. The calculator compares scenarios and shows which missing details could change the result.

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

1. Enter when savings first reached Nisab. Use an exact Gregorian or civil Hijri date, a month, a year, or a date range. An optional preferred date replaces the working midpoint. Choose known due dates if you can identify the obligations in the review period.
2. Enter known savings and any relevant drops or recoveries. Open **Reconstruct missing balances** to add remembered amounts, periodic savings, major events, or period ranges. Review the proposed annual values and accept, edit, or leave them unknown. A separate acquisition generally has its own Hawl.
3. Record confirmed and possible Zakat payments separately from voluntary charity. Use an approximate amount or date range where needed. Review the historical price source or supply a dated quote.
4. Review the amount by assessment date, compare scenarios, and check the sensitivity ranking for useful follow-up questions. A partial result contains only assessed dates. Use **Print report** or **Export save** to keep a copy.

Open **Advanced calculation** for classified assets and fine grams, independent pools, detailed evidence, historical payment allocation, and conditional bounds. An unavailable upper limit means the model did not establish a finite ceiling. [Fiqh](docs/FIQH.md) · [Mathematics](docs/MATHEMATICS.md) · [Limitations](docs/LIMITATIONS.md)

The existing transaction CSV tools remain available in Advanced calculation. Comprehensive bank statement import is deferred to V3.

### Local CSV inputs

- **Transactions** use comma-separated rows with an ISO date, a signed EUR amount, and a confirmed category. Map the three headers in the UI. Categories are `income`, `expense`, `transfer`, `acquisition`, `sale`, `debt-repayment`, `zakat-paid`, and `net`. Enter the previous close's aggregate eligible wealth and confirm the ledger covers every movement for the full selected window. Both legs of a transfer must balance on the same civil date. Record the change in eligible wealth for an acquisition, since a purchase inside the same pool can have zero net effect.
- **Historical prices** use `date,benchmark,value` with optional `upper`. Benchmarks are `gold` or `silver` in EUR per pure gram or `usd` in USD per EUR. Enter the source and retrieval date if known. Transactions and prices are imported locally and validated before the current session changes. [Data sources and an optional CBAR converter](data/SOURCES.md)

## Privacy and reproducibility

Financial inputs live in browser memory. Only the theme preference is retained by the application between sessions. **Clear session** deletes live financial data. Downloaded JSON and printed reports contain financial information and are under your control. No account, telemetry, runtime CDN, or network API is required.

V2.2 uses the version-2 save envelope with optional fields for date windows, reconstruction choices and reviews, remembered balances, events, and custom scenarios. Existing V2 and V2.1 saves still open in their applicable workflows. V2.1 year-only starts keep their previous working day as an explicit preference. Keep the original standalone HTML and any separately loaded public snapshots with a save. Previous ECB and NBU snapshots can also be loaded locally from repository history. [Architecture and persistence](docs/ARCHITECTURE.md) · [Snapshot retention](data/SOURCES.md)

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
npm run benchmark
```

Stage validated public observations with `python -m scripts.refresh_market --out market-candidate`. Use a new candidate directory. The optional Chromium test for the original World Bank file reads its path from `ZAKAT_PINK_WORKBOOK`. [Market update workflow](data/SOURCES.md) · [Performance measurements](docs/PERFORMANCE.md)

The application policies await independent review by a qualified scholar. [Scholarly review questions](docs/SCHOLARLY_REVIEW.md)

The code is released under the MIT License. The ECB and NBU datasets retain their separate terms. [Code license](LICENSE) · [Data attribution](data/SOURCES.md)
