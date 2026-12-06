import snapshot from "../data/processed/ecb-usd.json" with { type: "json" };
import type { FxDataset } from "./market";

export const bundled: FxDataset = snapshot;
