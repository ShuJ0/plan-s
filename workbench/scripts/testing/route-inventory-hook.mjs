// Loaded with --import by the contract recorder; it adds a polled dump trigger to server/routes/table.ts
// so the recorder can read the real assembled ROUTES table without changing product code.
import { registerHooks } from "node:module";

registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (!url.endsWith("/server/routes/table.ts")) return result;
    const source = result.source;
    if (typeof source !== "string" && !(source instanceof Uint8Array)) return result;
    const text = typeof source === "string" ? source : Buffer.from(source).toString("utf8");
    const added = `
;(() => {
  const fs = process.getBuiltinModule("node:fs");
  const out = process.env.__OMB_ROUTES_OUT;
  const trigger = process.env.__OMB_ROUTES_TRIGGER;
  if (!out || !trigger) return;
  const timer = setInterval(() => {
    try {
      if (!fs.existsSync(trigger)) return;
      clearInterval(timer);
      const rows = ROUTES.map((route) => typeof route === "function"
        ? { kind: "handler", name: route.name || "", text: route.toString() }
        : {
            kind: "entry",
            method: route.method,
            path: route.path instanceof RegExp ? { regex: route.path.source, flags: route.path.flags } : route.path,
            handlerName: route.handler?.name || "",
          });
      fs.writeFileSync(out, JSON.stringify(rows));
    } catch (error) {
      try { fs.writeFileSync(out + ".err", String(error?.stack || error)); } catch {}
    }
  }, 25);
  timer.unref?.();
  process.once("exit", () => { try { fs.unlinkSync(trigger); } catch {} });
})();
`;
    return { ...result, source: text + added };
  },
});
