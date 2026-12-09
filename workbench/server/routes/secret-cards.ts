import { userError } from "../user-errors.ts";
// POST /api/bots/<bot>/secret-cards/<message>/provide with a phone's sealed envelope, .../save with {threadId, value}
// for a custom secret typed in the app, .../use with {threadId, itemId} for one picked from the Vault (GET .../saved
// lists those by name), and .../(provided|resume|dismiss) with {threadId}; and the agents tool's
// /api/internal/request-credential. A value is never echoed back, logged or added to the card.
import { credentialResumeOutcome } from "../../shared/credential-request.ts";
import type { SecretCards } from "../host/secret-cards.ts";
import type { PhoneSecretSubmissionRegistry } from "../secret-submissions.ts";
import type { RequestAuth } from "../request-auth.ts";
import { VAULT_VALUE_BODY_MAX_BYTES } from "../vault/value-limits.ts";
import type { RouteContext, RouteEntry, RouteMatch } from "./table.ts";

/** Whose a conversation is, for who may type a secret into its card. */
export interface SecretAnswerContext {
  /** A Cloud only its owner answers: any other session is a guest. */
  personalCloud: boolean;
  /** Other people sign in here too (a Team Cloud, or a server with members). */
  shared: boolean;
  /** The person the conversation belongs to, when it names one. */
  owner: string | null;
  /** The person this session is. */
  person: string | null;
}

/** Stricter than an ordinary card: only the conversation's own person, never another member or an admin on their behalf. */
function codedSecretAnswerRefusal(auth: RequestAuth, context: SecretAnswerContext): { error: string } | null {
  if (auth.kind === "loopback") return auth.trust === "service" ? userError("serverError.secret.localService") : null;
  const admin = auth.scopes.includes("admin");
  if (context.personalCloud) return admin ? null : userError("serverError.secret.cloudOwnerOnly");
  if (!context.shared) return null;
  if (context.owner) return context.owner === context.person ? null : userError("serverError.secret.conversationOwnerOnly");
  return admin ? null : { error: "Only a workspace admin can enter this secret." };
}

export function secretAnswerRefusal(auth: RequestAuth, context: SecretAnswerContext): string | null {
  return codedSecretAnswerRefusal(auth, context)?.error ?? null;
}

export interface SecretCardRouteDeps {
  cards: SecretCards;
  phoneSecretSubmissions: Pick<PhoneSecretSubmissionRegistry, "has">;
  /** A member reaches a card only in a thread shown to them. */
  threadVisible(auth: RequestAuth, threadId: string): boolean;
  answerContext(auth: RequestAuth, botId: string, threadId: string): SecretAnswerContext;
}

export function createSecretCardRoutes(deps: SecretCardRouteDeps): RouteEntry[] {
  const { phoneSecretSubmissions } = deps;
  const { secretMessage, currentSecretState, resumeSecretCard, phoneSecretSubmissionKey, secretSaved } = deps.cards;

  /** The Vault's names for one card ("saved"), or one of them the bot may use ("use"). */
  const listedOrUsed = async ({ req, res, url, auth, json, readBody }: RouteContext, match: RouteMatch, action: "saved" | "use") => {
    const [, botId, messageId] = match!;
    const mediaType = String(req.headers["content-type"] ?? "").split(";", 1)[0]!.trim().toLowerCase();
    if (action === "use" && mediaType !== "application/json") return json(res, 415, { error: "content-type must be application/json" });
    const raw = action === "use" ? await readBody(req, 16_384) : null;
    const fields = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const threadId = action === "saved" ? url.searchParams.get("threadId") ?? "" : String(fields.threadId ?? "");
    if (!deps.threadVisible(auth, threadId) || !secretMessage(botId, threadId, messageId)) return json(res, 404, { ...userError("serverError.secret.missing") });
    const refusal = codedSecretAnswerRefusal(auth, deps.answerContext(auth, botId, threadId));
    if (refusal) return json(res, 403, refusal);
    res.setHeader("cache-control", "no-store");
    if (action === "saved") return json(res, 200, { choices: deps.cards.savedChoices(botId, threadId, messageId) });
    const result = await deps.cards.useSavedSecret(botId, threadId, messageId, fields.itemId);
    return json(res, result.status, result.body);
  };

  return [
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/saved$/,
      handler: async (ctx, match) => listedOrUsed(ctx, match, "saved"),
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/use$/,
      handler: async (ctx, match) => listedOrUsed(ctx, match, "use"),
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/save$/,
      handler: async ({ req, res, auth, json, readBody }, match) => {
        const [, botId, messageId] = match!;
        // JSON only, so a form posted from another local page cannot save one.
        const mediaType = String(req.headers["content-type"] ?? "").split(";", 1)[0]!.trim().toLowerCase();
        if (mediaType !== "application/json") return json(res, 415, { error: "content-type must be application/json" });
        const raw = await readBody(req, VAULT_VALUE_BODY_MAX_BYTES);
        const fields = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
        const threadId = String(fields.threadId ?? "");
        if (!deps.threadVisible(auth, threadId) || !secretMessage(botId, threadId, messageId)) return json(res, 404, { ...userError("serverError.secret.missing") });
        const refusal = codedSecretAnswerRefusal(auth, deps.answerContext(auth, botId, threadId));
        if (refusal) return json(res, 403, refusal);
        const result = secretMessage(botId, threadId, messageId)?.secret?.delivery === "email"
          ? await deps.cards.saveEmailSecret(botId, threadId, messageId, fields)
          : deps.cards.saveCustomSecret(botId, threadId, messageId, fields.value);
        return json(res, result.status, result.body);
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/provide$/,
      handler: async ({ req, res, json, readBody }, match) => {
        const [, botId, messageId] = match!;
        // A paired phone's sealed envelope needs the companion bridge this build does not ship: answer both cases here, so
        // a phone that still calls this route is told why instead of reading a bare 404.
        if (req.headers["x-openmausbot-companion"] !== "1") {
          return json(res, 403, { error: "Secure phone entry must come from a paired phone" });
        }
        const envelope = await readBody(req);
        const threadId = envelope && typeof envelope === "object" && !Array.isArray(envelope) && typeof envelope.threadId === "string"
          ? envelope.threadId : "";
        if (!secretMessage(botId, threadId, messageId)) return json(res, 404, { ...userError("serverError.secret.missing") });
        return json(res, 503, { error: "Secure phone entry is unavailable in this build." });
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/(provided|resume|dismiss)$/,
      handler: async ({ req, res, json, readBody }, match) => {
        const [, botId, messageId, action] = match! as unknown as [string, string, string, "provided" | "resume" | "dismiss"];
        // Desktop credential cards never send the credential through this route: Electron saves it to the OS-backed store first.
        const body = await readBody(req);
        const threadId = String(body.threadId ?? "");
        const message = secretMessage(botId, threadId, messageId);
        if (!message?.secret) return json(res, 404, { ...userError("serverError.secret.missing") });
        if (phoneSecretSubmissions.has(
          phoneSecretSubmissionKey(threadId, message.id, message.secret.requestKey),
        )) {
          return json(res, 409, { ...userError("serverError.secret.credentialSavingFromPhone") });
        }
        if (action === "provided") {
          if (message.secret.dismissed) return json(res, 409, { ...userError("serverError.secret.credentialDismissed") });
          if (message.secret.superseded) return json(res, 409, { ...userError("serverError.secret.credentialSuperseded") });
          if (!secretSaved(message.secret)) {
            return json(res, 409, { ...userError("serverError.secret.notSavedYet", { label: message.secret.label }) });
          }
          if (!resumeSecretCard(botId, threadId, message.id, "provided")) {
            return json(res, 409, { ...userError("serverError.secret.unavailableLower") });
          }
          const state = currentSecretState(botId, threadId, message.id);
          if (!state) return json(res, 409, { ...userError("serverError.secret.unavailableLower") });
          return json(res, 200, state);
        }
        if (action === "resume") {
          if (message.secret.superseded) return json(res, 409, { ...userError("serverError.secret.credentialSuperseded") });
          const outcome = credentialResumeOutcome(message.secret);
          if (!outcome) {
            return json(res, 409, { ...userError("serverError.secret.notReadyToResume") });
          }
          if (outcome === "provided" && !secretSaved(message.secret)) {
            return json(res, 409, { ...userError("serverError.secret.noLongerConfigured", { label: message.secret.label }) });
          }
          if (!resumeSecretCard(botId, threadId, message.id, outcome)) {
            return json(res, 409, { ...userError("serverError.secret.unavailableLower") });
          }
          const state = currentSecretState(botId, threadId, message.id);
          if (!state) return json(res, 409, { ...userError("serverError.secret.unavailableLower") });
          return json(res, 200, { resumed: state.resumed });
        }
        if (message.secret.superseded) return json(res, 409, { ...userError("serverError.secret.credentialSuperseded") });
        if (!message.secret.provided && !resumeSecretCard(botId, threadId, message.id, "dismissed")) {
          return json(res, 409, { ...userError("serverError.secret.unavailableLower") });
        }
        const state = currentSecretState(botId, threadId, message.id);
        if (!state) return json(res, 409, { ...userError("serverError.secret.unavailableLower") });
        return json(res, 200, { dismissed: true, resumed: state.resumed });
      },
    },
  ];
}

/** Only dispatch inside the internal capability gate, with its guarded body reader. The global route table must never
 * register this endpoint. */
export function createInternalCredentialRequestRoutes(deps: {
  readBody(): ReturnType<RouteContext["readBody"]>;
  request(body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }>;
}): RouteEntry[] {
  return [{
    method: "POST",
    path: "/api/internal/request-credential",
    handler: async ({ res, json }) => {
      const result = await deps.request(await deps.readBody());
      return json(res, result.status, result.body);
    },
  }];
}
