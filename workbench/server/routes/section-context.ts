// The department brief only: user-managed, never written by an agent (section-context.ts holds the store).
import { z } from "zod";

import { SECTION_CONTEXT_MAX_BYTES, readSectionContext, sectionContextKey, sectionContextLabel, writeSectionContext } from "../section-context.ts";
import type { RequestAuth } from "../request-auth.ts";
import { sectionKey, type Store } from "../store.ts";
import { userError } from "../user-errors.ts";
import type { RouteContext, RouteEntry } from "./table.ts";

export interface SectionContextRouteDeps {
  store: Pick<Store, "sections" | "bots" | "groups">;
  /** The owner, an admin, or a Lead of that department (department-access.ts). */
  mayManage(auth: RequestAuth, section: string): boolean;
}

/** Both methods take the section as a query parameter, required even for General (""). */
export function createSectionContextRoutes(deps: SectionContextRouteDeps): RouteEntry[] {
  const { store } = deps;
  /** The department both methods act on; null once it has written the refusal. */
  const resolve = ({ res, url, auth, json }: RouteContext): string | null => {
    if (!url.searchParams.has("section")) { json(res, 400, { error: "section is required" }); return null; }
    const requested = url.searchParams.get("section") ?? "";
    const section = sectionContextKey(requested);
    if (section.length > 60) { json(res, 400, { error: "section must be at most 60 characters" }); return null; }
    const exists =
      section === "" ||
      store.sections.includes(section) ||
      store.bots.some((bot) => !bot.hidden && sectionKey(bot.section) === section) ||
      store.groups.some((group) => sectionKey(group.section) === section);
    if (!exists || !deps.mayManage(auth, section)) { json(res, 404, userError("serverError.department.missing")); return null; }
    return section;
  };
  return [
    {
      method: "GET",
      path: "/api/section-context",
      handler: async (ctx) => {
        const section = resolve(ctx);
        if (section === null) return;
        const context = readSectionContext(section);
        return ctx.json(ctx.res, 200, {
          section,
          label: sectionContextLabel(section),
          text: context?.text ?? "",
          updatedAt: context?.updatedAt ?? null,
          maxBytes: SECTION_CONTEXT_MAX_BYTES,
        });
      },
    },
    {
      method: "PUT",
      path: "/api/section-context",
      handler: async ({ req, res, json, readBody, ...rest }) => {
        const section = resolve({ req, res, json, readBody, ...rest });
        if (section === null) return;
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
      },
    },
  ];
}
