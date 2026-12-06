import { calculate, type Result } from "./engine";
import type { FxDataset, MetalDataset } from "./market";
import type { Save } from "./schema";

export type WorkerRequest = {
  model: Save;
  dataset: FxDataset;
  metals?: MetalDataset;
};
export type WorkerReply = { result: Result } | { error: string };

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  try {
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
