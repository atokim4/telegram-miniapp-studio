import type { StudioWorkerRequest, StudioWorkerResponse } from "../types/protocol.ts";
import { StudioBackendEngine } from "./engine.ts";

const engine = new StudioBackendEngine();
let queue: Promise<void> = Promise.resolve();

self.addEventListener("message", (event: MessageEvent<StudioWorkerRequest>) => {
  const req = event.data;
  if (!req || typeof req.requestId !== "string") return;

  queue = queue.then(async () => {
    try {
      const { bundle, customInspection, notice } = await engine.dispatch(req.action);
      const response: StudioWorkerResponse = {
        requestId: req.requestId,
        ok: true,
        bundle,
        customInspection,
        notice,
      };
      self.postMessage(response);
    } catch (err) {
      let fallbackBundle;
      try {
        const db = await engine.ensureInitialized();
        fallbackBundle = await engine.buildBundle(db);
      } catch {
        fallbackBundle = undefined;
      }
      const response: StudioWorkerResponse = {
        requestId: req.requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        bundle: fallbackBundle,
      };
      self.postMessage(response);
    }
  });
});
