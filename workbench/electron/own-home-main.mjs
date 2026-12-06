// A server of the person's own, connected by hand: how this window reaches it and reads who owns it. Every request goes
// over this window's own sign-in at that server, as the person's: never a sign-in of its own, and never signed out here.
//
// Security: only a server that says this sign-in is its one owner's (server/own-home.ts) is ever chosen or written to, and
// the choice is bound to that server's identity, so another server behind the same address takes nothing of this
// computer's and is never lent it.
import nativeText from "./native-text.cjs";

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const ORIGIN = /^https?:\/\/[^/\s]+$/u;
const ENVIRONMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** How long a server's word on who owns it is kept for the rail. */
export const OWNER_KNOWN_MS = 10 * 60_000;
/** How long a server that did not say who owns it is left alone before it is asked again. */
export const OWNER_RETRY_MS = 60_000;

const tagged = (message, code, extra = {}) => Object.assign(new Error(message), { code, ...extra });

async function answer(response) {
  const text = await response.text();
  try { return { ok: response.ok, status: response.status, body: text ? JSON.parse(text) : null }; }
  catch { return { ok: response.ok, status: response.status, body: null }; }
}

/** The person's choice of home, read back; null when there is none or it is damaged. */
export function parseChoice(value) {
  if (!record(value) || value.v !== 1 || typeof value.id !== "string" || typeof value.origin !== "string" || !ORIGIN.test(value.origin)
    || typeof value.environmentId !== "string" || !ENVIRONMENT_ID.test(value.environmentId) || typeof value.name !== "string" || !value.name.trim()) return null;
  return value;
}

/** A saved place that is a server the person connected by hand: never This computer, My Cloud or a team's Cloud. */
export const handSaved = (entry) => record(entry) && entry.kind === "remote" && typeof entry.origin === "string" && !entry.home && !entry.team && !entry.cloud;

/**
 * This window's sign-in at a server, as one request after another: the session cookie, same-origin. `who()` is that
 * server's word on it: its identity, and whether it is this person's own.
 * @param {{ origin: string }} place
 * @param {typeof fetch} fetchImpl
 */
export function serverRequests(place, fetchImpl) {
  const request = (method, route, { timeoutMs = 120_000, ...init } = {}) => fetchImpl(`${place.origin}${route}`, {
    method, redirect: "error", credentials: "include", cache: "no-store", signal: AbortSignal.timeout(timeoutMs), ...init,
    headers: { accept: "application/json", origin: place.origin, ...init.headers },
  });
  return {
    request,
    /** `timeoutMs`: how long this request may take, sized to the work it asks for. */
    call: async (method, route, body, options) => answer(await request(method, route, { ...(options?.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })),
    async who() {
      const [session, described] = await Promise.all([request("GET", "/api/auth/session").then(answer), request("GET", "/.well-known/openmausbot/environment").then(answer)]);
      const signedIn = session.ok && session.body?.kind === "session";
      return { signedIn, own: signedIn && session.body.own === true, environmentId: typeof described.body?.environmentId === "string" ? described.body.environmentId : null,
        takesMove: Number(described.body?.capabilities?.move) >= 1, status: session.status };
    },
  };
}

/** The move's session at the chosen server: this window's own sign-in, checked to be its owner's, at the server chosen. */
export async function openServerSession(chosen, fetchImpl, t = nativeText.englishText.t) {
  const server = serverRequests(chosen, fetchImpl);
  const who = await server.who();
  if (!who.signedIn) throw tagged(t("native.home.signedOut", { name: chosen.name }), "signed_out", { status: who.status === 403 ? 403 : 401 });
  if (who.environmentId !== chosen.environmentId) throw tagged(t("native.home.serverChanged", { name: chosen.name }), "other_server");
  if (!who.own) throw tagged(t("native.home.otherPeople", { name: chosen.name }), "not_own");
  return {
    call: server.call,
    upload: async (route, bytes, type) => answer(await server.request("POST", route, { headers: { "content-type": type }, body: bytes })),
    fetch: (route, init = {}) => server.request(init.method ?? "GET", route, { ...init, headers: init.headers ?? {} }),
    close: async () => {},
  };
}
