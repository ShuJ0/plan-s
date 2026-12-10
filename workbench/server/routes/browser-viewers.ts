// People's views of a bot's browser. v1 (GET …/browser/live as server-sent events, POST …/browser/action) is what the
// phone apps speak, and its contract is frozen. v2 (GET …/browser/stream, a WebSocket) is the desktop panel's and the
// web UI's, on the new engine only: a page's file picker is answered by POST …/browser/upload and a finished download
// is fetched from GET …/browser/download/:id. GET …/browser/desktop (a WebSocket) is the remote-desktop view of a browser
// whose window is on a private display, beside the v2 stream. In the desktop app, POST …/browser/hold takes a pane tab,
// named by its id, from the bot or hands it back. Never mix login frames into the general events feed, which every device
// reads.
import { createReadStream, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";

import { BROWSER_UPLOAD_MAX_BYTES as UPLOAD_MAX_BYTES } from "../../shared/upload-limits.ts";
import type { Audience } from "../audience.ts";
import { storeUploads } from "../browser-upload.ts";
import type { BrowserLive } from "../browser-live.ts";
import { chromeTarget, type LiveRouter } from "../browser/engines.ts";
import { browserInputLog, type BrowserInputLog, type PersonReason } from "../browser/input-log.ts";
import { requestedSize } from "../browser/viewers/viewport.ts";
import { messageFileDisposition } from "../message-file.ts";
import { isSameOrigin, type RequestAuth } from "../request-auth.ts";
import { type RouteContext, type RouteEntry } from "./table.ts";
import type { Upgrades } from "./upgrades.ts";

const LIVE = /^\/api\/bots\/([\w-]+)\/browser\/(live|action)$/;
const STREAM = /^\/api\/bots\/([\w-]+)\/browser\/(stream|desktop)$/;
const UPLOAD = /^\/api\/bots\/([\w-]+)\/browser\/upload$/;
const DOWNLOAD = /^\/api\/bots\/([\w-]+)\/browser\/download\/([\w-]{1,64})$/;
const HOLD = /^\/api\/bots\/([\w-]+)\/browser\/hold$/;
const TAB_ID = /^t\d{1,9}$/;
const CHOOSER = /^[\w-]{1,64}$/;
const UPLOAD_MAX_FILES = 20;
const PICKER_CLOSED = "The page's file picker is no longer open.";

type Spec = Parameters<BrowserLive["open"]>[0]["spec"];
type Failure = { status: number; error: string };

export interface BrowserViewerRouteDeps {
  upgrades: Upgrades;
  viewers: Pick<LiveRouter, "open" | "action" | "stream" | "desktop" | "fileChooserOffered" | "answerFileChooser" | "download"> & Partial<Pick<LiveRouter, "hold">>;
  /** Who is watching, as a hold of the browser knows them: every view and device of one person shares their hold. */
  person(auth: RequestAuth): string;
  /** Whose browser of the bot this person's view shows (`threadId` names the conversation they look at); null when
   * they may not see that conversation. */
  audience(auth: RequestAuth, threadId: string | null): Audience | null;
  /** A bot with its browser on, and the session and spec that audience's browser runs as. */
  browser(botId: string, audience: Audience): Promise<{ botId: string; session: string; spec: Spec } | Failure>;
  /** Hosted workspaces check the member's sign-in again before a view opens. */
  authorize(req: IncomingMessage, auth: RequestAuth): Promise<Failure | null>;
  /** Whether a view opened for `session` still shows the bot's current browser to a live sign-in. */
  current(botId: string, session: string, auth: RequestAuth, audience: Audience): boolean;
  /** Why a person may not restart this browser now, or null. */
  restartRefusal(session: string): string | null;
  dataDir: string;
  /** Where a person's refused input is counted; the server's own log when unset. */
  inputLog?: BrowserInputLog;
}

/** What the app's view sends, beside its actions, to say which input it dropped before sending. */
const APP_DROPS = "client_drops";
const STATUS_REASONS: Record<number, PersonReason> = { 400: "invalid_action", 404: "view_gone", 429: "too_many_pending" };

const ownerOf = (auth: RequestAuth) => (auth.kind === "session" ? auth.session.id : "local-owner");

class UploadError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The multipart `file` parts of an upload, read whole: at most 20 files and 100 MiB in all. */
async function uploadedFiles(req: IncomingMessage): Promise<Array<{ name: string; bytes: Uint8Array }>> {
  const type = String(req.headers["content-type"] ?? "");
  if (!/^multipart\/form-data;/i.test(type)) throw new UploadError(415, "Send the files as multipart form data.");
  if (Number(req.headers["content-length"]) > UPLOAD_MAX_BYTES) throw new UploadError(413, "Those files are larger than 100 MB in all.");
  let bytes = 0;
  const limited = req.pipe(new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      done(bytes > UPLOAD_MAX_BYTES ? new UploadError(413, "Those files are larger than 100 MB in all.") : null, chunk);
    },
  }));
  req.once("error", (error) => limited.destroy(error));
  let form: FormData;
  try {
    form = await new Request("http://upload.invalid/", {
      method: "POST", headers: { "content-type": type }, body: Readable.toWeb(limited) as ReadableStream, duplex: "half",
    } as RequestInit).formData();
  } catch (error) {
    throw error instanceof UploadError ? error : bytes > UPLOAD_MAX_BYTES ? new UploadError(413, "Those files are larger than 100 MB in all.") : new UploadError(400, "The upload was not valid form data.");
  }
  const files = form.getAll("file").filter((entry): entry is File => typeof entry !== "string");
  if (files.length > UPLOAD_MAX_FILES) throw new UploadError(413, `A page takes at most ${UPLOAD_MAX_FILES} files at once.`);
  return Promise.all(files.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })));
}

/** Gives an upload's files to the page's picker; null when it took them, else why not. Files it did not take are deleted. */
async function answerUpload(req: IncomingMessage, deps: BrowserViewerRouteDeps, browser: { session: string; spec: Spec }, owner: string, chooser: string): Promise<(Failure & { unread?: boolean }) | null> {
  let files: Array<{ name: string; bytes: Uint8Array }>;
  try { files = await uploadedFiles(req); }
  catch (error) {
    if (!(error instanceof UploadError)) throw error;
    return { status: error.status, error: error.message, unread: true };
  }
  const paths = storeUploads(files, join(deps.dataDir, "browser-uploads"));
  if (await deps.viewers.answerFileChooser(browser, owner, chooser, paths).catch(() => false)) return null;
  for (const file of paths) rmSync(dirname(file), { recursive: true, force: true });
  return { status: 409, error: PICKER_CLOSED };
}

type Opened = {
  botId: string;
  threadId: string | null;
  browser: { botId: string; session: string; spec: Spec };
  owner: string;
  person: string;
  isCurrent: () => boolean;
};

export function createBrowserViewerRoutes(deps: BrowserViewerRouteDeps): RouteEntry[] {
  deps.upgrades.route((path) => STREAM.test(path));
  const uploading = new Set<string>();
  /** Every path a view answers is served with no cache. */
  const headed = (ctx: Pick<RouteContext, "res">) => ctx.res.setHeader("cache-control", "no-store");
  /** The checks every view shares once its own path matched: the conversation, its browser, and a fresh sign-in. */
  const open = async ({ req, res, url, auth, json }: Pick<RouteContext, "req" | "res" | "url" | "auth" | "json">, botId: string): Promise<Opened | null> => {
    const threadId = url.searchParams.get("threadId");
    const audience = deps.audience(auth, threadId);
    if (!audience) { json(res, 404, { error: "no such conversation" }); return null; }
    const browser = await deps.browser(botId, audience);
    if ("error" in browser) { json(res, browser.status, { error: browser.error }); return null; }
    // Discovery may have awaited while the portal closed this owner's streams: never open a late replacement on the earlier authorization.
    const failure = await deps.authorize(req, auth);
    if (failure) { json(res, failure.status, { error: failure.error }); return null; }
    const owner = ownerOf(auth);
    const person = deps.person(auth);
    const isCurrent = () => deps.audience(auth, threadId) === audience && deps.current(browser.botId, browser.session, auth, audience);
    return { botId, threadId, browser, owner, person, isCurrent };
  };
  return [
    {
      method: "GET",
      path: LIVE,
      handler: async (ctx, m) => {
        const { req, res, url, json } = ctx;
        headed(ctx);
        const opened = await open(ctx, m![1]);
        if (!opened) return;
        if (m![2] !== "live") return json(res, 405, { error: "method not allowed" });
        req.socket.setTimeout(0);
        const size = requestedSize(Number(url.searchParams.get("width")), Number(url.searchParams.get("height")));
        return await deps.viewers.open({ botId: opened.browser.botId, session: opened.browser.session, spec: opened.browser.spec, owner: opened.owner, person: opened.person, isCurrent: opened.isCurrent, res, resume: url.searchParams.get("resume"), size, drawsSelects: url.searchParams.get("selects") === "1" });
      },
    },
    {
      method: "POST",
      path: LIVE,
      handler: async (ctx, m) => {
        const { req, res, json, readBody } = ctx;
        headed(ctx);
        const opened = await open(ctx, m![1]);
        if (!opened) return;
        if (m![2] !== "action") return json(res, 405, { error: "method not allowed" });
        const body = await readBody(req, 32_768);
        const log = deps.inputLog ?? browserInputLog;
        const seen = { engine: chromeTarget(opened.browser.session, opened.browser.spec) ? "chrome" : "agent-browser", transport: "v1", session: opened.browser.session } as const;
        const dropped = (reason: PersonReason) => { if (body?.type !== "ack" && body?.type !== "resize") log.record({ who: "person", reason, what: String(body?.type), ...seen }); };
        if (body?.type === APP_DROPS) {
          log.fromApp(body.counts, seen);
          return json(res, 200, { ok: true });
        }
        if (!opened.isCurrent()) {
          dropped("session_changed");
          return json(res, 409, { error: "This browser session changed. Reopen the browser panel." });
        }
        if (typeof body?.viewerId !== "string") return json(res, 400, { error: "A live browser connection is required." });
        const refused = body.type === "restart" && deps.restartRefusal(opened.browser.session);
        if (refused) return json(res, 409, { error: refused });
        let answer: unknown;
        try { answer = await deps.viewers.action({ viewerId: body.viewerId, botId: opened.browser.botId, owner: opened.owner, body }); }
        catch (error) {
          const known = error as { reason?: PersonReason; status?: number } | null;
          dropped(known?.reason ?? STATUS_REASONS[known?.status ?? 0] ?? "other");
          throw error;
        }
        if (typeof (answer as { notice?: unknown } | null)?.notice === "string") dropped("page_refused");
        // Its v1 view shows no page question, so an answer to one is answered and not applied.
        else if (seen.engine === "chrome" && body.type === "dialog") dropped("not_handled");
        return json(res, 200, answer);
      },
    },
    {
      method: "*",
      path: LIVE,
      handler: async (ctx, m) => {
        headed(ctx);
        if (!await open(ctx, m![1])) return;
        return ctx.json(ctx.res, 405, { error: "method not allowed" });
      },
    },
    {
      method: "GET",
      path: STREAM,
      handler: async (ctx, m) => {
        const { req, res, url, json } = ctx;
        headed(ctx);
        const pending = deps.upgrades.pending(req);
        if (!pending) return json(res, 426, { error: "WebSocket upgrade required" });
        if (!isSameOrigin(req)) return json(res, 403, { error: "forbidden: cross-origin request" });
        const opened = await open(ctx, m![1]);
        if (!opened) return;
        if (pending.socket.destroyed) return;
        if (!opened.isCurrent()) return json(res, 409, { error: "This browser session changed. Reopen the browser panel." });
        pending.release();
        if (m![2] === "desktop") {
          const answered = deps.viewers.desktop({
            session: opened.browser.session, spec: opened.browser.spec, botId: opened.browser.botId, owner: opened.owner, person: opened.person,
            canOperate: url.searchParams.get("interactive") !== "false",
            req, socket: pending.socket, head: pending.head, isCurrent: opened.isCurrent,
          });
          if (!answered) return json(res, 409, { error: "This browser has no desktop view." });
          res.detachSocket(pending.socket);
          return;
        }
        const answered = deps.viewers.stream({
          session: opened.browser.session, spec: opened.browser.spec, botId: opened.browser.botId, owner: opened.owner, person: opened.person,
          canOperate: url.searchParams.get("interactive") !== "false",
          params: url.searchParams, req, socket: pending.socket, head: pending.head,
          isCurrent: opened.isCurrent, restartRefusal: () => deps.restartRefusal(opened.browser.session),
        });
        if (!answered) return json(res, 409, { error: "This browser shows in the live view only." });
        res.detachSocket(pending.socket);
        return;
      },
    },
    {
      method: "*",
      path: STREAM,
      handler: async (ctx) => {
        headed(ctx);
        return ctx.json(ctx.res, 405, { error: "method not allowed" });
      },
    },
    {
      method: "POST",
      path: UPLOAD,
      handler: async (ctx, m) => {
        const { req, res, url, json } = ctx;
        headed(ctx);
        const opened = await open(ctx, m![1]);
        if (!opened) return;
        const chooser = url.searchParams.get("chooser") ?? "";
        if (!CHOOSER.test(chooser)) return json(res, 400, { error: "Name the page's file picker." });
        // Security: a body is read into memory only for the picker this person was offered, one upload of theirs at a time.
        const refused = !deps.viewers.fileChooserOffered(opened.browser, opened.owner, chooser) ? { status: 409, error: PICKER_CLOSED }
          : uploading.has(opened.owner) ? { status: 429, error: "Your previous upload is still on its way. Wait for it, then try again." } : null;
        if (refused) {
          res.setHeader("connection", "close");
          return json(res, refused.status, { error: refused.error });
        }
        uploading.add(opened.owner);
        const unanswered = await answerUpload(req, deps, opened.browser, opened.owner, chooser).finally(() => uploading.delete(opened.owner));
        if (!unanswered) {
          res.writeHead(204).end();
          return;
        }
        // The rest of a refused body is never read.
        if (unanswered.unread) res.setHeader("connection", "close");
        return json(res, unanswered.status, { error: unanswered.error });
      },
    },
    {
      method: "*",
      path: UPLOAD,
      handler: async (ctx, m) => {
        headed(ctx);
        if (!await open(ctx, m![1])) return;
        return ctx.json(ctx.res, 405, { error: "method not allowed" });
      },
    },
    {
      method: "GET",
      path: DOWNLOAD,
      handler: async (ctx, m) => {
        const { res, json } = ctx;
        headed(ctx);
        const opened = await open(ctx, m![1]);
        if (!opened) return;
        const file = deps.viewers.download(opened.browser, m![2]!);
        if (!file?.path) return json(res, 404, { error: "That download is not available." });
        const saved = file.path;
        res.writeHead(200, {
          "content-type": "application/octet-stream",
          "content-length": String(file.receivedBytes),
          "content-disposition": messageFileDisposition(file.fileName),
          "x-content-type-options": "nosniff",
        });
        await new Promise<void>((resolve) => {
          const reading = createReadStream(saved);
          reading.once("error", () => { res.destroy(); resolve(); });
          res.once("close", () => { reading.destroy(); resolve(); });
          reading.pipe(res);
        });
      },
    },
    {
      method: "*",
      path: DOWNLOAD,
      handler: async (ctx, m) => {
        headed(ctx);
        if (!await open(ctx, m![1])) return;
        return ctx.json(ctx.res, 405, { error: "method not allowed" });
      },
    },
    {
      method: "POST",
      path: HOLD,
      handler: async (ctx, m) => {
        const { req, res, json, readBody } = ctx;
        headed(ctx);
        const opened = await open(ctx, m![1]);
        if (!opened) return;
        const body = await readBody(req, 1_024);
        if (typeof body?.held !== "boolean" || typeof body.tab !== "string" || !TAB_ID.test(body.tab)) return json(res, 400, { error: "Pass held and the tab, as t1." });
        if (!opened.isCurrent()) return json(res, 409, { error: "This browser session changed. Reopen the browser panel." });
        const tab = deps.viewers.hold?.(opened.browser, body.tab, body.held) ?? null;
        if (!tab) return json(res, 409, { error: "Only a browser shown in the desktop app's panel can be held." });
        return json(res, 200, { tab, held: body.held });
      },
    },
    {
      method: "*",
      path: HOLD,
      handler: async (ctx, m) => {
        headed(ctx);
        if (!await open(ctx, m![1])) return;
        return ctx.json(ctx.res, 405, { error: "method not allowed" });
      },
    },
  ];
}
