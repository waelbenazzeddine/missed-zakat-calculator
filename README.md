# Missed Zakat Calculator

An English, client-side calculator for reconstructing historical zakatable wealth and assessing outstanding Zakat al-Maal. It accepts dated balances, whole-period constraints, asset and debt context, transaction records, historical payments, and dated market evidence. It reports exact amounts where the evidence forces a single result and conservative intervals where different histories remain possible.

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

For offline use, open the generated `dist/index.html` directly in a modern browser. This file contains the application and its exchange-rate snapshot. The hosted and standalone builds are identical. The GitHub Pages workflow can be run manually after Pages has been enabled for GitHub Actions in the repository settings.

## Use the calculator

1. Set the period, monetary Nisab, and opening Hawl. Choose an unknown opening if a Hawl may have been running before the first date.
2. Enter what you know. Use exact date observations for dated evidence, period limits for guarantees that hold every day, and continuity attestations only for periods you can confirm.
3. Enter historical payments and confirm whether the ledger accounts for all applicable payments. Enter or import documented gold and silver prices in EUR per gram. The ECB snapshot covers USD/EUR. A bullion-only calculation can use pure grams.
4. Calculate and review the anniversary audit. Use **Print report** for a human-readable report or **Export save** for reproducible inputs.

A conditional upper bound is an outer limit for the selected policy, date model and evidence. It does not prescribe a precautionary payment. An unavailable upper limit means the evidence and model did not establish a finite amount. [Mathematics](docs/MATHEMATICS.md) · [Calculation policies](docs/FIQH.md) · [Limitations](docs/LIMITATIONS.md)

### Local CSV inputs

- **Transactions** use comma-separated rows with an ISO date, a signed EUR amount, and a confirmed category. Map the three headers in the UI. Categories are `income`, `expense`, `transfer`, `acquisition`, `sale`, `debt-repayment`, `zakat-paid`, and `net`. Enter the previous close's aggregate eligible wealth and confirm the ledger covers every movement for the full selected window. Both legs of a transfer must balance on the same civil date. Record the change in eligible wealth for an acquisition, since a purchase inside the same pool can have zero net effect.
- **Historical prices** use `date,benchmark,value` with optional `upper`. Benchmarks are `gold` or `silver` in EUR per pure gram or `usd` in USD per EUR. Enter the source and retrieval date if known. Transactions and prices are imported locally and validated before the current session changes. [Data sources and an optional CBAR converter](data/SOURCES.md)

## Privacy and reproducibility

Financial inputs live in browser memory. Only the theme preference is retained by the application between sessions. **Clear session** deletes live financial data. Downloaded JSON and printed reports contain financial information and are under your control. No account, telemetry, runtime CDN, or network API is required.

JSON saves include all user evidence, policies, and the market snapshot identifier. Keep the matching standalone HTML with your save for long-term reproducibility. If the matching snapshot is unavailable, the UI requires an explicit recalculation using the bundled version. Legacy migration preserves usable evidence and asks you to review dates, inferred defaults, and unallocated historical payments. [Architecture and persistence](docs/ARCHITECTURE.md)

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

Refresh the ECB dataset with `python prepare_data.py`. The current snapshot is described in the data documentation. Source availability and redistribution terms govern which series can ship in the app. [Market sources](data/SOURCES.md)

The code is released under the [MIT License](LICENSE). The ECB data is attributed separately in [data/SOURCES.md](data/SOURCES.md). The application policies await independent review by a qualified scholar.
