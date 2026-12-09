import { PASS, type RouteHandler } from "./table.ts";
import type { TaskService } from "./tasks-service.ts";

export type { TaskServiceDeps } from "./tasks-service.ts";
export { createTaskService } from "./tasks-service.ts";

export function createTaskRoutes(service: TaskService): RouteHandler & { deleteTasks: TaskService["deleteTasks"] } {
  const handle: RouteHandler = async (ctx) => {
    const { path, method } = ctx;
    let m: RegExpMatchArray | null = null;
    // Folders never own settings, transcripts or working directories; the "project" wire names stay.
    m = path.match(/^\/api\/bots\/([\w-]+)\/projects\/order$/);
    if (m && method === "PATCH") return service.reorderProjects(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/projects(?:\/([\w-]+))?$/);
    if (m && ((method === "POST" && !m[2]) || (method === "PATCH" && m[2]) || (method === "DELETE" && m[2]))) {
      return service.project(ctx, m);
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/tasks\/([\w-]+)\/forks$/);
    if (m && method === "POST") return service.forkTask(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/tasks$/);
    if (m && method === "POST") return service.createTask(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/tasks\/delete$/);
    if (m && method === "POST") return service.deleteMany(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/tasks\/([\w-]+)$/);
    if (m && (method === "POST" || method === "PATCH" || method === "DELETE")) return service.task(ctx, m);
    // A rename that lands while the one-shot runs wins; the late title is dropped.
    m = path.match(/^\/api\/bots\/([\w-]+)\/tasks\/([\w-]+)\/title$/);
    if (m && method === "POST") return service.retitle(ctx, m);
    return PASS;
  };
  return Object.assign(handle, { deleteTasks: service.deleteTasks });
}
