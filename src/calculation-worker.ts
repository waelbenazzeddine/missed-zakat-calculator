import { calculate, type Result } from "./engine";
import type { FxDataset, MetalDataset } from "./market";
import type { Save } from "./schema";
import { compareAnnual, type Comparison } from "./scenarios";

export type WorkerRequest = {
  model: Save;
  dataset: FxDataset;
  metals?: MetalDataset;
  mode?: "advanced" | "assisted";
};
export type WorkerReply =
  { result: Result } | { comparison: Comparison } | { error: string };

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  try {
    if (event.data.mode === "assisted") {
      self.postMessage({
        comparison: compareAnnual(
          event.data.model,
          event.data.dataset,
          event.data.metals,
        ),
      } satisfies WorkerReply);
      return;
    }
    self.postMessage({
      result: calculate(
        event.data.model,
        event.data.dataset,
        event.data.metals,
      ),
    } satisfies WorkerReply);
  } catch (issue) {
    self.postMessage({
      error:
        issue instanceof Error
          ? issue.message
          : "The calculation could not be completed.",
    } satisfies WorkerReply);
  }
});
