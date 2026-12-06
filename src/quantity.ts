export type Band = { lo: bigint; hi: bigint | null };
export const SCALE = 100_000_000n;
export const COST_SCALE = 40n * SCALE;
export const ZERO: Band = { lo: 0n, hi: 0n };
export const UNKNOWN: Band = { lo: 0n, hi: null };
export const OUNCE = 3_110_347_680n;

export function band(value: { min: string; max: string | null }): Band {
  return {
    lo: ticks(value.min),
    hi: value.max === null ? null : ticks(value.max),
  };
}

export function ticks(text: string): bigint {
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(8, "0"));
}

export const max = (a: bigint, b: bigint) => (a > b ? a : b);
export const min = (a: bigint, b: bigint) => (a < b ? a : b);
const floor = (numerator: bigint, denominator: bigint) =>
  numerator / denominator;
const ceil = (numerator: bigint, denominator: bigint) =>
  (numerator + denominator - 1n) / denominator;

export function point(value: bigint): Band {
  return { lo: value, hi: value };
}

export function intersect(a: Band, b: Band): Band {
  return {
    lo: max(a.lo, b.lo),
    hi: a.hi === null ? b.hi : b.hi === null ? a.hi : min(a.hi, b.hi),
  };
}

export function union(a: Band, b: Band): Band {
  return {
    lo: min(a.lo, b.lo),
    hi: a.hi === null || b.hi === null ? null : max(a.hi, b.hi),
  };
}

export function add(a: Band, b: Band): Band {
  return {
    lo: a.lo + b.lo,
    hi: a.hi === null || b.hi === null ? null : a.hi + b.hi,
  };
}

export function factor(value: Band, amount: bigint): Band {
  if (amount === 0n) return ZERO;
  return {
    lo: value.lo * amount,
    hi: value.hi === null ? null : value.hi * amount,
  };
}

export function ratio(value: Band, n: bigint, d: bigint): Band {
  if (n === 0n) return ZERO;
  return {
    lo: floor(value.lo * n, d),
    hi: value.hi === null ? null : ceil(value.hi * n, d),
  };
}

export function product(a: Band, b: Band): Band {
  if (a.hi === 0n || b.hi === 0n) return ZERO;
  return {
    lo: floor(a.lo * b.lo, SCALE),
    hi: a.hi === null || b.hi === null ? null : ceil(a.hi * b.hi, SCALE),
  };
}

export function deduct(value: Band, deduction: Band): Band {
  return {
    lo: deduction.hi === null ? 0n : max(0n, value.lo - deduction.hi),
    hi: value.hi === null ? null : max(0n, value.hi - deduction.lo),
  };
}

export function cappedCredit(value: Band, credit: Band): Band {
  return {
    lo: min(value.lo, credit.lo),
    hi:
      value.hi === null
        ? credit.hi
        : credit.hi === null
          ? value.hi
          : min(value.hi, credit.hi),
  };
}

export function displayAmount(
  value: bigint,
  scale: bigint,
  places: number,
  roundUp = false,
): string {
  const decimal = 10n ** BigInt(places);
  const units = roundUp
    ? ceil(value * decimal, scale)
    : floor(value * decimal, scale);
  const whole = (units / decimal).toLocaleString("en-US");
  return places
    ? whole + "." + (units % decimal).toString().padStart(places, "0")
    : whole;
}

export function exactPlaces(
  value: bigint,
  scale: bigint,
  minimum: number,
): number {
  let decimal = 10n ** BigInt(minimum);
  while ((value * decimal) % scale) decimal *= 10n;
  return decimal.toString().length - 1;
}
