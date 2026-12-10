// One /api/internal request past the capability gates, and one stage of its ordered dispatch.
import type { IncomingMessage, ServerResponse } from "node:http";

import type { json, readBody } from "../../harness/http.ts";
import type { InternalCapability } from "../../internal-capability.ts";
import type { RequestAuth } from "../../request-auth.ts";
import type { RoutineManager } from "../../routines.ts";
import type { BotRecord } from "../../store.ts";
import type { InternalRouteDeps } from "./deps.ts";

/** Everything a stage may read. The capability and its sender are already authenticated. */
export interface InternalRequest {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
  readonly path: string;
  readonly method: string;
  readonly auth: RequestAuth;
  /** Records that this request was answered; every stage and leaf answers through it. */
  readonly json: typeof json;
  readonly readBody: typeof readBody;
  readonly internalCapability: InternalCapability;
  readonly internalSender: BotRecord;
  readonly routines: RoutineManager | null;
  readonly deps: InternalRouteDeps;
  readInternalBody(): Promise<any>;
  requireActiveInternalCapability(): void;
  /** The turn's call signals, made once on first use so a request that stops earlier never makes one. */
  callSignal(): AbortSignal;
  delegatedThisTurn(taskId: string): void;
  answered(): boolean;
}

/** A stage answers by writing the response (its `json` call, or the response itself) and may fall through; the
 * dispatcher stops at the first stage that answered, and the first stage that writes without returning still counts. */
export type InternalStage = (request: InternalRequest) => Promise<void>;

const wrote = (request: InternalRequest) => request.res.headersSent || request.res.writableEnded;

/** True means stop dispatching: a stage answered this request. */
export async function dispatchInternalStages(
  stages: readonly InternalStage[],
  request: InternalRequest,
): Promise<boolean> {
  for (const stage of stages) {
    await stage(request);
    if (request.answered() || wrote(request)) return true;
  }
  return false;
}
