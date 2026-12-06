import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { DUE, START } from "../domain/fixtures";
import { createHash } from "node:crypto";

test("reconstructs remembered balances, reviews proposals and compares uncertain payments", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const requests: string[] = [];
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await page.goto("/");
  const first = page.getByLabel("First date or year");
  await first.fill("2024-07");
  await first.press("Tab");
  await expect(page.getByLabel("Review through")).toBeFocused();
  await page.getByLabel("Review through").fill("2026-06-17");
  await page.getByLabel("Preferred first date (optional)").fill(START);
  await page.getByRole("button", { name: "Continue to savings" }).click();
  await expect(page.getByText(/Working first date · 2024-07-08/)).toBeVisible();
  await page.getByText("Reconstruct missing balances", { exact: true }).click();
  const settings = page.getByRole("form", { name: "Reconstruction settings" });
  await settings.getByLabel("Reconstruction method").selectOption("events");
  await settings.getByRole("button", { name: "Update reconstruction" }).click();
  await page.getByText("Balances you remember", { exact: true }).click();
  const memory = page.getByRole("form", { name: "Remembered balance" });
  await memory.getByLabel("When you held this balance").fill(START);
  await memory.getByLabel("Balance evidence").selectOption("exact");
  await memory.getByLabel("Amount or lower amount (EUR)").fill("8000");
  await memory.getByRole("button", { name: "Add remembered balance" }).click();
  await memory.getByLabel("When you held this balance").fill("2026-06-17");
  await memory.getByLabel("Balance evidence").selectOption("exact");
  await memory.getByLabel("Amount or lower amount (EUR)").fill("10000");
  await memory.getByRole("button", { name: "Add remembered balance" }).click();
  await page
    .getByText("Income, savings and significant events", { exact: true })
    .click();
  const event = page.getByRole("form", { name: "Financial event" });
  await event.getByLabel("Event type").selectOption("transfer");
  await event.getByLabel("Event date or start").fill("2025-01");
  await event.getByLabel("Amount or lower amount (EUR)").fill("6500");
  await event.getByRole("button", { name: "Add financial event" }).click();
  await expect(
    page.getByText(/Internal transfer · zero net change · 2025-01/),
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("assisted-savings-events.png"),
    fullPage: true,
  });
  const proposal = page
    .locator(".reconstruction-panel .annual-row")
    .filter({ hasText: DUE });
  await proposal.getByRole("button", { name: "Leave unknown" }).click();
  await expect(proposal.getByText(/rejected/)).toBeVisible();
  await proposal.getByRole("button", { name: "Review proposal again" }).click();
  await proposal.getByRole("button", { name: "Accept estimate" }).click();
  await expect(proposal.getByText(/accepted/)).toBeVisible();
  await proposal
    .getByText("Edit estimate or enter a range", { exact: true })
    .click();
  const edit = page.getByRole("form", { name: "Edit proposal for " + DUE });
  await edit.getByLabel("Amount or lower amount (EUR)").fill("8800");
  await edit.getByLabel("Upper amount (optional)").fill("9200");
  await edit.getByRole("button", { name: "Save proposal amount" }).click();
  await expect(proposal.getByText(/edited reconstruction/)).toBeVisible();
  await settings
    .getByLabel("Use unreviewed proposals in estimated scenarios")
    .check();
  await settings.getByRole("button", { name: "Update reconstruction" }).click();
  await page.getByRole("button", { name: "Continue to payments" }).click();
  const payment = page.getByRole("form", { name: "Record a past payment" });
  await payment.getByLabel("Date paid (if known)").fill("2026-06");
  await payment.getByLabel("Amount paid (EUR)").fill("80");
  await payment.getByLabel("Upper estimate (if using a range)").fill("100");
  await payment.getByRole("button", { name: "Record payment" }).click();
  await page.screenshot({
    path: test.info().outputPath("assisted-payments-nisab.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Review estimate" }).click();
  await expect(page.locator(".total")).toHaveText("EUR 475.00");
  const lowerScenario = page
    .locator(".scenario-table tbody tr")
    .filter({ hasText: "Lower estimated scenario" })
    .locator("td");
  await expect(page.locator(".estimate-range")).toContainText(
    (await lowerScenario.textContent())!,
  );
  await expect(page.getByText(/31 start dates evaluated/)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Which details are worth checking?" }),
  ).toBeVisible();
  await expect(
    page.getByText(/Possible historical payments · EUR 100.00 difference/),
  ).toBeVisible();
  await page.getByText("Choose custom assumptions", { exact: true }).click();
  const custom = page.getByRole("form", {
    name: "Custom scenario assumptions",
  });
  await custom.getByLabel("Possible payment allocation").selectOption("latest");
  await custom.getByRole("button", { name: "Compare custom scenario" }).click();
  const customLine = page
    .locator(".scenario-table tbody tr")
    .filter({ hasText: "Custom scenario" });
  await expect(
    customLine.getByText("EUR 385.00", { exact: true }),
  ).toBeVisible();
  await customLine
    .getByText("Custom scenario", { exact: true })
    .first()
    .click();
  await expect(
    customLine.getByText(/Possible credit EUR 90.00 for 2026-06-17/),
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("assisted-scenarios-sensitivity.png"),
    fullPage: true,
  });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export save" }).click();
  const content = await readFile(await (await download).path(), "utf8");
  const saved = JSON.parse(content);
  expect(saved.annual.start.kind).toBe("month");
  expect(saved.annual.assistance.reviews[0]).toMatchObject({
    decision: "edited",
    value: { min: "8800", max: "9200" },
  });
  expect(saved.payments[0].when.kind).toBe("month");
  expect(saved.payments[0].confirmed).toBe(false);
  await page.getByLabel("Import save", { exact: true }).setInputFiles({
    name: "roundtrip.json",
    mimeType: "application/json",
    buffer: Buffer.from(content),
  });
  await page.getByRole("button", { name: "Estimate", exact: true }).click();
  await expect(page.locator(".total")).toHaveText("EUR 475.00");
  await expect(
    customLine.getByText("EUR 385.00", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Advanced calculation", exact: true })
    .click();
  await page.getByLabel("First date", { exact: true }).fill("2024-06-05");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(
    page.getByRole("heading", { name: "Record what you know" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Use annual estimate" }).click();
  await expect(page.locator(".total")).toHaveText("EUR 475.00");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: "test-results/assisted-mobile.png",
    fullPage: true,
  });
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".annual-audit")).toBeVisible();
  expect((await page.pdf()).length).toBeGreaterThan(3000);
  expect(requests).toEqual(["http://127.0.0.1:4173/"]);
  expect(consoleErrors).toEqual([]);
});

test("loads a version-pinned historical ECB snapshot from a local file", async ({
  page,
}) => {
  await page.goto("/");
  const snapshot = JSON.parse(
    await readFile(
      new URL("../../data/processed/ecb-usd.json", import.meta.url),
      "utf8",
    ),
  );
  snapshot.observations.pop();
  snapshot.metadata.count--;
  snapshot.metadata.last = snapshot.observations.at(-1)[0];
  snapshot.metadata.version =
    "ecb-usd-" +
    createHash("sha256")
      .update(JSON.stringify([snapshot.observations, snapshot.closures]))
      .digest("hex");
  const model = {
    version: 2,
    period: { from: START, to: DUE },
    dataset: snapshot.metadata.version,
    policy: {
      nisab: "lower",
      debt: "no-unpaid-deduction",
      hawl: "continuous",
      basis: "conservative",
      calendar: "tabular-civil",
      offsets: [0],
      fx: "exact",
      independent: false,
      paymentsComplete: true,
    },
    pools: [{ id: "main", name: "EUR", unit: "EUR", opening: "fresh" }],
    observations: [],
    constraints: [],
    flows: [],
    prices: [],
    continuity: [],
    events: [],
    payments: [],
    migrationNotes: [],
    annual: {
      schedule: "known",
      started: true,
      rows: [
        {
          date: DUE,
          wealth: { kind: "exact", value: { min: "8000", max: "8000" } },
          eligibility: "established",
          note: "",
        },
      ],
      interruptions: [],
    },
  };
  await page.getByLabel("Import save", { exact: true }).setInputFiles({
    name: "old.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(model)),
  });
  await expect(
    page.getByRole("heading", {
      name: "Original exchange-rate snapshot unavailable",
    }),
  ).toBeVisible();
  await page
    .getByLabel("Load original ECB snapshot", { exact: true })
    .setInputFiles({
      name: "ecb-usd.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(snapshot)),
    });
  await expect(page.getByText("Original ECB snapshot restored.")).toBeVisible();
  await page.getByRole("button", { name: "Estimate", exact: true }).click();
  await expect(page.locator(".total")).toHaveText("EUR 200.00");
});
