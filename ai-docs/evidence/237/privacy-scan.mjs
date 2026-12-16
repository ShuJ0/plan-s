// H9 evidence-boundary scanner: verifies committed evidence contains no real bot ids,
// real memory snippets, or credentials; verifies local logs/config/export archives have
// zero credential hits; reports real memory presence only where functionally required (local export archives).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

const arg = (n, d = "") => { const i = process.argv.indexOf(`--${n}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const copy = resolve(arg("copy", "/tmp/omb-237-final-copy"));
const evidenceDir = resolve(arg("evidence", "ai-docs/evidence/237"));
const tempRoot = arg("temp-root", "") ? resolve(arg("temp-root")) : "";
const outPath = resolve(arg("out", join(evidenceDir, "raw/final-privacy-scan.json")));
const sha = (b) => createHash("sha256").update(b).digest("hex");

function walk(root, skipDirs = new Set()) {
  const out = [];
  const go = (dir) => {
    let names = []; try { names = readdirSync(dir).sort(); } catch { return; }
    for (const name of names) {
      const full = join(dir, name);
      let st; try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) { if (!skipDirs.has(name)) go(full); }
      else if (st.isFile() && st.size < 200_000_000) out.push({ full, rel: relative(root, full), size: st.size });
    }
  };
  go(root); return out;
}

// Secrets actually held by this machine for this test context.
const secrets = new Set();
for (const home of [join(homedir(), ".dsh"), join(homedir(), ".workbench")]) {
  const cred = join(home, ".credentials.yaml");
  try { for (const m of readFileSync(cred, "utf8").matchAll(/token:\s*["']?([^\s"']+)/g)) if (m[1].length >= 8) secrets.add(m[1]); } catch {}
}
function collectSecrets(v, path = "") {
  if (typeof v === "string" && v.length >= 8 && /(key|token|secret|password)$/i.test(path.split(".").pop() || "")) secrets.add(v);
  else if (Array.isArray(v)) v.forEach((x, i) => collectSecrets(x, `${path}.${i}`));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) collectSecrets(x, path ? `${path}.${k}` : k);
}
try { collectSecrets(JSON.parse(readFileSync(join(homedir(), ".workbench/config.json"), "utf8"))); } catch {}

// Real ids and memory snippets from the isolated real copy.
const workspaceIds = existsSync(join(copy, "workspaces")) ? readdirSync(join(copy, "workspaces")).filter((x) => existsSync(join(copy, "workspaces", x, "MEMORY.md"))) : [];
const snippets = new Set();
function addSnippets(text) {
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "").replace(/^#+\s*/, "").trim();
    if (line.length >= 12 && !/^https?:\/\//.test(line)) {
      snippets.add(line);
      if (line.length > 24) snippets.add(line.slice(0, 24));
    }
  }
}
if (existsSync(copy)) {
  for (const id of workspaceIds) {
    const ws = join(copy, "workspaces", id);
    try { addSnippets(readFileSync(join(ws, "MEMORY.md"), "utf8")); } catch {}
    for (const f of walk(join(ws, "memory"))) {
      if (/\.(md|txt|json|jsonl)$/.test(f.full)) { try { addSnippets(readFileSync(f.full, "utf8")); } catch {} }
    }
  }
  for (const name of ["profile-learned.json", "memory-upkeep.json"]) {
    try {
      const j = JSON.parse(readFileSync(join(copy, name), "utf8"));
      const texts = [];
      const rec = (v) => { if (typeof v === "string") texts.push(v); else if (Array.isArray(v)) v.forEach(rec); else if (v && typeof v === "object") Object.values(v).forEach(rec); };
      rec(j); texts.forEach(addSnippets);
    } catch {}
  }
  try {
    const cfg = JSON.parse(readFileSync(join(copy, "config.json"), "utf8"));
    if (typeof cfg?.profile?.aboutMe === "string") addSnippets(cfg.profile.aboutMe);
  } catch {}
}
const snippetList = [...snippets];

function scanText(label, text) {
  let secretHits = 0;
  for (const s of secrets) if (text.includes(s)) secretHits += 1;
  let patternHits = 0;
  if (/sk-[A-Za-z0-9_-]{20,}/.test(text) || /Bearer\s+[A-Za-z0-9._-]{28,}/.test(text)) patternHits += 1;
  let idHits = 0;
  for (const id of workspaceIds) if (id.length >= 8 && text.includes(id)) idHits += 1;
  let snippetHits = 0;
  for (const sn of snippetList) if (text.includes(sn)) { snippetHits += 1; break; }
  return { label, secretHits, patternHits, idHits, snippetHits };
}

const evidenceFiles = walk(evidenceDir);
const evidenceScans = evidenceFiles.map((f) => {
  let text = "";
  try { text = readFileSync(f.full, "utf8"); } catch {}
  return scanText(f.rel, text);
});
const evidenceSummary = {
  filesScanned: evidenceFiles.length,
  realBotIdsTracked: workspaceIds.length,
  memorySnippetsTracked: snippetList.length,
  secretsTracked: secrets.size,
  botIdHits: evidenceScans.filter((x) => x.idHits > 0).map((x) => x.label),
  memorySnippetHits: evidenceScans.filter((x) => x.snippetHits > 0).map((x) => x.label),
  credentialHits: evidenceScans.filter((x) => x.secretHits > 0).map((x) => x.label),
  credentialPatternHits: evidenceScans.filter((x) => x.patternHits > 0).map((x) => x.label),
};

function scanZip(path) {
  const data = readFileSync(path); let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65_557); i -= 1) if (data.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return { entries: 0, secretHits: 0, memorySnippetPresent: false, patternHits: 0 };
  const total = data.readUInt16LE(eocd + 10); let off = data.readUInt32LE(eocd + 16);
  let entries = 0, secretHits = 0, patternHits = 0, memorySnippetPresent = false;
  for (let i = 0; i < total; i += 1) {
    const method = data.readUInt16LE(off + 10), csize = data.readUInt32LE(off + 20), nlen = data.readUInt16LE(off + 28), elen = data.readUInt16LE(off + 30), clen = data.readUInt16LE(off + 32), lhoff = data.readUInt32LE(off + 42);
    const lnlen = data.readUInt16LE(lhoff + 26), lelen = data.readUInt16LE(lhoff + 28);
    const payload = data.subarray(lhoff + 30 + lnlen + lelen, lhoff + 30 + lnlen + lelen + csize);
    try {
      const raw = method === 0 ? payload : method === 8 ? inflateRawSync(payload) : null;
      if (raw) {
        entries += 1; const text = raw.toString("utf8");
        for (const s of secrets) if (text.includes(s)) secretHits += 1;
        if (/sk-[A-Za-z0-9_-]{20,}/.test(text) || /Bearer\s+[A-Za-z0-9._-]{28,}/.test(text)) patternHits += 1;
        if (!memorySnippetPresent && snippetList.some((sn) => text.includes(sn))) memorySnippetPresent = true;
      }
    } catch {}
    off += 46 + nlen + elen + clen;
  }
  return { entries, secretHits, patternHits, memorySnippetPresent };
}

let localTemp = null;
if (tempRoot && existsSync(tempRoot)) {
  const files = walk(tempRoot, new Set([".pg0"]));
  let textFiles = 0, secretHits = 0, patternHits = 0, memoryLogBodyHits = 0, zips = 0, zipSecretHits = 0, zipMemoryPresent = 0;
  const memoryFilesInLogs = [];
  for (const f of files) {
    if (f.full.endsWith(".zip")) {
      const z = scanZip(f.full); zips += 1; zipSecretHits += z.secretHits + z.patternHits; if (z.memorySnippetPresent) zipMemoryPresent += 1; continue;
    }
    if (f.full.endsWith(".tar.zst")) continue; // compressed backup archive; verified separately
    let text = ""; try { text = readFileSync(f.full, "utf8"); } catch { continue; }
    if (text.includes("\u0000")) continue;
    textFiles += 1;
    for (const s of secrets) if (text.includes(s)) secretHits += 1;
    if (/sk-[A-Za-z0-9_-]{20,}/.test(text) || /Bearer\s+[A-Za-z0-9._-]{28,}/.test(text)) patternHits += 1;
    const isExportOrDry = /archives|dry-run|import-out|roundtrip-export|export\.zip|backup-pre-switch/.test(f.rel);
    if (!isExportOrDry) {
      if (/(^|\/)(memory\/log\/|memory-journal\/).*\.(md|jsonl)$|\.log$/.test(f.rel) && snippetList.some((sn) => text.includes(sn))) { memoryLogBodyHits += 1; memoryFilesInLogs.push(f.rel); }
    }
  }
  localTemp = { filesScanned: files.length, textFilesScanned: textFiles, credentialHits: secretHits, credentialPatternHits: patternHits, logOrBodyMemorySnippetHits: memoryLogBodyHits, logOrBodyMemorySnippetFiles: memoryFilesInLogs.slice(0, 10), zipArchivesScanned: zips, zipCredentialHits: zipSecretHits, zipArchivesContainingRealMemoryAsExpected: zipMemoryPresent, note: "export archives/backup contain real memory by design and stay local only; credentials must be 0 everywhere" };
}

const report = {
  version: 1, scannedAt: new Date().toISOString(),
  evidenceDir: "ai-docs/evidence/237 (committed candidate)",
  copyPath: copy,
  copyPermissions: existsSync(copy) ? (statSync(copy).mode & 0o777).toString(8) : null,
  evidence: evidenceSummary,
  localTemp,
  pass: {
    evidenceNoBotIds: evidenceSummary.botIdHits.length === 0,
    evidenceNoMemorySnippets: evidenceSummary.memorySnippetHits.length === 0,
    evidenceNoCredentials: evidenceSummary.credentialHits.length === 0 && evidenceSummary.credentialPatternHits.length === 0,
    localNoCredentials: !localTemp || (localTemp.credentialHits === 0 && localTemp.credentialPatternHits === 0 && localTemp.zipCredentialHits === 0),
    localLogsNoRealMemoryBody: !localTemp || localTemp.logOrBodyMemorySnippetHits === 0,
  },
};
report.allPass = Object.values(report.pass).every(Boolean);
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
console.log(JSON.stringify(report, null, 2));
