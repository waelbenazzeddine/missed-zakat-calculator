import snapshot from "../data/processed/ecb-usd.json" with { type: "json" };
import nbu from "../data/processed/nbu-metals.json" with { type: "json" };
import gbp from "../data/processed/ecb-gbp.json" with { type: "json" };
import cad from "../data/processed/ecb-cad.json" with { type: "json" };
import chf from "../data/processed/ecb-chf.json" with { type: "json" };
import type { FxDataset, MetalDataset } from "./market";

export const bundled: FxDataset = snapshot;
export const bundledMetals = nbu as MetalDataset & typeof nbu;
export const annualExchangeData = {
  GBP: gbp,
  CAD: cad,
  CHF: chf,
} satisfies Record<string, FxDataset>;
