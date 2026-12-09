import type { EventWriter } from "../routes/event-feed.ts";
import type { SessionRecord } from "../sessions.ts";
import type { StreamSeen, Viewer } from "../bot-visibility.ts";
import type { AskViewer } from "./team-owners.ts";

export interface SseClient extends EventWriter {
  admin: boolean;
  /** On a Team Cloud, who the stream is for: its config frames carry that person's own profile. */
  person?: SessionRecord;
  screens: boolean; /** Takes bot frames that carry only the changed thread (`?frames=thread`). */ threadFrames: boolean;
  appWindow: boolean;
  /** Revoking or expiring this session must end the stream, not just future requests. */
  sessionId?: string;
  viewer: Viewer;
  seen: StreamSeen;
  ask: AskViewer;
}

export type StreamView = Pick<SseClient, "admin" | "person" | "viewer" | "seen" | "ask">;
