import type { LocalVmTarget } from "./container-computer.ts";
import type { ExternalRuntimeGrant } from "./external-runtime.ts";

export type InternalCapability = {
  botId: string;
  threadId: string;
  generation: string;
  depth: number;
  kind: "agents" | "connectors" | "computer" | "browser" | "hooks" | "phone" | "data" | "email" | "device" | "lent";
  skillAuthoring: boolean;
  createdBots: number;
  createdRooms?: number;
  openedRoomThreads?: number;
  openedThreads: number;
  orphanExpiresAt: number;
  localVmTarget?: LocalVmTarget;
  teamComputerId?: string; replay?: true; // minted by the server for a Skill Burger replay of this turn's computer: the gate count and journals leave it out
  /** Set only by the harness at attach; null: mounted, and the first call creates or wakes the cloud computer. */
  boxId?: string | null;
  browserSession?: string;
  roomHandoffId?: string;
  attachedFiles?: number;
  /** attach_file may also deliver files saved outside the conversation's folders. Never on a Cloud home or a hosted workspace. */
  deliversSavedFiles?: boolean;
  turnStartedAt?: number;
  roomPosts?: number;
  delegatedThisTurn?: Set<string>;
  externalRuntime?: ExternalRuntimeGrant;
  /** A Team Cloud member's own connected-apps bridge: their person key. */
  connectorsFor?: string;
  gmailDrafts?: Set<string>;
};
