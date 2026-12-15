import type {
  InitDataVerificationSteps,
  StudioActionPayload,
  StudioStateBundle,
  StudioWorkerRequest,
  StudioWorkerResponse,
} from "../types/protocol.ts";

export interface DispatchOutcome {
  bundle: StudioStateBundle;
  customInspection?: InitDataVerificationSteps;
  notice?: string;
}

export class StudioWorkerClient {
  private readonly worker: Worker;
  private reqCounter = 0;
  private readonly pending = new Map<
    string,
    {
      resolve: (value: DispatchOutcome) => void;
      reject: (reason: Error) => void;
    }
  >();

  constructor() {
    this.worker = new Worker(new URL("./studio.worker.ts", import.meta.url), {
      type: "module",
      name: "telegram-miniapp-pglite-worker",
    });

    this.worker.addEventListener("message", (event: MessageEvent<StudioWorkerResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.requestId);
      if (!entry) return;
      this.pending.delete(msg.requestId);

      if (msg.ok) {
        entry.resolve({
          bundle: msg.bundle,
          customInspection: msg.customInspection,
          notice: msg.notice,
        });
      } else {
        const error = new Error(msg.error);
        (error as Error & { bundle?: StudioStateBundle }).bundle = msg.bundle;
        entry.reject(error);
      }
    });
  }

  dispatch(action: StudioActionPayload): Promise<DispatchOutcome> {
    this.reqCounter += 1;
    const requestId = `rpc-${this.reqCounter}-${Date.now()}`;
    const payload: StudioWorkerRequest = { requestId, action };

    return new Promise<DispatchOutcome>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      this.worker.postMessage(payload);
    });
  }

  terminate(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
