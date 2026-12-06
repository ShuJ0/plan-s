// Team setup — a Chief proposing bots, and the deletions a team asks for — is a Cloud feature this server does not
// ship (#14). The internal tools still call it, so every request is answered "blocked" with the same sentence: nothing
// is proposed, nothing is applied, and the caller is told why rather than reading a shape it can't use.
import { describe, expect, it } from "vitest";

import { TeamSetupRequestService } from "./team-setup-requests.ts";

const deps = { store: {}, autoApply: false, canPersist: true, validateTarget: () => null };
const service = new TeamSetupRequestService(deps);
const sentence = "Team setup is not available on this server.";

describe("team setup on a server that does not ship it", () => {
  it("blocks a plan and a deletion with the same words, never applying or proposing either", async () => {
    for (const call of [
      () => service.submit({ botId: "chief", threadId: "thread-1", plan: { operations: [{ action: "create", key: "create_bot" }] } }),
      () => service.submitDeletion({ botId: "chief", threadId: "thread-1", targetBotId: "specialist", reason: "duplicate" }),
    ]) {
      expect(await call()).toEqual({ state: "blocked", detail: sentence });
    }
  });

  it("claims no card to undo, and says why instead of settling one", async () => {
    expect(await service.undo({ botId: "chief", threadId: "thread-1", requestId: "r1", behavior: "allow" }))
      .toEqual({ claimed: false, state: "invalid", error: sentence, status: 409 });
  });

  it("resolves no card: there is none to send", async () => {
    expect(await service.resolve({ botId: "chief", threadId: "thread-1", requestId: "r1", behavior: "allow" })).toBeNull();
  });
});
