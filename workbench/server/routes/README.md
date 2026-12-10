# server/routes

New HTTP routes go here as modules. Do not add route `if` blocks to `server/index.ts`.
`scripts/testing/index-route-ratchet.test.ts` fails when `index.ts` gains a path guard. Moving a route out needs no
change there: the numbers are lowered at each release.

- A route module exports a factory with explicit dependencies. It returns either one `RouteHandler` (the whole table:
  `PASS` when the request is not its own) or the `RouteEntry[]` it has been migrated to: `{ method, path, handler }`,
  where `path` is a literal string or a `RegExp` whose captures the handler is given. An entry's handler may still
  `PASS` when a condition (a feature switched off) leaves the request to a later route.
  `method` is one method, a list of methods, or `"*"` for a path whose handler itself routes by method: it then keeps
  the module's own 405/404 for a path it matched. A list is one handler that answers each listed method. Keep an
  entry's usual method-specific rows ahead of a `"*"` row on the same path when the latter only answers the rest.
- `index.ts` builds it next to its other wiring (one import, one `ROUTES.push(...createXRoutes({...}))`); a module that
  needs no dependencies is listed in `ROUTES` in `table.ts` directly.
- The application router matches entries in the order they were assembled. Inside one module keep a literal path ahead
  of a pattern that would also match it.
- `handleRequest` runs the table right after the auth gate, so handlers are already authenticated.
  Scope rules stay keyed by path in `server/request-auth.ts`.
- `RouteContext` carries `req`, `res`, `url`, `path`, `method`, `auth`, `json`, `readBody`; the rest is `deps`.
- Type-only imports must be `import type` (or an inline `type`): the server runs on type stripping, so
  a bare type import passes `tsc` and crashes at boot.
