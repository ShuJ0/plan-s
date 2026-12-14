#!/usr/bin/env python3
import json, os, re, datetime, sys
base = sys.argv[1]
def iso_ms(s):
    return int(datetime.datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()*1000)
def parse_marks(d):
    return [json.loads(l) for l in open(os.path.join(d,'marks.tsv'))]
def parse_watcher(d):
    return [json.loads(l) for l in open(os.path.join(d,'watcher.log'))]
summary = {}
for r in ['run-1','run-2','run-3']:
    d = os.path.join(base, r)
    marks = parse_marks(d); watcher = parse_watcher(d)
    mark = {m['label']: m['wallMs'] for m in marks}
    t0 = mark['t0_before_double_click']
    log = open(os.path.join(d,'server.log'), errors='replace').read().splitlines()
    fork=[]; ready=[]; perf=[]; errs=[]
    for l in log:
        m = re.match(r'\[([0-9T:\-.]+Z)\]', l)
        if not m: continue
        ts = iso_ms(m.group(1)); line_ms = ts - t0
        if not (-1500 <= line_ms <= 70000): continue
        if 'fork ' in l and 'desktop-entry.mjs' in l: fork.append({'ms': line_ms, 'line': l})
        if 'server ready' in l: ready.append({'ms': line_ms, 'line': l})
        if '[perf] engine turn' in l: perf.append({'ms': line_ms, 'line': l})
        if re.search(r'unknown model option|rpc_error|Invalid params|turn failed', l, re.I): errs.append({'ms': line_ms, 'line': l})
    ev = {}
    for l in open(os.path.join(d,'events-keylines.txt')).read().splitlines():
        try: e = json.loads(l)
        except: continue
        eid = e.get('eventId')
        if eid and eid not in ev: ev[eid] = e
    evwin = []
    for e in ev.values():
        cat = e.get('createdAt')
        if not cat: continue
        ts = iso_ms(cat)
        if t0-1500 <= ts <= t0+70000:
            evwin.append({k: e.get(k) for k in ('eventId','type','createdAt','ok','model','modelFallback','message','providerInstanceId') if k in e})
    bots_before = json.load(open(os.path.join(d,'bots-before.json')))
    bots_after = json.load(open(os.path.join(d,'bots-after.json')))
    users = [w for w in watcher if w['event']=='user_message']
    bots = [w for w in watcher if w['event'] in ('first_bot_text','bot_text')]
    first_bot = bots[0] if bots else None
    first_user = users[0] if users else None
    timeline = {
        'run': r,
        't0_before_double_click': t0,
        't0_iso': datetime.datetime.fromtimestamp(t0/1000).isoformat(timespec='milliseconds'),
        'marks_ms_from_t0': {k: v - t0 for k, v in mark.items()},
        'server_fork_ms': fork[0]['ms'] if fork else None,
        'server_ready_ms': ready[0]['ms'] if ready else None,
        'first_screen_observed_ms': (mark.get('first_screen', 0) - t0) if 'first_screen' in mark else None,
        'user_prompts': [{'wallMs': w['wallMs'], 'from_t0_ms': w['wallMs']-t0, 'db_at': w.get('at'), 'preview': w.get('preview')} for w in users],
        'bot_replies': [{'wallMs': w['wallMs'], 'from_t0_ms': w['wallMs']-t0, 'db_at': w.get('at'), 'preview': w.get('preview'), 'length': w.get('length')} for w in bots],
        'launch_to_first_result_ms': (first_bot['wallMs'] - t0) if first_bot else None,
        'send_to_first_result_ms': (first_bot['wallMs'] - first_user['wallMs']) if (first_bot and first_user) else None,
        'perf_lines': perf,
        'error_lines_rpc_unknown': errs,
        'events_in_run_window': evwin,
        'events_summary': {
            'session_started': sum(1 for e in evwin if e.get('type')=='session.started'),
            'turn_completed': sum(1 for e in evwin if e.get('type')=='turn.completed'),
            'turn_completed_ok': sum(1 for e in evwin if e.get('type')=='turn.completed' and e.get('ok') is True),
            'runtime_notice': sum(1 for e in evwin if e.get('type')=='runtime.notice'),
            'model_fallback': sum(1 for e in evwin if e.get('modelFallback')),
            'turn_failed': sum(1 for e in evwin if e.get('type')=='turn.failed'),
        },
        'model': {
            'bots_before': bots_before[0].get('modelSelection'),
            'bots_after': bots_after[0].get('modelSelection'),
            'session_models': sorted({e.get('model') for e in evwin if e.get('type')=='session.started' and e.get('model')}),
            'fallbacks': [e.get('modelFallback') for e in evwin if e.get('modelFallback')],
        },
    }
    json.dump(timeline, open(os.path.join(d,'timeline.json'),'w'), ensure_ascii=False, indent=1)
    summary[r] = {
        'launch_to_first_result_ms': timeline['launch_to_first_result_ms'],
        'send_to_first_result_ms': timeline['send_to_first_result_ms'],
        'server_ready_ms': timeline['server_ready_ms'],
        'first_screen_observed_ms': timeline['first_screen_observed_ms'],
        'events_summary': timeline['events_summary'],
        'bots_before': timeline['model']['bots_before'],
        'bots_after': timeline['model']['bots_after'],
        'rpc_unknown_error_lines': len(errs),
    }
    print(r, json.dumps(summary[r], ensure_ascii=False))
json.dump(summary, open(os.path.join(base,'summary.json'),'w'), ensure_ascii=False, indent=1)
