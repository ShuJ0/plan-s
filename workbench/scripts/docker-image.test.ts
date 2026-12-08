import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { DATA_FORMAT } from "../server/data-format.ts";

// The published image: the self-hosted server (the Dockerfile's default
// target). A pull downloads every layer whose digest changed, and a layer's
// digest changes when anything beneath it does.
const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");
const workflow = parse(readFileSync(new URL("../../.github/workflows/docker.yml", import.meta.url), "utf8"));

interface Step { op: string; args: string }
interface Stage { name: string; from: string; platform?: string; steps: Step[] }

function stages(text: string): Stage[] {
  const all: Stage[] = [];
  let pending = "";
  for (const line of text.split("\n")) {
    if (/^\s*#/.test(line) || (!pending && !line.trim())) continue;
    pending += line.endsWith("\\") ? `${line.slice(0, -1)} ` : line;
    if (line.endsWith("\\")) continue;
    const [, op, args] = /^\s*(\S+)\s*([\s\S]*)$/.exec(pending)!;
    pending = "";
    if (op.toUpperCase() === "FROM") {
      const [, platform, from, name] = /^(?:--platform=(\S+)\s+)?(\S+)(?:\s+AS\s+(\S+))?$/i.exec(args.trim())!;
      all.push({ name: name ?? `#${all.length}`, from, platform, steps: [] });
    } else all.at(-1)?.steps.push({ op: op.toUpperCase(), args: args.trim() });
  }
  return all;
}

const all = stages(dockerfile);
/** Every instruction a target's image is built from, its parents' first. */
function chain(target: string): Step[] {
  const stage = all.find(s => s.name === target);
  if (!stage) throw new Error(`the Dockerfile has no ${target} stage`);
  return [...(all.some(s => s.name === stage.from) ? chain(stage.from) : []), ...stage.steps];
}
const shipped = () => all.filter(s => s.name !== "build").flatMap(s => s.steps);
const npmInstall = (step: Step) => step.op === "RUN" && /\bnpm install\b/.test(step.args);
const browserRun = () => chain("runtime").find(step => step.op === "RUN" && step.args.includes("agent-browser install"))!;
// The keys step parses Chrome for Testing's JSON with jq, as on GitHub's runners.
const jq = process.platform === "win32" ? "" : spawnSync("sh", ["-c", "command -v jq"], { encoding: "utf8" }).stdout.trim();

const temporaryDirectories: string[] = [];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("container images", () => {
  it("copies only paths the build context has, so a directory removed from the fork cannot fail the build", () => {
    const root = join(import.meta.dirname, "..");
    for (const step of all.flatMap(stage => stage.steps)) {
      if (step.op !== "COPY") continue;
      const tokens = step.args.split(/\s+/).filter(Boolean);
      // --from copies from another stage's filesystem, not the build context.
      if (tokens.some(token => token === "--from" || token.startsWith("--from="))) continue;
      const paths = tokens.filter(token => !token.startsWith("--"));
      // Every path but the last is a source; the last one is the destination.
      const sources = paths.slice(0, -1);
      expect(sources.length, step.args).toBeGreaterThan(0);
      for (const source of sources) expect(existsSync(join(root, source)), `${source} in COPY ${step.args}`).toBe(true);
    }
  });

  it("gives the self-hosted server the bots' sandbox and says it is a server", () => {
    const server = chain("server");
    expect(server.some((step) => step.op === "RUN" && /apt-get install[^&]*\bbubblewrap\b[^&]*\bsocat\b/.test(step.args) && step.args.includes("bwrap --version") && step.args.includes("perl -e"))).toBe(true);
    expect(server.filter((step) => step.op === "ENV").some((step) => /\bOMB_SERVER_IMAGE=1\b/.test(step.args))).toBe(true);
    // Not OMB_IMAGE, which an install's .env uses for the image's name and `env_file: .env` would put over the marker.
    expect(server.filter((step) => step.op === "ENV").some((step) => /\bOMB_IMAGE=/.test(step.args))).toBe(false);
  });

  it("keeps the self-hosted server the only published target, and the default", () => {
    expect(all.at(-1)!.name).toBe("server");
    expect(all.find(s => s.name === "server")!.from).toBe("runtime");
    // The Cloud home target and the stages only it used were retired (docs/adr/0004-cloud-home-image-retired.md).
    expect(all.map(s => s.name)).toEqual(["build", "runtime", "server"]);
    // the build arg docker-compose.yml passes keeps its name and empty default
    expect(chain("server")).toContainEqual({ op: "ARG", args: 'ENGINES=""' });
  });

  it("puts the browser and the engines beneath the per-commit app files, so a code change leaves them as they were", () => {
    const steps = chain("server");
    const heavy = steps.flatMap((step, i) => (npmInstall(step) ? [i] : []));
    const app = steps.flatMap((step, i) => (step.op === "COPY" && !step.args.includes("--from=") ? [i] : []));
    // agent-browser + Chrome, then the engines, then the app files
    expect(heavy).toHaveLength(2);
    const fromBuild = steps.flatMap((step, i) => (step.op === "COPY" && step.args.includes("--from=build") ? [i] : []));
    expect(fromBuild).toHaveLength(4);
    expect(Math.max(...heavy)).toBeLessThan(Math.min(...app));
    // The Data engine's native tree (DuckDB, resvg) changes on a version bump,
    // not per commit, so it is copied before the per-commit app files.
    const native = steps.findIndex(step => step.op === "COPY" && step.args.includes("/dist-native/duckdb/"));
    expect(native).toBeGreaterThan(-1);
    expect(native).toBeLessThan(Math.min(...fromBuild.filter(i => i !== native)));
  });

  it("leaves no npm or compile cache in a layer: each install removes its own in the same step", () => {
    const installs = shipped().filter(npmInstall);
    expect(installs.length).toBeGreaterThanOrEqual(2);
    for (const { args } of installs) {
      const cache = /--cache (\S+)/.exec(args)?.[1] ?? /\bHOME=(\S+) npm install\b/.exec(args)?.[1];
      expect(cache, args).toMatch(/^\/tmp\//);
      // Every `rm -rf` in the step counts: the engines' layer clears its own HOME before the app files.
      const removed = [...args.matchAll(/\brm -rf ([^;&|]+)/g)].flatMap((match) => match[1]!.trim().split(/\s+/));
      expect(removed, args).toEqual(expect.arrayContaining([cache, "/tmp/node-compile-cache"]));
    }
  });

  it("writes the app files once, root's without a rewrite, and ships no Caddy or tunnel connector", () => {
    for (const { args } of shipped()) expect(args).not.toMatch(/\bch(own|mod) -R\b/);
    // modes are fixed where the files are built, in a stage that is not shipped
    const build = all.find(s => s.name === "build")!.steps.find(step => step.op === "RUN" && step.args.startsWith("pnpm build:server"))!;
    expect(build.args).toMatch(/ && chmod -R go-w dist dist-server skills$/);
    expect(chain("server").filter(step => step.args.includes("--from=build")).map(step => step.args)).toEqual([
      "/src/dist-native/duckdb/target ./duckdb", "/src/dist-server ./dist-server", "/src/dist ./dist", "/src/skills ./skills",
    ].map(path => `--from=build --chown=maus:maus ${path}`));
    // The Cloud home image, its edge and its tunnel connector are retired (ADR-0004).
    expect(dockerfile).not.toContain("usr/local/bin/caddy");
    expect(dockerfile).not.toContain("cloudflared");
  });

  it("scans the saved image for every throwaway build directory", () => {
    const scan = (workflow.jobs["build-and-smoke"].steps as { name?: string; run?: string }[])
      .find(step => step.name?.startsWith("Prove the image ships its files once"))!.run!;
    const cache = new RegExp(/cache = re\.compile\(r"(.*)"\)/.exec(scan)![1]);
    const removed = shipped().flatMap(step => [...step.args.matchAll(/\brm -rf ([^;&|]+)/g)].flatMap(match => match[1].trim().split(/\s+/)));
    const throwaway = [...new Set(removed.filter(path => path.startsWith("/tmp/")))].sort();
    expect(throwaway).toEqual(["/tmp/node-compile-cache", "/tmp/npm-cache", "/tmp/omb-build-home"]);
    for (const path of throwaway) expect(cache.test(`${path.slice(1)}/leftover`), path).toBe(true);
  });

  it("keeps each image's runtime contract", () => {
    const last = (steps: Step[], op: string) => steps.filter(step => step.op === op).at(-1)?.args;
    const server = chain("server");
    expect(last(server, "USER")).toBe("maus");
    expect(last(server, "VOLUME")).toBe('["/data"]');
    expect(last(server, "CMD")).toBe('["node", "dist-server/server-launcher.js"]');
    // A container platform runs the image with no --init: the image is its own.
    expect(last(server, "ENTRYPOINT")).toBe('["/usr/bin/tini", "-s", "--"]');
    expect(chain("runtime").find(step => step.op === "RUN" && step.args.includes("apt-get install"))!.args).toMatch(/ tini /);
    expect(last(server, "HEALTHCHECK")).toContain("http://127.0.0.1:8799/api/health");
    expect(last(chain("runtime"), "ENV")).toMatch(/^AGENT_BROWSER_EXECUTABLE_PATH=\/opt\/openmausbot-browser\/chrome .*NODE_ENV=production$/);
  });

  it("never runs a build step with HOME on the volume, so nothing lands in what a fresh volume starts with", () => {
    const steps = chain("server");
    const home = steps.findIndex(step => step.op === "ENV" && /(^|\s)HOME=\/data\b/.test(step.args));
    expect(home).toBeGreaterThan(-1);
    expect(steps.slice(home).filter(step => step.op === "RUN")).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("keeps only agent-browser's native binary, and refuses when the command is not one", () => {
    const { args } = browserRun();
    const start = args.indexOf("native=");
    const end = args.indexOf("&& agent-browser --version", start);
    expect(start).toBeGreaterThan(args.indexOf("agent-browser install"));
    expect(end).toBeGreaterThan(start);
    const prune = args.slice(start, end);
    const run = (target: string, elf = true) => {
      const root = mkdtempSync(join(tmpdir(), "omb-agent-browser-"));
      temporaryDirectories.push(root);
      const bin = join(root, "lib/node_modules/agent-browser/bin");
      mkdirSync(bin, { recursive: true });
      mkdirSync(join(root, "bin"));
      const names = ["agent-browser-darwin-arm64", "agent-browser-linux-arm64", "agent-browser-linux-musl-x64", "agent-browser-linux-x64", "agent-browser-win32-x64.exe", "agent-browser.js"];
      for (const name of names) writeFileSync(join(bin, name), name === "agent-browser-linux-x64" && elf ? "\x7fELF\x02\x01" : "#!/usr/bin/env node\n", { mode: 0o755 });
      symlinkSync(join(bin, target), join(root, "bin/agent-browser"));
      const result = spawnSync("sh", ["-c", prune], { env: { PATH: `${join(root, "bin")}:/usr/bin:/bin` }, encoding: "utf8" });
      return { status: result.status, left: readdirSync(bin).sort(), names };
    };
    expect(run("agent-browser-linux-x64")).toMatchObject({ status: 0, left: ["agent-browser-linux-x64", "agent-browser.js"] });
    // npm linking the JS wrapper instead must stop the build, not delete every native binary
    const wrapper = run("agent-browser.js");
    expect(wrapper.status).not.toBe(0);
    expect(wrapper.left).toEqual(wrapper.names);
    const script = run("agent-browser-linux-x64", false);
    expect(script.status).not.toBe(0);
    expect(script.left).toEqual(script.names);
  });

  it("builds the server image for linux/arm64 too: the DuckDB tree and the browser follow the image's CPU", () => {
    // The JavaScript build runs once on the build host; only the native tree is per CPU, staged after it.
    const build = all.find(s => s.name === "build")!;
    expect(build.platform).toBe("$BUILDPLATFORM");
    const declared = build.steps.findIndex(step => step.op === "ARG" && step.args === "TARGETARCH");
    expect(declared).toBeGreaterThan(build.steps.findIndex(step => step.op === "RUN" && step.args.startsWith("pnpm build:server")));
    const stage = build.steps.find(step => step.op === "RUN" && step.args.includes("prepare-duckdb.mjs"))!;
    expect(build.steps.indexOf(stage)).toBeGreaterThan(declared);
    if (process.platform !== "win32") {
      for (const [targetArch, arch] of [["amd64", "x64"], ["arm64", "arm64"], ["", "x64"]]) {
        const root = mkdtempSync(join(tmpdir(), "omb-duckdb-arch-"));
        temporaryDirectories.push(root);
        mkdirSync(join(root, "scripts"));
        // A stand-in for the staging script: it stages the CPU it is told to, and records which.
        writeFileSync(join(root, "scripts/prepare-duckdb.mjs"), 'import { mkdirSync, writeFileSync } from "node:fs"; const d = `dist-native/duckdb/linux-${process.env.OMB_DUCKDB_ARCH}`; mkdirSync(d, { recursive: true }); writeFileSync(`${d}/arch`, process.env.OMB_DUCKDB_ARCH);');
        const result = spawnSync("sh", ["-c", stage.args], { cwd: root, env: { PATH: process.env.PATH, TARGETARCH: targetArch }, encoding: "utf8" });
        expect(result.status, `${targetArch}: ${result.stderr}`).toBe(0);
        expect(readdirSync(join(root, "dist-native/duckdb")), targetArch).toEqual(["target"]);
        expect(readFileSync(join(root, "dist-native/duckdb/target/arch"), "utf8"), targetArch).toBe(arch);
      }
    }
    // Chrome for Testing has no Linux ARM64 build: an arm64 image takes Debian's Chromium at the same path.
    const runtime = chain("runtime");
    expect(runtime.slice(0, runtime.indexOf(browserRun()))).toContainEqual({ op: "ARG", args: "TARGETARCH" });
    expect(browserRun().args).toMatch(/if \[ "\$TARGETARCH" = arm64 \]; then .*apt-get install -y --no-install-recommends chromium .*ln -s \/usr\/lib\/chromium\/chromium \/opt\/openmausbot-browser\/chrome; +else .*agent-browser install .*; +fi/);
    // Published for both CPUs.
    const steps = workflow.jobs.publish.steps as { id?: string; uses?: string; with?: Record<string, string> }[];
    expect(steps.filter(step => step.uses?.startsWith("docker/build-push-action@"))).toHaveLength(1);
    const server = steps.findIndex(step => step.id === "server");
    const qemu = steps.findIndex(step => step.uses?.startsWith("docker/setup-qemu-action@"));
    expect(qemu).toBeGreaterThan(-1);
    expect(qemu).toBeLessThan(server);
    expect(steps[server].with!.platforms).toBe("linux/amd64,linux/arm64");
    expect(steps[server].with!.context).toBe("workbench");
    // and an arm64 runner proves the arm64 image boots, serves and browses before anything is published
    const arm = workflow.jobs["arm64-smoke"];
    expect(arm["runs-on"]).toBe("ubuntu-24.04-arm");
    expect(workflow.jobs.publish.needs).toEqual(expect.arrayContaining(["build-and-smoke", "arm64-smoke"]));
    const armRun = (arm.steps as { run?: string }[]).map(step => step.run ?? "").join("\n");
    expect(armRun).toContain("/api/health");
    expect(armRun).toContain("agent-browser --session ci-browser open");
  });

  it("builds and publishes only the server image: the Cloud home lane is retired", () => {
    const smoke = (workflow.jobs["build-and-smoke"].steps as { run?: string }[]).map(step => step.run ?? "").join("\n");
    expect(smoke).not.toContain("--target cloud-home");
    const steps = workflow.jobs.publish.steps as { id?: string; uses?: string; with?: Record<string, string> }[];
    const builds = steps.filter(step => step.uses?.startsWith("docker/build-push-action@"));
    expect(builds).toHaveLength(1);
    expect(builds[0].id).toBe("server");
    expect(builds[0].with).not.toHaveProperty("target");
    expect(builds[0].with).not.toHaveProperty("file");
    expect(builds[0].with!["cache-from"]).toBe("type=gha");
    expect(builds[0].with!["cache-to"]).toBe("type=gha,mode=max");
    expect(steps.some(step => step.id === "home" || step.id === "home-meta")).toBe(false);
    expect(JSON.stringify(workflow)).not.toContain("workbench-cloud-home");
    expect(dockerfile).not.toMatch(/cloud-home/);
    expect(dockerfile).not.toMatch(/^FROM caddy:/m);
  });

  it.skipIf(process.platform === "win32")("labels the published image with the data formats this commit reads and writes, outside the layers", () => {
    const steps = workflow.jobs.publish.steps as { id?: string; run?: string; with?: Record<string, string> }[];
    const format = steps.findIndex(step => step.id === "data-format");
    const meta = steps.findIndex(step => step.id === "meta");
    expect(format).toBeGreaterThanOrEqual(0);
    expect(meta).toBeGreaterThan(format);
    expect(steps[meta]!.with!.labels).toBe("${{ steps.data-format.outputs.labels }}");
    expect(dockerfile).not.toContain("org.openmausbot.data-format");
    const root = mkdtempSync(join(tmpdir(), "omb-data-format-labels-"));
    temporaryDirectories.push(root);
    const output = join(root, "output");
    writeFileSync(output, "");
    const result = spawnSync("bash", ["-e", "-c", steps[format]!.run!], { cwd: join(import.meta.dirname, ".."), env: { PATH: process.env.PATH, GITHUB_OUTPUT: output }, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(output, "utf8")).toBe(`labels<<EOF\norg.openmausbot.data-format.reads=${DATA_FORMAT.reads}\norg.openmausbot.data-format.writes=${DATA_FORMAT.writes}\nEOF\n`);
  });

  it("keys the browser and engine layers on the versions they install, so a release rebuilds them", () => {
    const runtime = all.find(s => s.name === "runtime")!.steps;
    const declared = runtime.findIndex(step => step.op === "ARG" && step.args.startsWith("CHROME_CACHE_TAG="));
    // declared after the apt step, so a Chrome release rebuilds only the browser layer
    expect(declared).toBeGreaterThan(runtime.findIndex(step => step.op === "RUN" && step.args.startsWith("apt-get update")));
    expect(declared).toBeLessThan(runtime.indexOf(browserRun()));
    expect(browserRun().args).toContain("${CHROME_CACHE_TAG");
    expect(runtime.findIndex(step => step.op === "ARG" && step.args.startsWith("CHROMIUM_CACHE_TAG="))).toBeLessThan(runtime.indexOf(browserRun()));
    expect(browserRun().args).toContain("${CHROMIUM_CACHE_TAG");
    const keys = (workflow.jobs.publish.steps as { id?: string; env?: Record<string, string> }[]).find(step => step.id === "keys")!;
    // The retired Cloud home lane was the only consumer of the engines' cache key.
    expect(keys.env).toBeUndefined();
  });

  it.skipIf(!jq)("resolves the current Chrome and Chromium releases, and keys on the date when a lookup fails", () => {
    const keys = (workflow.jobs.publish.steps as { id?: string; run?: string; env?: Record<string, string> }[]).find(step => step.id === "keys")!;
    const resolve = (ok: boolean) => {
      const root = mkdtempSync(join(tmpdir(), "omb-docker-keys-"));
      temporaryDirectories.push(root);
      const fake = (name: string, body: string) => writeFileSync(join(root, name), `#!/bin/sh\n${ok ? body : "exit 1"}\n`, { mode: 0o755 });
      fake("curl", `case "$*" in *madison*) printf ' chromium | 150.0.7871.100-1~deb12u1 | bookworm          | arm64\\n chromium | 156.0.8078.73-1~deb12u1  | bookworm-security | arm64\\n';; *) echo '{"channels":{"Stable":{"version":"154.0.8037.92","downloads":{}}}}';; esac`);
      const output = join(root, "output");
      writeFileSync(output, "");
      const result = spawnSync("bash", ["-e", "-c", keys.run!], {
        env: { ...keys.env, PATH: `${root}:${dirname(jq)}:/usr/bin:/bin`, GITHUB_OUTPUT: output }, encoding: "utf8",
      });
      expect(result.status, result.stderr).toBe(0);
      return Object.fromEntries(readFileSync(output, "utf8").trim().split("\n").map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
    };
    expect(resolve(true)).toEqual({ chrome: "154.0.8037.92", chromium: "156.0.8078.73-1~deb12u1" });
    const today = `date-${new Date().toISOString().slice(0, 10)}`;
    expect(resolve(false)).toEqual({ chrome: today, chromium: today });
  });

  // An init collects browser processes whose parents exit, and Chrome gets the
  // shared memory Workbench's desktop containers give it.
  it("runs every compose service of the server image with an init and Chrome's shared memory", () => {
    for (const file of ["../compose.yaml", "../deploy/docker-compose.yml", "../deploy/podman/compose.yaml"]) {
      const service = parse(readFileSync(new URL(file, import.meta.url), "utf8")).services.omb;
      expect(service.init, file).toBe(true);
      expect(service.shm_size, file).toBe("512m");
    }
  });

  // Caddy in the server's network (network_mode: service:omb) stayed in the old, dead one whenever the server's
  // container restarted alone, and HTTPS was refused while both looked healthy. It reaches the server over sockets in
  // a volume both mount instead, and the Caddyfile names the paths the server listens on.
  it("runs Caddy in its own container, reaching the server's sockets, never in the server's network", () => {
    for (const [file, caddyfile] of [["../compose.yaml", "../deploy/local/Caddyfile"], ["../deploy/docker-compose.yml", "../deploy/Caddyfile"]]) {
      const { services, volumes } = parse(readFileSync(new URL(file, import.meta.url), "utf8"));
      expect(services.caddy.network_mode, file).toBeUndefined();
      // `OMB_PHONE_RELAY=1` in .env reaches the server, never Caddy.
      expect(Object.keys(services.omb.environment), file).toContain("OMB_PHONE_RELAY");
      expect(Object.keys(services.caddy.environment ?? {}), file).not.toContain("OMB_PHONE_RELAY");
      expect(services.omb.ports, file).toBeUndefined();
      expect(services.caddy.ports.length, file).toBeGreaterThan(0);
      expect(services.omb.volumes, file).toContain("edge:/run/openmausbot");
      expect(services.caddy.volumes, file).toContain("edge:/run/openmausbot");
      expect(volumes.edge.driver_opts.type, file).toBe("tmpfs");
      const { OMB_TUNNEL_SOCKET: api, OMB_WEBHOOK_SOCKET: hooks } = services.omb.environment;
      expect([api, hooks], file).toEqual(["/run/openmausbot/http.sock", "/run/openmausbot/hooks.sock"]);
      // The local Caddyfile proxies the API twice: once for the trusted TLS terminator, once for everyone else.
      const proxied = [...new Set([...readFileSync(new URL(caddyfile, import.meta.url), "utf8").matchAll(/reverse_proxy (\S+)/g)].map((m) => m[1]))];
      expect(proxied, caddyfile).toEqual([`unix/${hooks}`, `unix/${api}`]);
    }
  });
});

