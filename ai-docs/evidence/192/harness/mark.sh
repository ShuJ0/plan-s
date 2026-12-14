#!/bin/sh
RUN="$1"; LABEL="$2"; DIR="$HOME/t192/runs/$RUN"
python3 - "$DIR/marks.tsv" "$LABEL" <<'PY'
import sys,time,json
p,label=sys.argv[1],sys.argv[2]
with open(p,"a") as f:
    f.write(json.dumps({"label":label,"wallMs":int(time.time()*1000)})+"\n")
PY
