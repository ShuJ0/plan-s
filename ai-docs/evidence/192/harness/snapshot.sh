#!/bin/sh
# Print VM time, the Workbench process tree, and relevant profile facts.
DATA_DIR="${1:-$HOME/.workbench}"
echo "== vm-date: $(date '+%Y-%m-%d %H:%M:%S %z') epoch-ms=$(python3 -c 'import time;print(int(time.time()*1000))')"
echo "== workbench process tree (pid ppid pgid command, root=/Users/lume/Desktop/Workbench.app)"
python3 - <<'PY'
import subprocess
out = subprocess.run(["ps", "-axww", "-o", "pid=,ppid=,pgid=,command="], capture_output=True, text=True).stdout.splitlines()
rows = {}
for line in out:
    parts = line.strip().split(None, 3)
    if len(parts) < 4: continue
    pid, ppid, pgid, cmd = int(parts[0]), int(parts[1]), int(parts[2]), parts[3]
    rows[pid] = (ppid, pgid, cmd)
children = {}
for pid, (ppid, pgid, cmd) in rows.items(): children.setdefault(ppid, []).append(pid)
roots = [pid for pid, (ppid, pgid, cmd) in rows.items() if cmd.startswith("/Users/lume/Desktop/Workbench.app/Contents/MacOS/Workbench")]
seen = set()
lines = []
def show(pid, depth=0):
    seen.add(pid)
    ppid, pgid, cmd = rows[pid]
    lines.append("  "*depth + f"{pid} ppid={ppid} pgid={pgid} {cmd}")
    for c in sorted(children.get(pid, [])): show(c, depth+1)
for r in sorted(roots): show(r)
for l in lines: print(l)
print("== roots:", roots)
bad = []
for r in roots:
    stack = [r]
    while stack:
        p = stack.pop()
        for c in children.get(p, []):
            stack.append(c)
            cmd = rows[c][2]
            if any(k in cmd for k in ("/bin/sh", "/bin/zsh", " zsh ", " vite", "dev-server", "server/dev-server", "server/dev.ts")):
                bad.append((c, cmd))
print("== shell/dev-server descendants:", bad if bad else "NONE")
print("== dsh descendants:", [c for c in seen if "node /usr/local/bin/dsh --profile acp" in rows[c][2]])
PY
echo "== process overview (only Workbench/dsh families, excluding harness)"
python3 - <<'PY'
import subprocess, os
out = subprocess.run(["ps", "-axww", "-o", "pid=,ppid=,pgid=,command="], capture_output=True, text=True).stdout.splitlines()
me = os.getpid()
for line in out:
    parts = line.strip().split(None, 3)
    if len(parts) < 4: continue
    pid, ppid, pgid, cmd = int(parts[0]), int(parts[1]), int(parts[2]), parts[3]
    if any(k in cmd for k in ("Desktop/Workbench.app/", "node /usr/local/bin/dsh --profile acp")):
        print(pid, ppid, pgid, cmd)
PY
echo "== bots.json modelSelection"
python3 - "$DATA_DIR" <<'PY'
import json, sys, os
p = os.path.join(sys.argv[1], "bots.json")
try:
    bots = json.load(open(p))
    for b in bots:
        print(json.dumps({"id": b.get("id"), "name": b.get("name"), "modelSelection": b.get("modelSelection"), "tasks": [{"threadId": t.get("threadId"), "title": t.get("title"), "modelSelection": t.get("modelSelection"), "status": t.get("status")} for t in b.get("tasks", [])]}, ensure_ascii=False))
except Exception as e:
    print("bots.json error:", e)
PY
