import { localDecimal, t, tr } from "./i18n";
const DAY_MS = 86_400_000;
const CIVIL_EPOCH = 1_948_440;
const UNIX_EPOCH = 2_440_588;
export type Hijri = { year: number; month: number; day: number };

export function ordinal(date: string): number {
  return Date.parse(date + "T00:00:00Z") / DAY_MS;
}

export function civil(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function isCivil(value: string): boolean {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "1900-01-01" ||
    value > "2199-12-31"
  )
    return false;
  const day = ordinal(value);
  return Number.isInteger(day) && civil(day) === value;
}

function firstOfYear(year: number): number {
  return (
    CIVIL_EPOCH -
    UNIX_EPOCH +
    354 * (year - 1) +
    Math.floor((3 + 11 * year) / 30)
  );
}

function firstOfMonth(year: number, month: number): number {
  return firstOfYear(year) + Math.ceil(29.5 * (month - 1));
}

export function monthLength(year: number, month: number): number {
  return month === 12
    ? firstOfYear(year + 1) - firstOfMonth(year, 12)
    : month % 2 === 1
      ? 30
      : 29;
}

export function toHijri(day: number, offset = 0): Hijri {
  const relative = day - offset - firstOfYear(1);
  const year = Math.floor((30 * relative + 10_646) / 10_631);
  let month = 1;
  while (month < 12 && firstOfMonth(year, month + 1) <= day - offset) month++;
  return { year, month, day: day - offset - firstOfMonth(year, month) + 1 };
}

export function fromHijri(hijri: Hijri, offset = 0): number {
  return firstOfMonth(hijri.year, hijri.month) + hijri.day - 1 + offset;
}

export function anniversary(anchor: Hijri, year: number, offset = 0): number {
  return fromHijri(
    {
      ...anchor,
      year,
      day: Math.min(anchor.day, monthLength(year, anchor.month)),
    },
    offset,
  );
}

export function displayHijri(day: number, offset = 0): string {
  const { year, month, day: date } = toHijri(day, offset);
  const months = [
    t("calendar.muharram"),
    t("calendar.safar"),
    t("calendar.rabi"),
    t("calendar.rabi_ii"),
    t("calendar.jumada"),
    t("calendar.jumada_ii"),
    t("calendar.rajab"),
    t("calendar.shaban"),
    t("calendar.ramadan"),
    t("calendar.shawwal"),
    t("calendar.dhu_al_qidah"),
    t("calendar.dhu_al_hijjah"),
  ];
  return (
    localDecimal(String(date)) +
    " " +
    months[month - 1] +
    " " +
    localDecimal(String(year)) +
    tr(" AH", " H", " هـ")
  );
}
