# Implementation checklist

- [x] Inspect branch, history, tools and legacy sources. Legacy data contained 13,237 gold rows and 433 adjacent value changes, all on the first day of a month. The old HTML copied both datasets inline. The old calendar failed 14,000 consecutive round trips. TLS verification was disabled and price fallbacks were hard-coded.
- [x] Verify and document jurisprudential and calendar sources before implementing the new calculation policies.
- [x] Replace the financial pipeline, verify the ECB snapshot, and require source-specific date evidence for prices outside coverage.
- [x] Implement the deterministic engine, independent exhaustive oracle, and regression tests.
- [x] Implement English navigation, evidence forms, ledger, source audit, offline build, and versioned save/restore.
- [x] Run production, formatting, lint, type, data, domain, and Chromium checks. Review light desktop and dark mobile output.
- [x] Document unresolved jurisprudence, missing data, model limitations, and deployment.
