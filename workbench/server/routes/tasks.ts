import type { RouteEntry } from "./table.ts";
import type { TaskService } from "./tasks-service.ts";

export type { TaskServiceDeps } from "./tasks-service.ts";
export { createTaskService } from "./tasks-service.ts";

// Folders never own settings, transcripts or working directories; the "project" wire names stay.
const PROJECT_ORDER = /^\/api\/bots\/([\w-]+)\/projects\/order$/;
const PROJECTS = /^\/api\/bots\/([\w-]+)\/projects$/;
const PROJECT = /^\/api\/bots\/([\w-]+)\/projects\/([\w-]+)$/;
const TASK_FORKS = /^\/api\/bots\/([\w-]+)\/tasks\/([\w-]+)\/forks$/;
const TASKS = /^\/api\/bots\/([\w-]+)\/tasks$/;
const TASKS_DELETE = /^\/api\/bots\/([\w-]+)\/tasks\/delete$/;
const TASK = /^\/api\/bots\/([\w-]+)\/tasks\/([\w-]+)$/;
// A rename that lands while the one-shot runs wins; the late title is dropped.
const TASK_TITLE = /^\/api\/bots\/([\w-]+)\/tasks\/([\w-]+)\/title$/;

export function createTaskRoutes(service: TaskService): RouteEntry[] {
  return [
    { method: "PATCH", path: PROJECT_ORDER, handler: async (ctx, m) => service.reorderProjects(ctx, m!) },
    { method: "POST", path: PROJECTS, handler: async (ctx, m) => service.project(ctx, m!) },
    { method: "PATCH", path: PROJECT, handler: async (ctx, m) => service.project(ctx, m!) },
    { method: "DELETE", path: PROJECT, handler: async (ctx, m) => service.project(ctx, m!) },
    { method: "POST", path: TASK_FORKS, handler: async (ctx, m) => service.forkTask(ctx, m!) },
    { method: "POST", path: TASKS, handler: async (ctx, m) => service.createTask(ctx, m!) },
    { method: "POST", path: TASKS_DELETE, handler: async (ctx, m) => service.deleteMany(ctx, m!) },
    { method: "POST", path: TASK, handler: async (ctx, m) => service.task(ctx, m!) },
    { method: "PATCH", path: TASK, handler: async (ctx, m) => service.task(ctx, m!) },
    { method: "DELETE", path: TASK, handler: async (ctx, m) => service.task(ctx, m!) },
    { method: "POST", path: TASK_TITLE, handler: async (ctx, m) => service.retitle(ctx, m!) },
  ];
}
