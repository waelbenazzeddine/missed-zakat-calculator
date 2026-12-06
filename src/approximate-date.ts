import { diagnostic } from "./i18n";
import { civil, fromHijri, isCivil, monthLength, ordinal } from "./calendar";

export type DateWindow = {
  kind: "gregorian" | "hijri" | "month" | "year" | "range";
  from: string;
  to: string;
  preferred?: string;
  hijri?: { year: number; month: number; day: number; offset: number };
};

export function workingDate(
  window: DateWindow,
  side: "early" | "central" | "late" = "central",
) {
  return side === "early"
    ? window.from
    : side === "late"
      ? window.to
      : (window.preferred ??
        civil(Math.floor((ordinal(window.from) + ordinal(window.to)) / 2)));
}

export function reviewStart(window: DateWindow, through: string) {
  const to = window.to < through ? window.to : through;
  return workingDate({
    ...window,
    to,
    preferred:
      window.preferred && window.preferred <= to ? window.preferred : undefined,
  });
}

export function parseDateWindow(
  raw: string,
  preferred = "",
  offset = 0,
): DateWindow {
  const value = raw.trim();
  let window: DateWindow;
  const hijri = /^AH (\d{4})-(\d{2})-(\d{2})$/i.exec(value);
  if (hijri) {
    const [, y, m, d] = hijri;
    const [year, month, day] = [Number(y), Number(m), Number(d)];
    if (month < 1 || month > 12 || day < 1 || day > monthLength(year, month))
      throw new Error(
        diagnostic("approximate-date.enter_valid_civil_hijri_date"),
      );
    const actual = civil(fromHijri({ year, month, day }, offset));
    window = {
      kind: "hijri",
      from: actual,
      to: actual,
      hijri: { year, month, day, offset },
    };
  } else if (isCivil(value)) {
    window = { kind: "gregorian", from: value, to: value };
  } else if (/^\d{4}$/.test(value)) {
    window = { kind: "year", from: value + "-01-01", to: value + "-12-31" };
  } else if (/^\d{4}-\d{2}$/.test(value) && isCivil(value + "-01")) {
    const next = new Date(value + "-01T00:00:00Z");
    next.setUTCMonth(next.getUTCMonth() + 1);
    window = {
      kind: "month",
      from: value + "-01",
      to: civil(next.getTime() / 86_400_000 - 1),
    };
  } else {
    const limits = value.split(/\s+to\s+/i);
    if (limits.length !== 2)
      throw new Error(
        diagnostic("approximate-date.enter_yyyy_mm_dd_yyyy_mm_yyyy"),
      );
    window = { kind: "range", from: limits[0], to: limits[1] };
  }
  if (!isCivil(window.from) || !isCivil(window.to) || window.from > window.to)
    throw new Error(
      diagnostic(
        "approximate-date.enter_ordered_dates_within_the_supported_gregorian",
      ),
    );
  if (preferred) {
    if (!isCivil(preferred) || preferred < window.from || preferred > window.to)
      throw new Error(
        diagnostic("approximate-date.the_preferred_date_must_be_within_the"),
      );
    window.preferred = preferred;
  }
  return window;
}

export function dateWindowText(window: DateWindow): string {
  if (window.kind === "hijri" && window.hijri) {
    const { year, month, day } = window.hijri;
    return (
      "AH " +
      [year, month, day]
        .map((value, i) => String(value).padStart(i ? 2 : 4, "0"))
        .join("-")
    );
  }
  if (window.kind === "year") return window.from.slice(0, 4);
  if (window.kind === "month") return window.from.slice(0, 7);
  return window.kind === "range"
    ? window.from + " to " + window.to
    : window.from;
}

export function validDateWindow(window: DateWindow): boolean {
  try {
    const parsed = parseDateWindow(
      dateWindowText(window),
      window.preferred,
      window.hijri?.offset,
    );
    return (
      parsed.kind === window.kind &&
      parsed.from === window.from &&
      parsed.to === window.to &&
      Boolean(window.hijri) === (parsed.kind === "hijri")
    );
  } catch {
    return false;
  }
}

export function candidateDates(window: DateWindow, maximum = 366) {
  const start = ordinal(window.from);
  const end = ordinal(window.to);
  const length = end - start + 1;
  if (length <= maximum)
    return {
      dates: Array.from({ length }, (_, i) => civil(start + i)),
      exhaustive: true,
    };
  const working = workingDate(window);
  const dates = new Set([working]);
  for (let i = 0; i < maximum; i++)
    dates.add(civil(start + Math.round(((end - start) * i) / (maximum - 1))));
  return { dates: [...dates].sort(), exhaustive: false };
}
