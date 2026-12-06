// Team setup — a Chief proposing bots for its team, and the deletions a team asks for — is a Cloud feature this server
// does not ship (#14). The internal tools (`POST /api/internal/team-setup-requests`, `.../bot-deletion-requests`) still
// accept the call, so this service answers every one of them "blocked" with one sentence: the caller is told why, and
// nothing is proposed, applied or settled. It is a stand-in for the Cloud-only service #14 deleted, kept as the seam
// server/index.ts calls it through; a build that ships team setup substitutes its own service here.
const NOT_HERE = "Team setup is not available on this server.";

export class TeamSetupRequestService {
  /** `deps` is accepted and deliberately unread: there is nothing here to read it for. */
  constructor(_deps: unknown) {}

  /** No card of this server's to settle: the route reports it as nothing sent. */
  async resolve(_args: unknown): Promise<null> {
    return null;
  }

  /** Nothing was claimed, so an undo answers as an invalid request rather than pretending to reverse one. */
  async undo(_args: unknown): Promise<{ claimed: false; state: "invalid"; error: string; status: number }> {
    return { claimed: false, state: "invalid", error: NOT_HERE, status: 409 };
  }

  /** `any`, as the Cloud service's answer was: server/index.ts reads `.state`, `.requestId` and `.result` off it. */
  async submit(_args: unknown): Promise<any> {
    return { state: "blocked", detail: NOT_HERE };
  }

  async submitDeletion(_args: unknown): Promise<any> {
    return { state: "blocked", detail: NOT_HERE };
  }
}
