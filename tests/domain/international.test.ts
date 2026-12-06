import { afterEach, describe, expect, it } from "vitest";
import {
  currencyLocked,
  estimateAnnual,
  newAnnualRow,
  prepareAnnual,
} from "../../src/annual";
import { annualExchangeData } from "../../src/dataset";
import {
  chooseLanguage,
  decimalInput,
  isolate,
  localDecimal,
  pluralText,
  setLanguage,
  t,
} from "../../src/i18n";
import { historicalRate } from "../../src/market";
import { messages } from "../../src/messages";
import { COST_SCALE, SCALE } from "../../src/quantity";
import { compareAnnual } from "../../src/scenarios";
import { saveSchema } from "../../src/schema";
import { readSave } from "../../src/storage";
import { bundled, credit, example, fixed } from "./fixtures";

const firstReference = "1999-01-04";

function nativeExample(value: string) {
  const model = example(undefined, "1998-01-15", firstReference);
  model.annual = {
    currency: "GBP",
    currencyDataset: annualExchangeData.GBP.metadata.version,
    started: true,
    schedule: "estimate",
    rows: [
      {
        ...newAnnualRow(firstReference, false),
        wealth: { kind: "exact", value: fixed(value) },
      },
    ],
    interruptions: [],
  };
  return model;
}

describe("historical currency", () => {
  it("uses the published ECB quotations and the documented closure convention", () => {
    expect(
      historicalRate(annualExchangeData.GBP, firstReference, false)?.rate,
    ).toBe(71_110_000n);
    expect(
      historicalRate(annualExchangeData.CAD, firstReference, false)?.rate,
    ).toBe(180_040_000n);
    expect(
      historicalRate(annualExchangeData.CHF, firstReference, false)?.rate,
    ).toBe(161_680_000n);
    expect(
      historicalRate(annualExchangeData.CHF, "2015-01-15", false)?.rate,
    ).toBe(102_800_000n);
    expect(
      historicalRate(annualExchangeData.GBP, "1999-01-03", true),
    ).toBeUndefined();
    expect(
      historicalRate(annualExchangeData.GBP, "1999-01-09", true)?.date,
    ).toBe("1999-01-08");
    expect(
      historicalRate(annualExchangeData.GBP, "1999-01-09", false),
    ).toBeUndefined();
  });

  it("values Nisab in GBP and credits a linked GBP payment without converting the obligation", () => {
    const model = nativeExample("4000");
    model.payments = [
      {
        ...credit(fixed("25"), firstReference),
        due: firstReference,
        unit: "GBP",
      },
    ];
    const result = compareAnnual(
      model,
      bundled,
      undefined,
      annualExchangeData.GBP,
    ).central.report;
    // At 50 EUR/gram, 85 g × 50 EUR/g × 0.7111 GBP/EUR = 3,022.175 GBP.
    expect(result.rows[0].threshold?.band).toEqual({
      lo: 302_217_500_000n,
      hi: 302_217_500_000n,
    });
    expect(result.rows[0].credit).toBe(25n * COST_SCALE);
    expect(result.total).toBe(75n * COST_SCALE);
    expect(currencyLocked(model)).toBe(true);
    expect(readSave(JSON.stringify(model))).toEqual(model);
  });

  it("declines missing or mismatched FX and cross-currency settlement", () => {
    const model = nativeExample("4000");
    expect(
      prepareAnnual(model, bundled, undefined, annualExchangeData.CAD).issue,
    ).toBeTruthy();
    const empty = { ...annualExchangeData.GBP, observations: [] };
    expect(
      compareAnnual(model, bundled, undefined, empty).central.report.rows[0],
    ).toMatchObject({ missing: "valuation" });
    model.payments = [
      {
        ...credit(fixed("25"), firstReference),
        due: firstReference,
        unit: "CAD",
      },
    ];
    expect(
      compareAnnual(model, bundled, undefined, annualExchangeData.GBP).central
        .report.total,
    ).toBeUndefined();
    expect(
      saveSchema.safeParse({
        ...model,
        annual: { ...model.annual, currency: "SAR" },
      }).success,
    ).toBe(false);
    expect(
      saveSchema.safeParse({
        ...model,
        annual: {
          ...model.annual,
          currencyDataset: annualExchangeData.CHF.metadata.version,
        },
      }).success,
    ).toBe(false);
  });
});

describe("locale-independent money", () => {
  afterEach(() => setLanguage("en"));

  it("checks every catalog entry has the same interpolation parameters in all three languages", () => {
    const parameters = (message: string) =>
      [...new Set(message.match(/\{\d+\}/g) ?? [])].sort();
    for (const [id, [en, fr, ar]] of Object.entries(messages)) {
      expect(fr.trim(), id).not.toBe("");
      expect(ar.trim(), id).not.toBe("");
      expect(parameters(fr), id).toEqual(parameters(en));
      expect(parameters(ar), id).toEqual(parameters(en));
    }
    expect(chooseLanguage(["pt-BR", "fr-CA"])).toBe("fr");
    setLanguage("ar");
    expect(t("annual-ui.edit_savings_for", firstReference)).toContain(
      isolate(firstReference),
    );
  });

  it("normalizes localized decimals exactly and rejects irregular grouping", () => {
    expect(decimalInput("12\u202f345,12000001", "fr")).toBe("12345.12000001");
    expect(decimalInput("١٢٬٣٤٥٫١٢٠٠٠٠٠١", "ar")).toBe("12345.12000001");
    expect(decimalInput("١٢٬٣٤", "ar")).toBe("12٬34");
    expect(decimalInput("12,345.12", "fr")).toBe("12,345.12");
    expect(localDecimal("12345.12000001", true, "fr")).toBe(
      "12\u202f345,12000001",
    );
    setLanguage("ar");
    expect(
      pluralText(2, {
        en: { other: "{0} dates" },
        fr: { other: "{0} dates" },
        ar: { two: "تاريخان", other: "{0} من التواريخ" },
      }),
    ).toBe("تاريخان");
  });

  it("preserves assessment, exact known date, threshold and stored data under language changes", () => {
    const model = nativeExample("4000");
    const baseline = JSON.stringify(model);
    const totals = (["en", "fr", "ar"] as const).map((locale) => {
      setLanguage(locale);
      return estimateAnnual(
        model,
        bundled,
        undefined,
        prepareAnnual(model, bundled, undefined, annualExchangeData.GBP),
      );
    });
    expect(
      totals.map(({ total, status, rows }) => [
        total,
        status,
        rows[0].date,
        rows[0].threshold?.band.lo,
      ]),
    ).toEqual(
      Array(3).fill([
        100n * COST_SCALE,
        "estimate",
        firstReference,
        3_022n * SCALE + 17_500_000n,
      ]),
    );
    expect(JSON.stringify(model)).toBe(baseline);
    expect(
      readSave(JSON.stringify(example())).annual?.currency,
    ).toBeUndefined();
  });
});
