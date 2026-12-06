import { bundled } from "../../src/dataset";
import { newSave } from "../../src/storage";
import type { Range, Save } from "../../src/schema";

export const START = "2024-07-08";
export const DUE = "2025-06-27";
export const fixed = (value: string): Range => ({ min: value, max: value });
export function example(total?: Range, from = START, to = DUE): Save {
  const value = newSave(to, from);
  value.policy.nisab = "gold";
  value.policy.paymentsComplete = true;
  value.pools[0].opening = "fresh";
  value.prices = [
    {
      id: "benchmark",
      kind: "gold",
      from,
      to,
      basis: "period",
      value: fixed("50"),
      source: "Synthetic test fixture",
    },
  ];
  if (total)
    value.constraints = [
      { id: "whole-period", poolId: "main", from, to, total, note: "" },
    ];
  return value;
}
export function observation(
  date: string,
  total: Range,
  id = "observation",
): Save["observations"][number] {
  return {
    id,
    poolId: "main",
    date,
    total,
    nettedDebt: false,
    assets: [],
    complete: false,
    note: "",
  };
}
export function credit(value: Range, date = DUE): Save["payments"][number] {
  return {
    id: "payment",
    poolId: "main",
    from: date,
    to: date,
    due: DUE,
    kind: "zakat",
    unit: "EUR",
    value,
    confirmed: true,
    note: "",
  };
}
export { bundled };
