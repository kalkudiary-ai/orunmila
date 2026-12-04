# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Olusegun Oluwatosin Ayoade
"""field-notes: the session counts and the agent-behaviour field notes of the free white paper (section 5's
setting and section 7.1's table), from Orunmila's event log.

Usage: python3 -I scripts/measure/field-notes.py [--log EVENTS.jsonl]   (default ~/.orunmila/events.jsonl)

Reads the log read-only and selects only on structured fields (source, type, session_id, turn_id, sub_agent_id,
agent, failed, exit_code, path, command, ts, and the lengths of text fields). Prints counts only, never content.
Counts drift between runs while the log is live. They describe one user's sessions: no model, no prediction.
"""
import argparse, collections, json, os, statistics as st

ap = argparse.ArgumentParser()
ap.add_argument("--log", default=os.path.expanduser("~/.orunmila/events.jsonl"))
a = ap.parse_args()

ev = []
for line in open(a.log, encoding="utf-8"):
    try:
        ev.append(json.loads(line))
    except ValueError:
        pass
print("rows", len(ev), "from", min(e["ts"] for e in ev if e.get("ts")), "to", max(e["ts"] for e in ev if e.get("ts")))

# Sessions and agents (section 5's setting)
sessions = {e["session_id"] for e in ev if e.get("session_id")}
with_hooks = {e["session_id"] for e in ev if e.get("session_id") and e.get("source") == "hook"}
print("session ids", len(sessions), "; with hook rows", len(with_hooks))
print("agent field", dict(collections.Counter(e.get("agent") for e in ev)))

# Field notes (section 7.1)
ACT = ("command_run", "file_read", "file_write", "tool_call", "network_call")
hook = [e for e in ev if e.get("source") == "hook" and e.get("type") in ACT]
main = [e for e in hook if not e.get("sub_agent_id")]
sub = [e for e in hook if e.get("sub_agent_id")]
c = collections.Counter(e["type"] for e in main)
print("main-agent actions", len(main), "of which shell commands", c["command_run"], f"({100 * c['command_run'] / len(main):.1f}%)")
for ty in ("file_read", "file_write"):
    n = sum(1 for e in hook if e["type"] == ty)
    s = sum(1 for e in sub if e["type"] == ty)
    print(f"{ty}: by sub-agents {s} of {n} ({100 * s / max(1, n):.1f}%)")

cmds = [e for e in hook if e["type"] == "command_run"]
failed = {id(e) for e in cmds if e.get("failed") or (isinstance(e.get("exit_code"), int) and e["exit_code"] != 0)}
by_agent = collections.defaultdict(list)
for e in sorted(cmds, key=lambda e: e["ts"]):
    by_agent[(e.get("session_id"), e.get("sub_agent_id"))].append(e)
same = followed = 0
for seq in by_agent.values():
    for x, y in zip(seq, seq[1:]):
        if id(x) in failed:
            followed += 1
            same += x.get("command") == y.get("command")
print(f"failed commands followed by another: {followed}; next one identical: {same}")

acted = {(e.get("session_id"), e.get("turn_id")) for e in hook}
ends = [e for e in ev if e.get("type") == "turn_end"]
talk = sum(1 for e in ends if (e.get("session_id"), e.get("turn_id")) not in acted)
print(f"closed turns {len(ends)}; talk only {talk} ({100 * talk / max(1, len(ends)):.1f}%)")
per = collections.Counter((e.get("session_id"), e.get("turn_id")) for e in main)
vals = [per.get((e.get("session_id"), e.get("turn_id")), 0) for e in ends]
if len(vals) >= 20:
    print("main actions per turn (talk-only as 0): median", st.median(vals), "; 90th percentile", st.quantiles(vals, n=20)[17])

seen = collections.defaultdict(set)
prior = total = 0
for e in sorted((e for e in hook if e["type"] in ("file_read", "file_write")), key=lambda e: e["ts"]):
    k, p = e.get("session_id"), e.get("path")
    if e["type"] == "file_write":
        total += 1
        prior += p in seen[k]
    seen[k].add(p)
print(f"edits to a path already read or edited in the session: {prior} of {total} ({100 * prior / max(1, total):.1f}%)")
