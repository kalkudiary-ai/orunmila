"""witness-capacity: what Orunmila (Glove AND Sentinel, joined) recorded, over the whole log.

Usage: python3 -I review/witness-capacity.py [--wj review/witness-join.py] [--log EVENTS.jsonl] [--sessions DIR]

Report Orunmila's coverage with this, never one witness's rate alone (O, 2026-11-20).

There is no Glove rate and no Sentinel rate. Every event is one row with both witnesses' verdict,
using witness-join's pairing (write on the same path within -1..+3 s; a command ending within
-3..+1 s; else a command's span, NF77). Prints counts only, never content. Read-only.

W4 (fix round 3, 2026-12-02): a folder counts as watched only for the times it was watched. Before, a folder the
Sentinel ever wrote a row for counted as watched for the whole log, so an agent edit there at a time no watcher ran
read as "Glove only: inside a watched folder" (a Sentinel miss) when the truth is that no one was watching. The times
come from (1) each intake session log in --sessions (default ~/.orunmila/sessions): its header's project_root and
config.watch_extra were watched from the header's observed_at to the log's last record (the router watches a session's
root from its first payload until it is released); W1's watcher start/stop rows, once written, take their place; and
(2) for the old event log's own Sentinel (orunmila watch / watch-fs, which wrote no start or stop), each run of its rows
with no gap over --gap minutes (default 30) is taken as one watched span, from its first row to its last: an inference,
labelled so. An edit inside a folder at a time no span covers is "unproven: no watch shown at that time", never a miss.
Structured fields only (path, ts, observed_at, project_root); the session logs' first and last lines alone are read.
"""
import argparse, bisect, collections, importlib.util, os

ap = argparse.ArgumentParser()
ap.add_argument("--wj", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "witness-join.py"))
ap.add_argument("--log", default=os.path.expanduser("~/.orunmila/events.jsonl"))
ap.add_argument("--sessions", default=os.path.expanduser("~/.orunmila/sessions"))
ap.add_argument("--gap", type=float, default=30.0)
a = ap.parse_args()
spec = importlib.util.spec_from_file_location("wj", a.wj)
wj = importlib.util.module_from_spec(spec); spec.loader.exec_module(wj)
import json

events, rows_read = [], 0
for line in open(a.log, encoding="utf-8"):
    rows_read += 1
    try:
        e = json.loads(line)
    except ValueError:
        continue
    if e.get("ts"):
        e["_t"] = wj.t(e["ts"]); events.append(e)
span = wj.span_starts(events)

sen = [e for e in events if e.get("source") == "fs-sentinel" and e.get("type") == "file_write"]
roots = set()
for s in sen:
    p, r = s.get("path") or "", s.get("rel_path") or ""
    if r and p.endswith(r):
        roots.add(p[: len(p) - len(r)])
# W4: when each folder was watched, as [start, end] spans in the same seconds wj.t gives.
spans = collections.defaultdict(list)
def first_last(f):
    with open(f, "rb") as h:
        first = h.readline()
        h.seek(0, 2); size = h.tell(); h.seek(max(0, size - 65536))
        tail = [l for l in h.read().split(b"\n") if l.strip()]
    return json.loads(first), json.loads(tail[-1]) if tail else None
session_logs = 0
if os.path.isdir(a.sessions):
    for name in sorted(os.listdir(a.sessions)):
        f = os.path.join(a.sessions, name, "raw.jsonl")
        if not os.path.isfile(f):
            continue
        try:
            head, last = first_last(f)
        except (ValueError, OSError):
            continue
        if not head or head.get("record") != "session_header" or not last or not head.get("observed_at") or not last.get("observed_at"):
            continue
        session_logs += 1
        cfg = head.get("config") or {}
        for r in [head.get("project_root")] + list(cfg.get("watch_extra") or []):
            if r:
                spans[r.rstrip("/") + "/"].append((wj.t(head["observed_at"]), wj.t(last["observed_at"]), "session log"))
by_root = collections.defaultdict(list)
for s in sen:
    p, r = s.get("path") or "", s.get("rel_path") or ""
    if r and p.endswith(r):
        by_root[p[: len(p) - len(r)]].append(s["_t"])
for r, ts in by_root.items():
    ts.sort(); lo = prev = ts[0]
    for x in ts[1:] + [None]:
        if x is None or x - prev > a.gap * 60:
            spans[r].append((lo, prev, "inferred from its own rows")); lo = x
        if x is not None:
            prev = x
roots |= set(spans)
inroot = lambda p: bool(p) and any(p.startswith(r) for r in roots)
def watched_at(p, t):
    return any(p.startswith(r) and any(lo - wj.W_BEFORE <= t <= hi + wj.W_AFTER for lo, hi, _ in sp) for r, sp in spans.items())

gw = sorted((e for e in events if e.get("source") == "hook" and e.get("type") == "file_write"), key=lambda e: e["_t"])
gc = sorted((e for e in events if e.get("source") == "hook" and e.get("type") == "command_run"), key=lambda e: e["_t"])
gw_by_path = collections.defaultdict(list)
for w in gw:
    gw_by_path[w.get("path")].append(w["_t"])
gc_t = [c["_t"] for c in gc]

def near(ts_list, lo, hi):
    i = bisect.bisect_left(ts_list, lo)
    return i < len(ts_list) and ts_list[i] <= hi

# Every Sentinel row: which Glove record explains it (closest evidence first).
srow = collections.Counter()
sen_by_path = collections.defaultdict(list)
for s in sen:
    sen_by_path[s.get("path")].append(s["_t"])
    if near(gw_by_path.get(s.get("path"), []), s["_t"] - wj.W_AFTER, s["_t"] + wj.W_BEFORE):
        srow["both: the agent's edit"] += 1
    elif near(gc_t, s["_t"] - wj.W_BEFORE, s["_t"] + wj.W_AFTER):
        srow["both: a command ending within 3 s"] += 1
    else:
        i = bisect.bisect_left(gc_t, s["_t"])   # commands ending after the change, earliest first
        hit = any(span[id(gc[j])] <= s["_t"] for j in range(i, min(i + 50, len(gc))) if gc_t[j] - s["_t"] <= wj.MAX_RUN)
        srow["both: inside a command's span (inferred)" if hit else "Sentinel only: no Glove cause"] += 1
for v in sen_by_path.values():
    v.sort()

# Every Glove edit: did the Sentinel see it?
grow = collections.Counter()
for w in gw:
    if near(sen_by_path.get(w.get("path"), []), w["_t"] - wj.W_BEFORE, w["_t"] + wj.W_AFTER):
        grow["both: Sentinel saw it"] += 1
    elif not inroot(w.get("path")):
        grow["Glove; Sentinel not watching (outside watched folders)"] += 1
    elif w.get("failed"):
        grow["Glove; edit failed, nothing to see"] += 1
    elif not watched_at(w.get("path"), w["_t"]):
        grow["Glove; unproven: inside a folder watched at other times, no watch shown at this time"] += 1
    else:
        grow["Glove only: inside a watched folder"] += 1

other = collections.Counter(e.get("type") for e in events
                            if e.get("source") != "fs-sentinel" and e.get("type") != "file_write")

def show(title, c):
    n = sum(c.values()); print(f"\n{title}: {n}")
    for k, v in sorted(c.items(), key=lambda x: -x[1]):
        print(f"  {v:7d}  {100*v/max(1,n):5.1f}%  {k}")

print(f"rows read: {rows_read}; events with a time: {len(events)}; watched folders seen: {len(roots)}")
print(f"watched spans: {sum(len(v) for v in spans.values())} ({sum(1 for v in spans.values() for x in v if x[2] == 'session log')} from {session_logs} intake session logs, the rest inferred from the old Sentinel's own rows, gap {a.gap:g} min)")
print(f"from {min(e['ts'] for e in events)} to {max(e['ts'] for e in events)}")
show("Disk changes (each with both witnesses' verdict)", srow)
show("Agent edits (each with both witnesses' verdict)", grow)
show("Other Glove records (a command's disk changes, if any, are in the first table; the rest has no disk side)", other)
