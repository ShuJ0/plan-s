// The department brief only: user-managed, never written by an agent (section-context.ts holds the store).
import { z } from "zod";

import { SECTION_CONTEXT_MAX_BYTES, readSectionContext, sectionContextKey, sectionContextLabel, writeSectionContext } from "../section-context.ts";
import type { RequestAuth } from "../request-auth.ts";
import { sectionKey, type Store } from "../store.ts";
import { userError } from "../user-errors.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface SectionContextRouteDeps {
  store: Pick<Store, "sections" | "bots" | "groups">;
  /** The owner, an admin, or a Lead of that department (department-access.ts). */
  mayManage(auth: RequestAuth, section: string): boolean;
}

/** Both methods take the section as a query parameter, required even for General (""). */
export function createSectionContextRoutes(deps: SectionContextRouteDeps): RouteHandler {
  const { store } = deps;
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (path !== "/api/section-context" || (method !== "GET" && method !== "PUT")) return PASS;
    if (!url.searchParams.has("section")) return json(res, 400, { error: "section is required" });
    const requested = url.searchParams.get("section") ?? "";
    const section = sectionContextKey(requested);
    if (section.length > 60) return json(res, 400, { error: "section must be at most 60 characters" });
    const exists =
      section === "" ||
      store.sections.includes(section) ||
      store.bots.some((bot) => !bot.hidden && sectionKey(bot.section) === section) ||
      store.groups.some((group) => sectionKey(group.section) === section);
    if (!exists || !deps.mayManage(auth, section)) return json(res, 404, userError("serverError.department.missing"));

    if (method === "GET") {
      const context = readSectionContext(section);
      return json(res, 200, {
        section,
        label: sectionContextLabel(section),
        text: context?.text ?? "",
        updatedAt: context?.updatedAt ?? null,
        maxBytes: SECTION_CONTEXT_MAX_BYTES,
      });
    }

    const parsed = z.object({ text: z.string() }).safeParse(await readBody(req));
    if (!parsed.success) return json(res, 400, { error: "text must be a string" });
    if (Buffer.byteLength(parsed.data.text, "utf8") > SECTION_CONTEXT_MAX_BYTES) {
      return json(res, 400, { error: `section context is capped at ${SECTION_CONTEXT_MAX_BYTES / 1000}KB` });
    }
    const context = writeSectionContext(section, parsed.data.text);
    return json(res, 200, {
      ok: true,
      section,
      label: sectionContextLabel(section),
      text: context?.text ?? "",
      updatedAt: context?.updatedAt ?? null,
      maxBytes: SECTION_CONTEXT_MAX_BYTES,
    });
  };
}
