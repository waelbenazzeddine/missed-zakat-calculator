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
  await expect(page.locator("img")).toHaveCount(0);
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
    page.getByRole("heading", { name: "Set your calculation period" }),
  ).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
  await page.screenshot({
    path: "test-results/mobile-dark.png",
    fullPage: true,
  });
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
