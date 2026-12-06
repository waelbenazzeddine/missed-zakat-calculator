import snapshot from "../data/processed/ecb-usd.json" with { type: "json" };
import nbu from "../data/processed/nbu-metals.json" with { type: "json" };
import type { FxDataset, MetalDataset } from "./market";

export const bundled: FxDataset = snapshot;
export const bundledMetals = nbu as MetalDataset & typeof nbu;
