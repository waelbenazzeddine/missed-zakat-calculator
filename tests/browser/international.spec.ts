import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { DUE, START, credit, example, fixed } from "../domain/fixtures";

const language = (page: Page) => page.locator("#language-control");

test("moves keyboard focus through visible header controls and keeps wide figures inside their table", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to calculator" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Import save", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Export save", exact: true }),
  ).toBeFocused();
  const fixture = example();
  fixture.annual = {
    started: true,
    schedule: "known",
    interruptions: [],
    rows: [
      {
        date: DUE,
        note: "",
        eligibility: "established",
        wealth: { kind: "exact", value: fixed("999999999999999.99999999") },
      },
    ],
  };
  await page.getByLabel("Import save", { exact: true }).setInputFiles({
    name: "high-precision.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await page.getByRole("button", { name: "Estimate", exact: true }).click();
  await expect(page.locator(".assessment-scroll")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBe(375);
  const dimensions = await page
    .locator(".assessment-scroll")
    .evaluate((scroller) => [scroller.clientWidth, scroller.scrollWidth]);
  expect(dimensions[1]).toBeGreaterThan(dimensions[0]);
  await expect(page.locator(".assessment-scroll")).toHaveAttribute(
    "tabindex",
    "0",
  );
  fixture.annual.rows[0].wealth!.value = fixed("4000000");
  await page.getByLabel("Import save", { exact: true }).setInputFiles({
    name: "six-figure.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await page.getByRole("button", { name: "Estimate", exact: true }).click();
  const amount = page.locator(".assessment-amount");
  await expect(amount).toHaveText("EUR 100,000.00");
  expect(
    await amount.evaluate((cell) => {
      const line = document.createRange();
      line.selectNodeContents(cell);
      return line.getClientRects().length;
    }),
  ).toBe(1);
});

test("inspects populated layouts across viewports, languages and themes", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const second = "2026-06-17";
  const fixture = example(undefined, START, second);
  fixture.annual = {
    schedule: "known",
    started: true,
    rows: [DUE, second].map((date, index) => ({
      date,
      note: "",
      eligibility: "established",
      wealth: { kind: "exact", value: fixed(index ? "10000" : "8000") },
    })),
    interruptions: [],
  };
  fixture.payments = [credit(fixed("35"))];
  await page.goto("/");
  await page.getByLabel("Import save", { exact: true }).setInputFiles({
    name: "review.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await page.getByRole("button", { name: "Estimate", exact: true }).click();
  await expect(page.locator(".total")).toHaveText("EUR 415.00");
  for (const locale of ["en", "fr", "ar"]) {
    await language(page).selectOption(locale);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.locator(".total")).toBeVisible();
    await page.evaluate(async () => await document.fonts.ready);
    for (const theme of ["light", "dark"]) {
      if ((await page.locator("html").getAttribute("data-theme")) !== theme)
        await page.locator("#theme-control").click();
      for (const width of [375, 430, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 980 });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBe(width);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          path: testInfo.outputPath(`estimate-${locale}-${theme}-${width}.png`),
        });
      }
    }
  }
});

async function savedModel(page: Page, name: string) {
  const ready = page.waitForEvent("download");
  await page.getByRole("button", { name, exact: true }).click();
  const file = await ready;
  return JSON.parse(await readFile(await file.path(), "utf8"));
}

test("switches languages through a GBP workflow, preserves unsaved input and saves, and prints in Arabic", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Calculation currency").selectOption("GBP");
  await page.getByLabel("First date or year").fill(START);
  await page.getByLabel("Review through").fill(DUE);
  await page.getByLabel("Assessment dates").selectOption("known");
  await language(page).selectOption("fr");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(page.getByLabel("Devise du calcul")).toHaveValue("GBP");
  await expect(page.getByLabel("Date ou année de début")).toHaveValue(START);
  await page.getByRole("button", { name: "Passer à l’épargne" }).click();
  await page.getByLabel("Échéance réelle", { exact: true }).fill(DUE);
  await page.getByRole("button", { name: "Ajouter l’échéance" }).click();
  await page.getByLabel("Précision du montant").selectOption("exact");
  await page
    .getByLabel("Épargne ou montant minimal (GBP)")
    .fill("8\u202f000,50");
  await language(page).selectOption("ar");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByLabel(/المدخرات أو الحدّ الأدنى/)).toHaveValue(
    "٨٠٠٠٫٥٠",
  );
  await page.getByLabel(/المدخرات أو الحدّ الأدنى/).fill("٨٬٠٠٠٫٥٠");
  await page.getByRole("button", { name: "حفظ المدخرات" }).click();
  await page.getByRole("button", { name: "التقدير", exact: true }).click();
  await expect(page.locator(".total")).toContainText("٢٠٠٫٠١");
  await expect(page.locator(".total")).toContainText("GBP");
  await expect(page.locator(".annual-audit table")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(
    page.getByRole("heading", { name: "تقدير الزكاة المتبقية" }),
  ).toBeVisible();
  await expect(page.locator(".annual-audit table")).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  const ar = await savedModel(page, "تصدير نسخة الحفظ");
  await language(page).selectOption("en");
  await expect(page.locator(".total")).toHaveText("GBP 200.01");
  const en = await savedModel(page, "Export save");
  expect(ar).toEqual(en);
  expect(en.annual).toMatchObject({
    currency: "GBP",
    rows: [{ wealth: { value: { min: "8000.50", max: "8000.50" } } }],
  });
  await page.getByRole("button", { name: "Period", exact: true }).click();
  await expect(page.getByLabel("Calculation currency")).toBeDisabled();
  await language(page).selectOption("ar");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("[name=currency]")).toHaveValue("EUR");
});

test("uses Arabic-Indic date input and localized validation", async ({
  page,
}) => {
  await page.goto("/");
  await language(page).selectOption("ar");
  await page.getByLabel("تاريخ البداية أو سنتها").fill("٢٠٢٤-١٣");
  await page.getByRole("button", { name: "متابعة إلى المدخرات" }).click();
  await expect(page.getByRole("alert")).toContainText("أدخل");
  await page.getByLabel("تاريخ البداية أو سنتها").fill("٢٠٢٤-٠٧");
  await page.getByLabel("المراجعة حتى تاريخ").fill("2026-06-17");
  await page.getByRole("button", { name: "متابعة إلى المدخرات" }).click();
  await expect(
    page.getByRole("heading", { name: "المدخرات السابقة" }),
  ).toBeVisible();
  await expect(page.getByText("٩ المحرّم ١٤٤٧ هـ")).toBeVisible();
});

test("runs the actual standalone build with embedded identity, local fonts and paused motion offline", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    offline: true,
    locale: "fr-FR",
    viewport: { width: 375, height: 812 },
  });
  const page = await context.newPage();
  const requests: string[] = [];
  const consoleErrors: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  try {
    await page.goto(new URL("../../dist/index.html", import.meta.url).href);
    await expect(page.locator("html")).toHaveAttribute("lang", "fr");
    await expect(page.locator("img.identity")).toHaveAttribute(
      "src",
      /^data:image\/svg\+xml/,
    );
    await expect(page.locator("link[rel=icon]")).toHaveAttribute(
      "href",
      /^data:image\/svg\+xml/,
    );
    const header = page.locator(".masthead");
    await expect
      .poll(() =>
        header.evaluate(
          (node) => getComputedStyle(node, "::before").animationDuration,
        ),
      )
      .toBe("22s");
    await page.locator("#motion-control").click();
    await expect
      .poll(() =>
        header.evaluate(
          (node) => getComputedStyle(node, "::before").animationPlayState,
        ),
      )
      .toBe("paused");
    await page.reload();
    await expect(page.locator("#motion-control")).toHaveAccessibleName(
      "Reprendre l’animation",
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(page.locator("#motion-control")).toBeDisabled();
    await expect
      .poll(() =>
        header.evaluate(
          (node) => getComputedStyle(node, "::before").animationName,
        ),
      )
      .toBe("none");
    await language(page).selectOption("ar");
    const loaded = await page.evaluate(async () => {
      const latin = await document.fonts.load('400 16px "Inter"', "Taharri");
      const arabic = await document.fonts.load(
        '400 16px "IBM Plex Sans Arabic"',
        "الزكاة",
      );
      return [latin.length, arabic.length];
    });
    expect(loaded).toEqual([1, 1]);
    expect(requests).toEqual([]);
    expect(consoleErrors).toEqual([]);
    await page.screenshot({
      path: testInfo.outputPath("offline-mobile-rtl.png"),
    });
  } finally {
    await context.close();
  }
});
import { Buffer } from "node:buffer";
