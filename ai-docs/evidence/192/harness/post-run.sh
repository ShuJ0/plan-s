#!/bin/sh
set -eu
RUN="$1"; DIR="$HOME/t192/runs/$RUN"
"$HOME/t192/bin/snapshot.sh" "$HOME/.workbench" > "$DIR/process-tree.txt" 2>&1 || true
ps -axww -o pid=,ppid=,pgid=,command= > "$DIR/ps-full.txt" 2>&1 || true
cp "$HOME/.workbench/bots.json" "$DIR/bots-after.json"
sqlite3 "$HOME/.workbench/messages.db" "select thread_id||'|'||at||'|'||role||'|'||kind||'|'||length(coalesce(text,''))||'|'||replace(substr(coalesce(text,''),1,300),char(10),' ') from messages order by at" > "$DIR/messages-after.txt" 2>&1 || true
python3 - "$HOME/.workbench" "$DIR" <<'PY'
import sys,glob,json,os
data,out=sys.argv[1],sys.argv[2]
lines=[]
for p in glob.glob(os.path.join(data,"events","*.ndjson"))+glob.glob(os.path.join(data,"native","*.ndjson")):
    for line in open(p,errors="replace"):
        low=line.lower()
        if any(k in low for k in ('"session.started"','"turn.completed"','"turn.failed"','"runtime.notice"','modelfallback','"rpc_error"','unknown model option')):
            lines.append(line.strip()[:4000])
open(os.path.join(out,"events-keylines.txt"),"w").write("\n".join(lines)+"\n")
PY
cp "$HOME/Library/Logs/Workbench/server.log" "$DIR/server.log" 2>/dev/null || true
for f in screencapture watcher; do
  if [ -f "$DIR/$f.pid" ]; then kill -INT "$(cat "$DIR/$f.pid")" 2>/dev/null || true; fi
done
sleep 2
python3 - "$DIR" <<'PY'
import sys,time,json,os
d=sys.argv[1]
closed={"closedWallMs":int(time.time()*1000),"files":sorted(os.listdir(d))}
open(os.path.join(d,"run-close.json"),"w").write(json.dumps(closed,indent=1))
PY
echo "closed $RUN"
