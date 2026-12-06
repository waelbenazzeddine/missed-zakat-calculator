import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import {
  credit,
  DUE,
  example,
  fixed,
  observation,
  START,
} from "../domain/fixtures";
import type { Save } from "../../src/schema";

const upload = async (page: Page, data: unknown, asText = false) => {
  await page.getByLabel("Import save", { exact: true }).setInputFiles({
    name: "save.json",
    mimeType: "application/json",
    buffer: Buffer.from(asText ? String(data) : JSON.stringify(data)),
  });
};

async function run(page: Page) {
  await page.getByRole("button", { name: "Results", exact: true }).click();
  await page.getByRole("button", { name: "Calculate Zakat" }).click();
}

test("complete English workflow, edit evidence, link a payment, chart and print", async ({
  page,
}) => {
  const errors: string[] = [];
  const requests: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    page.getByRole("heading", { name: "Missed Zakat Calculator" }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/desktop-light.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Advanced calculation" }).click();
  await page.getByLabel("First date").fill(START);
  await page.getByLabel("Reference date").fill(DUE);
  await page.getByLabel("Monetary Nisab").selectOption("gold");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.getByRole("button", { name: "Period and policy" }).click();
  await page.getByRole("button", { name: /Edit wealth pool/ }).click();
  await page
    .getByLabel("Hawl at the start of the period")
    .selectOption("fresh");
  await page.getByRole("button", { name: "Save wealth pool" }).click();
  await page.getByRole("button", { name: "Wealth evidence" }).click();
  await page
    .getByRole("button", { name: "Add observation", exact: true })
    .click();
  let dialog = page.getByRole("form", { name: "Edit observation" });
  await dialog.getByLabel("Lower amount").fill("4000");
  await dialog.getByLabel("Upper amount").fill("4000");
  await dialog.getByRole("button", { name: "Save observation" }).click();
  await page.getByRole("button", { name: /Edit observation/ }).click();
  dialog = page.getByRole("form", { name: "Edit observation" });
  await dialog.getByLabel("Lower amount").fill("6000");
  await dialog.getByLabel("Upper amount").fill("6000");
  await dialog.getByRole("button", { name: "Save observation" }).click();
  await expect(page.getByText(START + " · 6000")).toBeVisible();
  await page.getByRole("button", { name: /Delete observation/ }).click();
  await expect(page.getByText("No wealth observations entered.")).toBeVisible();
  await page
    .getByRole("button", { name: "Add period limit", exact: true })
    .click();
  dialog = page.getByRole("form", { name: "Edit period limit" });
  await dialog.getByLabel("Lower amount").fill("8000");
  await dialog.getByLabel("Upper amount").fill("8000");
  await dialog.getByRole("button", { name: "Save period limit" }).click();
  await page
    .getByRole("button", { name: "Continue to payments and prices" })
    .click();
  await page
    .getByRole("button", { name: "Add price record", exact: true })
    .click();
  dialog = page.getByRole("form", { name: "Edit price record" });
  await dialog.getByLabel("Evidence type").selectOption("period");
  await dialog.getByLabel("Price source").fill("Test fixture");
  await dialog.getByLabel("Period end (leave blank for one date)").fill(DUE);
  await dialog.getByLabel("Lower amount").fill("50");
  await dialog.getByLabel("Upper amount").fill("50");
  await dialog.getByRole("button", { name: "Save price record" }).click();
  await page.getByRole("button", { name: "Add payment", exact: true }).click();
  dialog = page.getByRole("form", { name: "Edit payment" });
  await dialog.getByLabel("Payment type").selectOption("zakat");
  await dialog.getByLabel("Earliest payment date (optional)").fill(DUE);
  await dialog.getByLabel("Associated due date (if linked)").fill(DUE);
  await dialog.getByLabel("Lower amount").fill("25");
  await dialog.getByLabel("Upper amount").fill("25");
  await dialog.getByLabel(/Confirmed valid Zakat/).check();
  await dialog.getByRole("button", { name: "Save payment" }).click();
  await page.getByLabel(/I have accounted for all payments/).check();
  await page.getByRole("button", { name: "Review calculation" }).click();
  await page.getByRole("button", { name: "Calculate Zakat" }).click();
  await expect(page.locator(".result-state")).toHaveText(
    "Exact within the selected policy",
  );
  await expect(page.locator(".total")).toHaveText("175.00 EUR");
  await page.getByLabel("Chart series").selectOption("event");
  await expect(page.locator(".plot-value")).toContainText("Hawl completed");
  await expect(
    page.getByRole("img", { name: "Chronological evidence and Hawl events" }),
  ).toBeVisible();
  await page.evaluate(() => {
    window.print = () => {
      document.documentElement.dataset.didPrint = "yes";
    };
  });
  await page.getByRole("button", { name: "Print report" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-did-print", "yes");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".print-audit")).toBeVisible();
  expect((await page.pdf()).length).toBeGreaterThan(3000);
  expect(errors).toEqual([]);
  expect(requests.filter((entry) => /^https?:/.test(entry))).toEqual([
    "http://127.0.0.1:4173/",
  ]);
});

const cases: [string, () => Save, string][] = [
  [
    "finite bounds",
    () => example({ min: "6000", max: "8000" }),
    "Conditional interval",
  ],
  [
    "missing ceiling",
    () => example(undefined, START, "2025-06-30"),
    "No finite upper bound established",
  ],
  [
    "conflicting evidence",
    () => {
      const model = example(fixed("8000"));
      model.observations = [observation(DUE, fixed("9000"))];
      return model;
    },
    "Conflicting evidence",
  ],
  [
    "missing benchmark",
    () => {
      const model = example(fixed("8000"));
      model.prices = [];
      return model;
    },
    "Insufficient evidence",
  ],
];
for (const [name, fixture, expected] of cases) {
  test("reports " + name, async ({ page }) => {
    await page.goto("/");
    await upload(page, fixture());
    await expect(page.getByRole("status")).toContainText("Save imported");
    await run(page);
    await expect(page.locator(".result-state")).toHaveText(expected);
  });
}

test("round-trips exported JSON, preserves valid state on invalid input and safely renders malicious notes", async ({
  page,
}) => {
  await page.goto("/");
  const model = example(fixed("8000"));
  model.payments = [credit(fixed("150"))];
  model.observations = [observation(DUE, fixed("8000"))];
  model.observations[0].note = "<img src=x onerror=alert(1)>";
  await upload(page, model);
  await expect(page.getByRole("status")).toContainText("Save imported");
  await page.getByRole("button", { name: "Wealth evidence" }).click();
  await expect(page.getByText(/<img src=x onerror=alert/)).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export save" }).click(),
  ]);
  const path = await file.path();
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual(
    JSON.parse(JSON.stringify(model)),
  );
  await upload(page, "{ invalid", true);
  await expect(page.getByRole("alert")).toContainText("not valid JSON");
  await expect(page.getByText(/<img src=x onerror=alert/)).toBeVisible();
  await run(page);
  await expect(page.locator(".total")).toHaveText("50.00 EUR");
});

test("migrates a legacy save and retains uncertainty", async ({ page }) => {
  await page.goto("/");
  await upload(page, {
    version: "1.0",
    saved_at: "2025-06-27T09:00:00",
    config: { puberty_date_gregorian: START, total_zakat_already_paid: 50 },
    data_points: [],
  });
  await expect(
    page.getByRole("heading", { name: "Review legacy save" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Payments and prices", exact: true })
    .click();
  await expect(page.getByText(/Date unknown · 50 EUR/)).toBeVisible();
});

test("imports a classified transaction CSV and dated historical price evidence", async ({
  page,
}) => {
  await page.goto("/");
  const model = example();
  model.prices = [];
  await upload(page, model);
  await expect(page.getByRole("status")).toContainText("Save imported");
  await page.getByRole("button", { name: "Wealth evidence" }).click();
  await page.getByText("Import a transaction CSV", { exact: true }).click();
  await page.getByLabel("Load transaction CSV", { exact: true }).setInputFiles({
    name: "transactions.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Day,Net,Class\n2024-07-09,-500,transfer\n2024-07-09,500,transfer\n2024-07-10,250,income",
    ),
  });
  await page.getByLabel("Date column").selectOption("Day");
  await page.getByLabel("Signed amount column").selectOption("Net");
  await page.getByLabel("Category column").selectOption("Class");
  await page.getByLabel("Last transaction date").fill("2024-07-10");
  await page
    .getByLabel("Aggregate opening wealth at previous close")
    .fill("10000");
  await page.getByLabel(/These records cover all net changes/).check();
  await page.getByRole("button", { name: "Import movements" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Transaction reconstruction imported",
  );
  await expect(page.getByText("2024-07-10 · 250.00000000")).toBeVisible();
  await page
    .getByRole("button", { name: "Payments and prices", exact: true })
    .click();
  await page
    .getByText("Import a historical price CSV", { exact: true })
    .click();
  await page
    .getByLabel("Load historical price CSV", { exact: true })
    .setInputFiles({
      name: "prices.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("date,benchmark,value\n2024-07-09,gold,61.74"),
    });
  await page.getByLabel("CSV price source").fill("Synthetic CSV");
  await page.getByRole("button", { name: "Import dated prices" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Historical prices imported",
  );
  await expect(page.getByText(/Synthetic CSV · 61.74/)).toBeVisible();
});

test("runs as a standalone offline file and supports dark mode at a mobile width", async ({
  browser,
}) => {
  const context = await browser.newContext({
    offline: true,
    viewport: { width: 390, height: 844 },
    timezoneId: "Pacific/Honolulu",
  });
  const page = await context.newPage();
  const external: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) external.push(request.url());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const file = new URL("../../dist/index.html", import.meta.url);
  await page.goto(file.href);
  expect(fileURLToPath(file)).toContain("dist");
  await page.getByRole("button", { name: "Dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(
    page.getByRole("heading", { name: "Choose the period" }),
  ).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
  await page.screenshot({
    path: "test-results/mobile-dark.png",
    fullPage: true,
  });
  await fillAnnualPeriod(page);
  await page
    .getByLabel("How well do you know the amount?")
    .selectOption("estimate");
  await page.getByLabel("Savings or lower amount (EUR)").fill("8000");
  await page.getByRole("button", { name: "Save savings" }).click();
  await page.getByRole("button", { name: "Estimate", exact: true }).click();
  await expect(page.locator(".total")).toHaveText("EUR 200.00");
  await expect(
    page.getByText(/Historical Nisab.*National Bank of Ukraine/),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    ),
  ).toBe(false);
  await upload(page, example(fixed("8000")));
  await expect(page.getByRole("status")).toContainText("Save imported");
  await run(page);
  await expect(page.locator(".total")).toHaveText("200.00 EUR");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Clear session" }).click();
  await expect(page.getByRole("status")).toContainText("Session cleared");
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

async function annualPeriod(page: Page, known = false) {
  await page.goto("/");
  await fillAnnualPeriod(page, known);
}

async function fillAnnualPeriod(page: Page, known = false) {
  await page.getByLabel("First date or year").fill(START);
  await page.getByLabel("Review through").fill(DUE);
  if (known) await page.getByLabel("Assessment dates").selectOption("known");
  await page.getByRole("button", { name: "Continue to savings" }).click();
  if (known) {
    await page.getByLabel("Actual due date", { exact: true }).fill(DUE);
    await page.getByRole("button", { name: "Add due date" }).click();
  } else {
    await page.getByRole("button", { name: "Edit savings for " + DUE }).click();
  }
}

test("annual workflow estimates missing years with automatic Nisab and confirmed partial payment", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await annualPeriod(page);
  await page
    .getByLabel("How well do you know the amount?")
    .selectOption("estimate");
  await page.getByLabel("Savings or lower amount (EUR)").fill("8000");
  await page.getByRole("button", { name: "Save savings" }).click();
  await page.getByRole("button", { name: "Continue to payments" }).click();
  await expect(
    page.getByText(/National Bank of Ukraine · dated reference quotes/),
  ).toBeVisible();
  await page.getByLabel("Assessment this payment covered").selectOption(DUE);
  await page.getByLabel("Amount paid (EUR)").fill("25");
  await page.getByLabel(/This was valid Zakat/).check();
  await page.getByRole("button", { name: "Record payment" }).click();
  await page.getByLabel(/I have accounted for all past payments/).check();
  await page.getByRole("button", { name: "Save payment review" }).click();
  await page.getByRole("button", { name: "Review estimate" }).click();
  await expect(page.getByText("Estimated outstanding Zakat")).toBeVisible();
  await expect(page.locator(".total")).toHaveText("EUR 175.00");
  await expect(
    page.getByText(/Historical Nisab.*National Bank of Ukraine/),
  ).toBeVisible();
  await expect(page.getByText("Payment credited EUR 25.00")).toBeVisible();
  await page.screenshot({
    path: "test-results/annual-result.png",
    fullPage: true,
  });
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".annual-audit")).toBeVisible();
  expect((await page.pdf()).length).toBeGreaterThan(3000);
  expect(requests.filter((entry) => /^https?:/.test(entry))).toEqual([
    "http://127.0.0.1:4173/",
  ]);
});

test("known due dates with an exact balance round trip and preserve missing entries", async ({
  page,
}) => {
  await annualPeriod(page, true);
  await page.getByRole("button", { name: "Estimate", exact: true }).click();
  await expect(page.getByText("More information is needed")).toBeVisible();
  await expect(page.getByText(/Enter the savings you remember/)).toBeVisible();
  await page.getByRole("button", { name: "Savings", exact: true }).click();
  await page.getByRole("button", { name: "Edit savings for " + DUE }).click();
  await page
    .getByLabel("How well do you know the amount?")
    .selectOption("exact");
  await page.getByLabel("Savings or lower amount (EUR)").fill("10000");
  await page.getByRole("button", { name: "Save savings" }).click();
  await page.getByRole("button", { name: "Continue to payments" }).click();
  await page.getByLabel(/I have accounted for all past payments/).check();
  await page.getByRole("button", { name: "Save payment review" }).click();
  await page.getByRole("button", { name: "Review estimate" }).click();
  await expect(
    page.getByText("Outstanding Zakat for your confirmed dates"),
  ).toBeVisible();
  await expect(page.locator(".total")).toHaveText("EUR 250.00");
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export save" }).click();
  const saved = JSON.parse(await readFile(await (await file).path(), "utf8"));
  expect(saved.annual.rows).toHaveLength(1);
  expect(saved.metalDataset).toMatch(/^[a-f0-9]{64}$/);
  expect(saved.prices).toHaveLength(0);
  await upload(page, saved);
  await page.getByRole("button", { name: "Estimate", exact: true }).click();
  await expect(page.locator(".total")).toHaveText("EUR 250.00");
});

test("can load official monthly workbook and preserves the last valid data after a failed update", async ({
  page,
}) => {
  const path = process.env.ZAKAT_PINK_WORKBOOK;
  test.skip(
    !path,
    "Set ZAKAT_PINK_WORKBOOK to an original World Bank Monthly Prices workbook.",
  );
  await annualPeriod(page);
  await page
    .getByLabel("How well do you know the amount?")
    .selectOption("range");
  await page.getByLabel("Savings or lower amount (EUR)").fill("7000");
  await page.getByLabel("Highest amount (EUR)").fill("9000");
  await page.getByRole("button", { name: "Save savings" }).click();
  await page.getByRole("button", { name: "Continue to payments" }).click();
  await page.getByText("Other price sources", { exact: true }).click();
  await page
    .getByLabel("Load metal data", { exact: true })
    .setInputFiles(path!);
  await expect(
    page.getByText(/World Bank Pink Sheet · monthly averages for estimates/),
  ).toBeVisible();
  await page.getByLabel("Load metal data", { exact: true }).setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from("{}"),
  });
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(
    page.getByText(/World Bank Pink Sheet · monthly averages for estimates/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Review estimate" }).click();
  await expect(
    page.getByText(/Estimated Nisab.*monthly average 2025-06/),
  ).toBeVisible();
  await expect(page.locator(".estimate-range")).toContainText(
    "EUR 175.00 to EUR 225.00",
  );
});

test("loads CBAR effective dates and restores bundled prices on request", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Payments", exact: true }).click();
  await page.getByText("Other price sources", { exact: true }).click();
  const raw = Buffer.from(
    '<ValCurs Date="04.12.2026"><ValType>' +
      '<Valute Code="XAU"><Nominal>1 t.u.</Nominal><Value>6244.712</Value></Valute>' +
      '<Valute Code="XAG"><Nominal>1 t.u.</Nominal><Value>75.1937</Value></Valute>' +
      '<Valute Code="EUR"><Nominal>1</Nominal><Value>1.8383</Value></Valute>' +
      "</ValType></ValCurs>",
  );
  await page.getByLabel("Load metal data", { exact: true }).setInputFiles([
    { name: "04.12.2026.xml", mimeType: "application/xml", buffer: raw },
    { name: "05.12.2026.xml", mimeType: "application/xml", buffer: raw },
  ]);
  await expect(
    page.getByText(
      /Central Bank of Azerbaijan · dated reference quotes · 2026-12-04 to 2026-12-04 · 1 records/,
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Use bundled daily prices" }).click();
  await expect(
    page.getByText(/National Bank of Ukraine · dated reference quotes/),
  ).toBeVisible();
});

test("asks when Nisab recovered and can record that it remained below the threshold", async ({
  page,
}) => {
  await annualPeriod(page);
  await page
    .getByText("Periods when savings fell below Nisab", { exact: true })
    .click();
  await page.getByLabel("Fell below Nisab", { exact: true }).fill("2025-03-01");
  await page
    .getByRole("button", { name: "Add interruption", exact: true })
    .click();
  await page.getByRole("button", { name: "Estimate", exact: true }).click();
  await expect(page.getByText("More information is needed")).toBeVisible();
  await expect(
    page.getByText(/Enter when savings reached Nisab again after 2025-03-01/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Savings", exact: true }).click();
  await page.getByRole("button", { name: "Remove interruption" }).click();
  await page
    .getByText("Periods when savings fell below Nisab", { exact: true })
    .click();
  await page.getByLabel("Fell below Nisab", { exact: true }).fill("2025-03-01");
  await page.getByLabel(/Savings stayed below Nisab through/).check();
  await page
    .getByRole("button", { name: "Add interruption", exact: true })
    .click();
  await page.getByRole("button", { name: "Estimate", exact: true }).click();
  await expect(page.locator(".total")).toHaveText("EUR 0.00");
});
