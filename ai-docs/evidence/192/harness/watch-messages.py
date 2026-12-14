#!/usr/bin/env python3
"""Continuously poll a Workbench data dir; log each new user text and each bot text turning non-empty."""
import json, os, sqlite3, sys, time

data_dir, out_path = sys.argv[1], sys.argv[2]
db = os.path.join(data_dir, "messages.db")

def q(sql, args=(), strict=False):
    attempts = 50 if strict else 3
    last = None
    for _ in range(attempts):
        for uri in (f"file:{db}?mode=ro", f"file:{db}?mode=ro&immutable=1"):
            try:
                con = sqlite3.connect(uri, uri=True, timeout=1.0)
                rows = con.execute(sql, args).fetchall()
                con.close()
                return rows
            except Exception as e:
                last = e
        time.sleep(0.1)
    if strict:
        raise last
    return None

def now_ms():
    return int(time.time() * 1000)

log = open(out_path, "a", buffering=1)
def emit(kind, **kw):
    ms = now_ms()
    log.write(json.dumps({"event": kind, "wallMs": ms, "iso": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(ms/1000)) + f".{ms%1000:03d}Z", **kw}, ensure_ascii=False) + "\n")

base = q("select lower(role), kind, count(*) from messages group by lower(role), kind", strict=True)
base_map = {f"{r}/{k}": n for r, k, n in base}
max_user_at = q("select coalesce(max(at),0) from messages where lower(role)='user'", strict=True)[0][0]
max_bot_at = q("select coalesce(max(at),0) from messages where lower(role)='bot' and kind='text' and text is not null and trim(text)<>''", strict=True)[0][0]
emit("watch_start", dataDir=data_dir, baseline=base_map, maxUserAt=max_user_at, maxBotTextAt=max_bot_at)

seen_users = set()
seen_bots = set()
start = time.time()
while time.time() - start < 1200:
    rows = q("select thread_id, id, at, substr(text,1,160) from messages where lower(role)='user' and kind='text' and at > ? and length(trim(coalesce(text,''))) > 0 order by at, id", (max_user_at,))
    if rows:
        for tid, mid, at, preview in rows:
            key = (tid, mid)
            if key in seen_users: continue
            seen_users.add(key)
            emit("user_message", id=mid, threadId=tid, at=at, preview=preview)
    rows = q("select thread_id, id, at, length(text), substr(text,1,200) from messages where lower(role)='bot' and kind='text' and at > ? and length(trim(coalesce(text,''))) > 0 order by at, id", (max_bot_at,))
    if rows:
        for tid, mid, at, length, preview in rows:
            key = (tid, mid)
            if key in seen_bots: continue
            seen_bots.add(key)
            kind = "first_bot_text" if len(seen_bots) == 1 else "bot_text"
            emit(kind, id=mid, threadId=tid, at=at, length=length, preview=preview)
    time.sleep(0.04)
emit("watch_timeout")
