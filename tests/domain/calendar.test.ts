import fc from "fast-check";
import { expect, it } from "vitest";
import {
  anniversary,
  civil,
  fromHijri,
  isCivil,
  monthLength,
  ordinal,
  toHijri,
} from "../../src/calendar";

const fixtures = [
  ["2024-03-11", 1445, 9],
  ["2024-04-10", 1445, 10],
  ["2024-07-08", 1446, 1],
  ["2025-03-01", 1446, 9],
  ["2025-03-31", 1446, 10],
  ["2025-06-27", 1447, 1],
  ["2026-02-18", 1447, 9],
  ["2026-03-20", 1447, 10],
  ["2026-06-17", 1448, 1],
] as const;
it.each(fixtures)(
  "matches the published USNO observance on %s",
  (date, year, month) => {
    expect(toHijri(ordinal(date))).toEqual({ year, month, day: 1 });
    expect(civil(fromHijri({ year, month, day: 1 }))).toBe(date);
  },
);

it("agrees with ICU's separate civil calendar and round-trips across Gregorian centuries", () => {
  const formatter = new Intl.DateTimeFormat("en-u-ca-islamic-civil", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    timeZone: "UTC",
  });
  fc.assert(
    fc.property(
      fc.integer({ min: ordinal("1900-01-01"), max: ordinal("2199-12-31") }),
      (day) => {
        const fields = Object.fromEntries(
          formatter
            .formatToParts(new Date(day * 86_400_000))
            .map(({ type, value }) => [type, Number(value)]),
        );
        expect(toHijri(day)).toEqual({
          year: fields.year,
          month: fields.month,
          day: fields.day,
        });
        for (const shift of [-2, 0, 2])
          expect(fromHijri(toHijri(day, shift), shift)).toBe(day);
      },
    ),
    { numRuns: 1000 },
  );
  for (let index = 0; index < 14_000; index++) {
    const day = ordinal("1988-01-01") + index;
    expect(fromHijri(toHijri(day))).toBe(day);
  }
  expect(isCivil("2000-02-29")).toBe(true);
  expect(isCivil("2100-02-29")).toBe(false);
});

it("preserves the intended 30th of Dhu al-Hijjah after a 29-day year", () => {
  const anchor = { year: 1445, month: 12, day: 30 };
  expect(monthLength(1445, 12)).toBe(30);
  expect(monthLength(1446, 12)).toBe(29);
  expect(toHijri(anniversary(anchor, 1446))).toEqual({
    year: 1446,
    month: 12,
    day: 29,
  });
  expect(toHijri(anniversary(anchor, 1447))).toEqual({
    year: 1447,
    month: 12,
    day: 30,
  });
});
