// GET and PUT /api/me: a person's own profile on a Team Cloud (people-about.ts): the name and picture they go by and their
// "About you", read into their own turns only, with the address of their verified sign-in. On a self-hosted server the one
// profile (Settings → You and your bots → About you) is the owner's, and each signed-in person only chooses the name they go by here. Anywhere
// else this answers 404.
import { botAvatarUrlSchema } from "../../shared/bot-avatar.ts";
import type { CloudTeam } from "../cloud-team.ts";
import type { MemberProfile, MemberProfilePatch } from "../host/cloud-team-host.ts";
import { ABOUT_ME_MAX, PERSON_NAME_MAX, type SeedField } from "../people-about.ts";
import { cleanDisplayName, DISPLAY_NAME_MAX, type PersonNames } from "../host/person-names.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { SessionRecord } from "../sessions.ts";
import type { RouteEntry, RouteEntryHandler } from "./table.ts";

export interface MeRouteDeps {
  team: CloudTeam | null;
  session(auth: RequestAuth): SessionRecord | null;
  profile(session: SessionRecord): MemberProfile;
  save(session: SessionRecord, patch: MemberProfilePatch): MemberProfile;
  /** `fillEmpty`: the desktop app's one-time seed from the person's own computer (seedMemberProfile). */
  seed(session: SessionRecord, offer: { name?: string; avatarUrl?: string }): { profile: MemberProfile; filled: SeedField[] };
  seeded(session: SessionRecord): SeedField[];
  /** After a save: the person's own windows and phones show it. */
  changed(): void;
  /** On a self-hosted server: the names people chose, and what each is called now (`shownAs`). Null anywhere else. */
  names?: { store: PersonNames; shownAs(session: SessionRecord): string } | null;
  /** About me lives in the Hindsight user bank; team reads override the frozen about.json text. */
  readAboutMe?(auth: RequestAuth): Promise<string>;
}

export function createMeRoutes(deps: MeRouteDeps): RouteEntry[] {
  const selfHosted: RouteEntryHandler = async ({ req, res, method, auth, json, readBody }) => {
    const session = deps.session(auth);
    if (!session) return json(res, 404, { error: "This computer goes by the name in Settings → You and your bots → About you." });
    const { store, shownAs } = deps.names!;
    if (method === "PUT") {
      const body = await readBody(req, 8 * 1024);
      const given = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).displayName : undefined;
      if (typeof given !== "string") return json(res, 400, { error: "send { displayName }: the name you go by here, or \"\" to clear it" });
      const name = given.trim() ? cleanDisplayName(given) : null;
      if (given.trim() && !name) return json(res, 400, { error: `Your name is at most ${DISPLAY_NAME_MAX} characters, without control characters` });
      store.save(session, name);
    } else if (method !== "GET") return json(res, 405, { error: "method not allowed" });
    return json(res, 200, { displayName: store.of(session) ?? "", shownAs: shownAs(session) });
  };
  const teamMember: RouteEntryHandler = async ({ req, res, method, auth, json, readBody }) => {
    if (!deps.team) return json(res, 404, { error: "not found" });
    const session = deps.session(auth);
    if (!session) return json(res, 403, { error: "Sign in to this team to have a profile." });
    const team = { id: deps.team.id, name: deps.team.name };
    if (method === "GET") {
      const profile = deps.profile(session);
      const aboutMe = deps.readAboutMe ? await deps.readAboutMe(auth) : profile.aboutMe;
      return json(res, 200, { team, ...profile, aboutMe, seeded: deps.seeded(session) });
    }
    if (method !== "PUT") return json(res, 405, { error: "method not allowed" });
    const body = await readBody(req, 64 * 1024);
    const given = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
    const patch: MemberProfilePatch = {};
    for (const key of ["aboutMe", "name", "avatarUrl"] as const) {
      if (given[key] === undefined) continue;
      if (typeof given[key] !== "string") return json(res, 400, { error: `${key} must be text` });
      patch[key] = given[key];
    }
    if (!Object.keys(patch).length) return json(res, 400, { error: "send { name, avatarUrl, aboutMe }: what to change about you" });
    if (given.fillEmpty !== undefined && given.fillEmpty !== true) return json(res, 400, { error: "fillEmpty is true or absent" });
    if (given.fillEmpty === true && patch.aboutMe !== undefined) return json(res, 400, { error: "Only your name and picture fill in from your computer" });
    if (patch.aboutMe !== undefined && patch.aboutMe.length > ABOUT_ME_MAX * 2) return json(res, 400, { error: `About you is at most ${ABOUT_ME_MAX} characters` });
    if (patch.name !== undefined && patch.name.trim().length > PERSON_NAME_MAX) return json(res, 400, { error: `Your name is at most ${PERSON_NAME_MAX} characters` });
    if (patch.avatarUrl && !botAvatarUrlSchema.safeParse(patch.avatarUrl).success) return json(res, 400, { error: "Your picture must be one you uploaded here" });
    if (given.fillEmpty === true) {
      const { profile, filled } = deps.seed(session, patch);
      if (filled.length) deps.changed();
      return json(res, 200, { team, ...profile, filled });
    }
    const saved = deps.save(session, patch);
    deps.changed();
    return json(res, 200, { team, ...saved, ...(patch.aboutMe !== undefined ? { aboutMe: patch.aboutMe } : {}) });
  };
  return [
    { method: "*", path: "/api/me", handler: (ctx, match) => (deps.team || !deps.names ? teamMember(ctx, match) : selfHosted(ctx, match)) },
    { method: "*", path: "/api/me/welcome", handler: teamMember },
  ];
}
