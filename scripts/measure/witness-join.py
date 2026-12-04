"""witness-join: one session's events, each with BOTH witnesses (Glove and Sentinel) side by side.

Usage:
  python3 -I review/witness-join.py --session SID [--root DIR ...] [--trail TRAIL.json] [--log EVENTS.jsonl]

--root may be given more than once, one per watched folder (default: the current folder).

Orunmila is Glove AND Sentinel, always together. There is no Glove section and no Sentinel
section: every row is one event, and every row carries both witnesses' columns. After the totals,
the one-sided rows are gathered by why the other witness has nothing (LD183): each keeps both
columns, so a one-sided row is never read as one witness alone. A write outside every watched
folder (an agent's memory folder, for one) is listed one by one, since only the Glove can see it;
commands with no change in their window and events with no disk side are counted.

Reads the event log (default ~/.orunmila/events.jsonl) read-only. Prints timestamps, paths relative
to ROOT, counts and the first word of each command, never file or command content.

Exit codes: 0 = no discrepancy; 1 = at least one discrepancy (listed last); 2 = usage or read error.
A discrepancy is: a file change inside ROOT that one witness recorded and the other did not (and no
other session explains); a row whose witness is missing from the trail (with --trail).

A command record carries only its end time (NF77). A command's window is therefore its last 3 s
(to 1 s after its end, or to 3 s after it for a change no other session explains within 3 s: a
big checkout's last files reach the Sentinel after the command's recorded end, the lag grace of
the session header, 3,000 ms by default; WJ1), plus its span: back to the same agent's previous recorded event
(for an agent's first event, the session's previous event), never past the session's latest user
prompt. A sub-agent that has not handed back (a SubagentHandback row) runs on across prompts, so
its span is not cut at one. Its first command after a handback is treated as a first event. Every
span reaches back at most 600 s, the longest a foreground command runs (a paused sub-agent can
leave no handback; an agent can be silent for minutes before a command). Closer evidence wins:
a span takes only a change that no event within 3 s explains (a write on its path or a command,
this session's or another's); of other sessions' spans, the
command that ended first after the change is named. A command row holding any span-paired change
is verdict "both (command span)"; a change only another session's span covers is "both (other
session, span)". The span-paired changes alone are listed after the totals: check that the
command could have made each. Limits: parallel tool calls can credit a change to the wrong command
of the same session; a change someone else made during a span is credited to its command, which
is why those changes are listed; a sub-agent resumed after a handback the log did not record
(none were recorded before 2026-10-31) has a span that reaches back over up to 600 s of the time it
was idle; if the foreground limit is set above 600 s, a longer command's earliest changes show as
Sentinel only.

Two writes to one path close together can reach the Sentinel as one change, after both (WJ1). A
write with no row of its own, inside whose window a row on its path was paired to another of this
session's writes, is verdict "both (shared disk row)": the disk shows the later bytes only, so
those writes are listed after the totals to be checked.
"""
import argparse, bisect, collections, datetime, json, os, sys

W_BEFORE, W_AFTER = 1.0, 3.0   # seconds a Sentinel row may sit before / after its Glove event (lag grace)
DISK_TYPES = {"file_write", "command_run"}   # Glove events that can change files
MAX_RUN = 600.0   # seconds: Claude Code's longest foreground shell run (a background one is recorded at launch)
LAG_AFTER_END = 3.0   # seconds a change may reach the Sentinel after its command's recorded end (lag grace, WJ1)


def t(ts):
    return datetime.datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()


def span_starts(events):
    """{id(command): time its window starts} for every command_run in the log (NF77)."""
    by = collections.defaultdict(list)   # sorted times: (session, agent), (session,), (session, "prompt", 0)
    handback = collections.defaultdict(set)   # (session, sub-agent): times of its SubagentHandback rows
    for e in sorted((e for e in events if e.get("session_id")), key=lambda e: e["_t"]):
        sid = e["session_id"]
        by[(sid, e.get("sub_agent_id"))].append(e["_t"])
        by[(sid,)].append(e["_t"])
        if e.get("type") == "user_prompt":
            by[(sid, "prompt", 0)].append(e["_t"])
        if e.get("type") == "tool_call" and e.get("tool_name") == "SubagentHandback":
            handback[(sid, e.get("sub_agent_id"))].add(e["_t"])

    def prev(key, t):   # the latest time under key strictly before t
        seq = by.get(key, [])
        i = bisect.bisect_left(seq, t)
        return seq[i - 1] if i else None

    starts = {}
    for c in events:
        if c.get("type") == "command_run" and c.get("session_id"):
            sid, agent = c["session_id"], c.get("sub_agent_id")
            p = prev((sid, agent), c["_t"])
            if agent and p is not None and p not in handback[(sid, agent)]:
                start = p   # a sub-agent not handed back ran on across any prompt
            else:
                if p is None or agent:   # an agent's first event, or a sub-agent's first since its handback
                    p = prev((sid,), c["_t"])
                q = prev((sid, "prompt", 0), c["_t"])
                start = c["_t"] - W_AFTER if p is None else max(p, q if q is not None else p)
            starts[id(c)] = max(start, c["_t"] - MAX_RUN)   # no foreground command runs longer (NF81)
    return starts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--session", required=True)
    ap.add_argument("--root", action="append")
    ap.add_argument("--trail")
    ap.add_argument("--log", default=os.path.expanduser("~/.orunmila/events.jsonl"))
    a = ap.parse_args()
    roots = [os.path.abspath(r).rstrip("/") + "/" for r in (a.root or [os.getcwd()])]
    rootof = lambda p: next((r for r in roots if p and p.startswith(r)), None)
    def rel(p):
        r = rootof(p)
        if not r:
            return (p or "").split("/")[-1]
        return (os.path.basename(r.rstrip("/")) + ":" if len(roots) > 1 else "") + p[len(r):]

    try:
        events = []
        with open(a.log, encoding="utf-8") as f:
            for line in f:
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                if e.get("ts"):
                    e["_t"] = t(e["ts"])
                    events.append(e)
    except OSError as err:
        print(f"cannot read log: {err}", file=sys.stderr)
        return 2

    mine = sorted((e for e in events if e.get("session_id") == a.session), key=lambda e: e["_t"])
    if not mine:
        print(f"no events for session {a.session}", file=sys.stderr)
        return 2
    span = span_starts(events)
    t0 = min([mine[0]["_t"] - W_BEFORE] + [span[id(e)] for e in mine if e.get("type") == "command_run"])
    t1 = mine[-1]["_t"] + W_AFTER
    sentinel = [e for e in events if e.get("source") == "fs-sentinel"
                and rootof(e.get("path")) and t0 <= e["_t"] <= t1]
    others = [e for e in events if e.get("session_id") not in (a.session, None) and e.get("type") in DISK_TYPES]

    def other_tight(s):   # another session's event that explains s within the 3 s window
        return next((x for x in others if abs(x["_t"] - s["_t"]) <= W_AFTER
                     and (x.get("type") == "command_run" or x.get("path") == s["path"])), None)

    # Pair every Sentinel row with at most one Glove event of this session, closest evidence first:
    # a write on the same path, then a command within 3 s of its end; then, for rows no other
    # session explains within 3 s, a command's span (NF77). Every Glove event may own several rows.
    used = set()
    pairs = collections.defaultdict(list)
    cmds = [e for e in mine if e.get("type") == "command_run"]
    for w in (e for e in mine if e.get("type") == "file_write"):
        for s in sentinel:
            if id(s) not in used and s["path"] == w.get("path") and w["_t"] - W_BEFORE <= s["_t"] <= w["_t"] + W_AFTER:
                used.add(id(s)); pairs[id(w)].append(s); break
    for c in cmds:
        for s in sentinel:
            if id(s) not in used and c["_t"] - W_AFTER <= s["_t"] <= c["_t"] + W_BEFORE:
                used.add(id(s)); pairs[id(c)].append(s)
    for c in cmds:   # WJ1: a checkout's last files, recorded after the command's end
        for s in sentinel:
            if id(s) not in used and c["_t"] + W_BEFORE < s["_t"] <= c["_t"] + LAG_AFTER_END and not other_tight(s):
                used.add(id(s)); pairs[id(c)].append(s)
    for c in cmds:
        for s in sentinel:
            if id(s) not in used and span[id(c)] <= s["_t"] < c["_t"] - W_AFTER and not other_tight(s):
                used.add(id(s)); pairs[id(c)].append(s)

    rows, problems = [], []
    for e in mine:
        ty = e.get("type")
        who = f" [{e.get('sub_agent_type') or 'sub-agent'}]" if e.get("sub_agent_id") else ""
        if ty == "file_write":
            what, tgt = "write", rel(e.get("path"))
        elif ty == "command_run":
            what = "command"
            word = " ".join((e.get("command") or "").split()[:1])
            word = word if len(word) <= 20 else "…" + word[-19:]   # keep the exit mark inside the 46-wide column
            tgt = word + (f" exit={e['exit_code']}" if e.get("exit_code") not in (None, 0) else "") \
                + (" FAILED" if e.get("failed") else "")
        elif ty == "file_read":
            what, tgt = f"read:{e.get('read_kind') or '?'}", rel(e.get("path"))
        elif ty == "network_call":
            what, tgt = "network", e.get("host") or "(no host)"
        elif ty == "tool_call":
            what, tgt = "tool", e.get("tool_name") or "?"
        else:
            what, tgt = ty, ""
        glove = f"{what} {tgt}{who}".strip()
        sent = pairs.get(id(e), [])
        if sent:
            sen = "; ".join(f"{rel(s['path'])} @{s['ts'][11:23]}" for s in sent)
            verdict = "both"
            if ty == "command_run" and any(s["_t"] < e["_t"] - W_AFTER for s in sent):
                verdict = "both (command span)"
        elif ty == "file_write" and not rootof(e.get("path")):
            sen, verdict = "outside watched folder", "Glove (Sentinel not watching)"
        elif ty == "file_write" and (shared := next((s for s in sentinel if id(s) in used and s["path"] == e.get("path")
                                                     and e["_t"] - W_BEFORE <= s["_t"] <= e["_t"] + W_AFTER), None)):
            # writes pair first, so a used row on this path inside this window was taken by another write
            sent = [shared]
            sen, verdict = f"{rel(shared['path'])} @{shared['ts'][11:23]}", "both (shared disk row)"
        elif ty == "file_write":
            sen, verdict = "NOTHING", "Glove only"
            problems.append(f"{e['ts']} write {tgt}: Glove recorded it, Sentinel did not")
        elif ty == "command_run":
            sen, verdict = "no Sentinel row", "Glove; no Sentinel row"
        else:
            sen, verdict = "not a disk event", "Glove (no disk side)"
        rows.append((e["ts"], glove, sen, verdict, e, sent))
    for s in sentinel:
        if id(s) in used:
            continue
        o = other_tight(s)
        label = "both (other session)"
        if not o:
            o = min((x for x in others if x.get("type") == "command_run"
                     and span[id(x)] <= s["_t"] <= x["_t"] + W_BEFORE), key=lambda x: x["_t"], default=None)
            label = "both (other session, span)"
        if o:
            glove, verdict = f"none here; session {o['session_id'][:8]} {o['type']} @{o['ts'][11:23]}", label
        else:
            glove, verdict = "NOTHING", "Sentinel only"
            problems.append(f"{s['ts']} change {rel(s['path'])}: Sentinel recorded it, no Glove recorded a cause")
        rows.append((s["ts"], glove, f"{rel(s['path'])} @{s['ts'][11:23]}", verdict, None, [s]))
    rows.sort(key=lambda r: r[0])

    seen, last = set(), ""
    if a.trail:
        tr = json.load(open(a.trail, encoding="utf-8"))
        seen = {(r.get("ts"), r.get("channel")) for turn in tr.get("turns", []) for r in turn.get("trail", [])}
        last = max((x[0] for x in seen if x[0]), default="")
    chan = {"file_write": "write", "file_read": "read", "command_run": "command", "network_call": "network", "tool_call": "tool"}

    print(f"session {a.session} · roots {', '.join(roots)} · {mine[0]['ts']} .. {mine[-1]['ts']}")
    print(f"{'time':12} | {'Glove':46} | {'Sentinel':40} | {'both?':28}" + (" | trail" if a.trail else ""))
    for ts, glove, sen, verdict, e, sent in rows:
        tcol = ""
        if a.trail and ts <= last:
            g_ok = e is None or e.get("type") not in chan or (e["ts"], chan[e["type"]]) in seen
            s_ok = all((s["ts"], "disk") in seen for s in sent if e is not None or not verdict.startswith("both (other session"))
            if e is None and verdict.startswith("both (other session"):
                s_ok = True  # another session's change belongs in that session's trail
            tcol = " | " + ("ok" if g_ok and s_ok else ("Glove row missing " if not g_ok else "") + ("Sentinel row missing" if not s_ok else ""))
            if not (g_ok and s_ok):
                problems.append(f"{ts} trail shows {'' if g_ok else 'no Glove row '}{'' if s_ok else 'no Sentinel row '}for: {glove[:40]}")
        elif a.trail:
            tcol = " | after trail run"
        print(f"{ts[11:23]:12} | {glove[:46]:46} | {sen[:40]:40} | {verdict:28}{tcol}")

    tally = collections.Counter(r[3] for r in rows)
    print("totals: " + ", ".join(f"{k}: {v}" for k, v in sorted(tally.items())))
    spanned = [r for r in rows if r[3] in ("both (command span)", "both (other session, span)")]
    if spanned:
        print("== paired by a command's span (check that command could have made each change)")
        for ts, glove, sen, verdict, e, sent in spanned:
            only = [s for s in sent if e is None or s["_t"] < e["_t"] - W_AFTER]
            print(f"  {ts} {glove[:46]}: " + "; ".join(f"{rel(s['path'])} @{s['ts'][11:23]}" for s in only))
    shared_rows = [r for r in rows if r[3] == "both (shared disk row)"]
    if shared_rows:
        print("== writes sharing one disk row (the Sentinel saw the later bytes only: check the last write is on disk)")
        for ts, glove, sen, verdict, e, sent in shared_rows:
            print(f"  {ts} {glove[:46]}: {sen}")
    one_sided = [r for r in rows if not r[3].startswith("both")]
    print(f"== one-sided rows, each with why the other witness has nothing ({len(one_sided)} of {len(rows)})")
    for verdict in sorted({r[3] for r in one_sided}):
        group = [r for r in one_sided if r[3] == verdict]
        print(f"  {verdict}: {len(group)}")
        if verdict in ("Glove (Sentinel not watching)", "Glove only", "Sentinel only"):
            for ts, glove, sen, _, _, _ in group:
                print(f"    {ts[11:23]} Glove: {glove[:46]} | Sentinel: {sen[:40]}")
    print("== DISCREPANCIES" if problems else "== no discrepancy")
    for p in problems:
        print("  " + p)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
