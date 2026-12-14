#!/bin/sh
set -eu
RUN="$1"; SEED="${2:-}"
ROOT="$HOME/t192"; DIR="$ROOT/runs/$RUN"
if pgrep -f "Desktop/Workbench.app/Contents/MacOS/Workbench" >/dev/null 2>&1; then
  echo "ERROR: Workbench still running" >&2; exit 1
fi
mkdir -p "$DIR"
rm -f "$DIR/watcher.log" "$DIR/events-keylines.txt" "$DIR/process-tree.txt" "$DIR/bots-before.json" "$DIR/bots-after.json" "$DIR/messages-after.txt" "$DIR/marks.tsv" "$DIR/run-info.json"
if [ -n "$SEED" ]; then
  rm -rf "$HOME/.workbench.t192-prev"
  if [ -d "$HOME/.workbench" ]; then mv "$HOME/.workbench" "$HOME/.workbench.t192-prev"; fi
  cp -R "$SEED" "$HOME/.workbench"
  chmod 700 "$HOME/.workbench"
fi
rm -f "$HOME/.workbench/openmausbot-server.lease" 2>/dev/null || true
rm -rf "$HOME/.workbench/.openmausbot-server-child" 2>/dev/null || true
cp "$HOME/.workbench/bots.json" "$DIR/bots-before.json"
cp "$HOME/.workbench/config.json" "$DIR/config-before.json" 2>/dev/null || true
nohup python3 "$HOME/tmp/watch-messages.py" "$HOME/.workbench" "$DIR/watcher.log" >/dev/null 2>&1 </dev/null &
echo $! > "$DIR/watcher.pid"
rm -f "$DIR/recording.mov" "$DIR/screencapture.log"
nohup screencapture -v -k -x "$DIR/recording.mov" >"$DIR/screencapture.log" 2>&1 </dev/null &
echo $! > "$DIR/screencapture.pid"
sleep 1
screencapture -x "$DIR/00-desktop.png"
python3 - "$DIR" <<'PY'
import sys,time,json
d=sys.argv[1]
info={"preparedWallMs":int(time.time()*1000),"host":"botmac","dataDir":"/Users/lume/.workbench","appDir":"/Users/lume/Desktop/Workbench.app"}
open(d+"/run-info.json","w").write(json.dumps(info,indent=1))
PY
echo "prepared $RUN"
