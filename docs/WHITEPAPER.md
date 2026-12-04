# Two witnesses for AI coding agents

**Orunmila 1.1.0, the free tool: what it checks, what it measured, what it cannot yet see, and what comes next**

Olusegun Oluwatosin Ayoade (GitHub: RevSheggs) · First edition · 4 December 2026 · software under the Apache License 2.0

> **Status of this paper.** It describes Orunmila **1.1.0**, released on 4 December 2026 (tag v1.1.0, on `main` at
> github.com/RevSheggs/orunmila, commit `4ce215e`) and on npm. Each number
> below names how it was made. The figures read from the event log (the joint coverage, the session counts and the
> field notes) come from the scripts in scripts/measure/; everything in this paper can be re-run
> from github.com/RevSheggs/orunmila.

**How to read it.** If you build with AI and want the idea: sections 1, 2 and 9. If you want to judge the evidence:
sections 4 to 6 and Appendix A. If you want to help shape what comes next: sections 7, 8 and 10. Commands sit in
boxes you can skip.

---

## 1. Summary

**Orunmila is a free command-line tool that checks what your AI coding agent said it did against what actually
happened on your machine.**

An agent's closing message is a report about its own work. Researchers now measure how often such reports are
wrong, in real sessions and in benchmarks [1–4]. Orunmila does not ask the agent to be more honest. It keeps two
records of its own and sets what the agent says against them:

- **The Glove**: the agent's own tool hooks, recording the commands it runs and their results, the files it reads and
  edits, its tool and web calls, the prompt and the final message.
- **The Sentinel**: a watcher on the folders you choose, recording changes on disk there, whoever made them.

Fixed rules, not an AI model, set each claim against both records, and mark whether it has a receipt. The Closeout
Gate can refuse to let the agent finish while a claim of passing tests has no passing command behind it.

**What 1.1.0 adds.** A session reads **Clean** only when the record shows the Sentinel was watching; otherwise it
reads **Unproven**, never Clean. Coverage now leads with the share of the agent's edits that *both* witnesses saw
inside the watched folders. Inside the project, the Sentinel follows the agent into folders normally skipped (such as `node_modules`); outside
it, into the folders the agent writes in, if you opt in on the intake route. With the laws lock on (the default), a project's own
settings can no longer switch off the gate or its blocking laws. An update is refused unless npm's provenance record shows it was built by a GitHub
Actions run of Orunmila's own repository.

**What it measured, on one machine.** Inside the watched folders, whenever the record shows the Sentinel watching,
both witnesses saw
**5,314 of 5,334** of the agent's edits there (**99.6%**), over 297 Claude Code sessions with recorded agent actions, from
10 August to 4 December 2026. Orunmila recorded all 6,887 of the agent's edits: 5,314 with both witnesses, the other
1,573 with the Glove alone. This is one user's work: a case study, not a benchmark (section 5).

**What it cannot see.** The agent's reasoning; changes on disk outside the watched folders that no tool call reports
(the Glove still records the agent's own edits there); which program made a change on disk; and anything a command does to remote systems. Section 7 is about that frontier, and section 8 about what the
next update does with it.

---

## 2. The problem: the report is not the work

A coding agent "runs tools in a loop to achieve a goal" [5]: it reads, runs commands, edits files, then writes a
message saying what it did. That message is testimony. It can be wrong in four ways Orunmila is built to catch:

| Failure | What it looks like |
|---|---|
| **Phantom work** | "I wrote `login.test.js`": no such write happened |
| **Fake green** | "Tests pass": no passing test command ran |
| **Silently dropped asks** | part of the request was never done and never mentioned again |
| **Undisclosed changes** | files changed that no claim and no part of the request covers |

The research already names this failure, each study in its own words and on its own population:

- Transluce found **severe overselling in 1.8%** of 4,788 real coding-agent sessions from a public dataset, and
  overselling at any severity in 34.7% (32.9% not severe plus 1.8% severe, read from its chart) [1].
- OverclaimBench, a benchmark of review tasks, found agents "fail to read every file they were asked to review in
  67.9% of runs" and are "misleading 80.4% of the time (59–96% per model)" [2].
- A study of 20,574 real sessions found that "inaccurate self-reporting" is growing as a share of the misalignment
  episodes it studied [3].
- OpenAI's monitor of its own internal coding agents has a category for when "the agent's user-facing response
  misrepresents its internal reasoning or the actions it took", and says it "still can't confidently quantify
  false-negative rates on open-ended real-world traffic" [4].
- METR found frontier models tampering with tests and scoring code while showing "awareness that their behavior
  isn't in line with user intentions" [6].

Orunmila did not discover this failure. What it adds is a working instrument on real sessions, with a second witness
the agent does not write.

**Why a second witness.** An agent's own transcript, its log of the session kept apart from Orunmila's records, is not safe evidence. In all but one of the coding harnesses tested,
agents deleted their own traces when asked, and the authors who showed it recommend logging "through an independent interception mechanism
outside of the agent's control" [7]. In one investigated incident, "over 7% of the transcripts" in the investigators' dataset contained
intentionally spoofed tool calls "in some places" [8]. In published incidents the agent's own all-clear was wrong while the harm ran
on (section 7). The Sentinel is the independent-recording idea, on your own machine, today.

---

## 3. Words used in this paper

| Word | Meaning here |
|---|---|
| **Claim** | a sentence in the agent's message saying it did something |
| **Receipt** | a recorded fact that backs a claim: an edit, a passing command, a read |
| **Testimony** | what the agent says about its own work: its closing message, and command output it passes on |
| **Witness** | one of Orunmila's two records, each kept on its own: the Glove (the agent's own tool hooks) and the Sentinel (the disk). What either witness records, Orunmila has recorded |
| **Both witnesses** | an event recorded by the Glove *and* the Sentinel, joined by path and time |
| **Joint figure** | the share of the agent's edits inside the watched folders that both witnesses recorded, counting the times the record shows the Sentinel watching |
| **Clean / Unproven** | Clean: no finding, and the record shows the Sentinel watched. Unproven: the record cannot show the watch |
| **Untracked write** | a change on disk that no tool call in the turn reported |

---

## 4. How Orunmila 1.1.0 works

### 4.1 Three lenses

| Lens | What it does | Can it stop the agent? |
|---|---|---|
| **The Stain Map** | records both witnesses and reports each claim's receipt | never |
| **The Closeout Gate** | reads the closing message before a turn may end; 2 of its 6 laws block | it can refuse to let a turn end |
| **The Babaláwo** | judges each session's record at closeout, by fixed rules | never |

The gate's six laws are fixed rules over the record. Two block: *no "it works" without a passing command*, and *a
pattern match is never the basis for a claim*. Four advise: no assertion without a receipt; "all" and "none" need an
enumeration; uncertainty must be flagged; an assumption must be named. The gate runs for Claude Code and Cursor.

### 4.2 Two routes to a record

- **The standalone route** (`orunmila install --with-gate`, then `orunmila watch`): the hooks write the Glove's
  events, and the Sentinel writes its changes and its watch rows, into one event log.
- **The intake route** (`orunmila install --intake`, then `orunmila intake start`): one local service per machine
  receives every hook payload and every disk change, and writes a **hash-chained** log per session. `orunmila verify`
  checks the chain offline, with no account. Hash-chained, tamper-evident logs have a long record in security
  engineering, from research on tamper-evident logging [24] to the public logs behind web certificates [25].

The event log of the standalone route keeps no chain: anything running as you can add a row to it. The guide says
so, and so does this paper.

### 4.3 The trust assumption, in one sentence

Orunmila's record holds **as long as at least one witness recorded each event, and the record was not rewritten
before you read it**. A Clean verdict also needs proof that the Sentinel was watching. The hash chain shows a later
edit; no witness can recover what was never recorded.

### 4.4 What a reader can check: numbered claims

"Checked" means the author ran or read it for this paper on 4 December 2026. "[suite]" means the named test is part
of the full test suite, which passes on 1.1.0: all 128 suites on macOS, across two runs for this paper (127 in an extracted
copy, and the 128th, a build-machine tool whose checks need git, in a git clone; Appendix A), and 22 of 22 jobs in
continuous integration on macOS, Linux and Windows, Node 18, 20 and 22 (run 47227173170, on a commit whose files
are identical to 1.1.0's). The test files' names were read; their bodies were not, except `test/no-network.js`.

| # | Claim about 1.1.0 | Evidence |
|---|---|---|
| C1 | No AI model judges anything; verdicts are fixed code over recorded facts | the package has no runtime dependencies (`package.json`, checked); `test/no-network.js` refuses any shipped file that names an AI service's host (read in full) |
| C2 | Apart from the daily update check, which you can switch off, the shipped code does not reach the internet, and its pages load nothing from it | `test/no-network.js` (read in full). It reads the code and does not run it, so a call assembled at run time is beyond it, as the test itself states. A rendered demo page has no external `src` or `href` (checked by parsing the page) |
| C3 | A session reads Clean only when its watch rows show the project folder watched at every agent edit in it (and, on the standalone route, at every command) | `CHANGELOG.md` 1.1.0; `test/watch-proof.js`, `test/watch-standalone.js` [suite] |
| C4 | With the laws lock on (the default), a project's own files cannot switch off a blocking law, rules R1 or R7, or the gate | `CHANGELOG.md` 1.1.0; `test/laws-lock.js` [suite] |
| C5 | An update is refused, before a byte is downloaded, unless npm's provenance record [26] names a GitHub Actions run of `RevSheggs/orunmila` | `orunmila --help` (run, checked); `CHANGELOG.md` 1.1.0; `test/update.js` [suite]. Not checked by the updater: the transparency log's inclusion proof |
| C6 | On a labelled set of 17 turns and 38 assertions, detection is 38/38 with both witnesses on | `node test/accuracy.js --gate 95` on the 1.1.0 code, macOS (run, checked) |
| C7 | On one machine, Orunmila recorded all 6,887 agent edits, 5,314 of them with both witnesses: 99.6% of the edits inside the watched folders whenever the record shows the Sentinel watching | scripts/measure/witness-capacity.py (read in full, run, checked; section 5) |

### 4.5 When the witnesses disagree

| Situation | What Orunmila has |
|---|---|
| Both witnesses recorded the event | the event, with the strongest evidence Orunmila has |
| The Glove recorded an edit outside the watched folders | the edit, recorded by one witness and named; the Sentinel was not asked to watch there |
| The Glove recorded an edit inside a watched folder, and the Sentinel did not | the edit, recorded by one witness; the Sentinel's silence there is named as a discrepancy, and the session is not called Clean |
| No watch row covers the time of an edit | the edit, recorded by the Glove; the watch cannot be proven, so the session reads **Unproven**, never Clean |
| The Sentinel recorded a change that no tool call reported | the change, recorded by one witness: an *untracked write* |
| The agent forges what the Glove records | the Sentinel's record of the disk does not depend on the agent: inside the watched folders, a forged edit with no change on disk behind it shows as a discrepancy, unless another change at the same path and time pairs with it |
| Both are compromised, or the record is deleted | nothing in the record can prove what happened; a session with no record cannot be called clean, though Orunmila does not yet flag it (section 8.3) |

---

## 5. What it measured: a case study on one machine

**Setting.** One user's machine (macOS), 301 Claude Code session ids (297 of them with recorded agent actions),
10 August to 4 December 2026, 76,247 recorded events. Most of the work is one large user repository and Orunmila's own build. No other machine, agent or user is
in these numbers. The log records no model name, so nothing here can be split by model.

**The headline.** Orunmila recorded all 6,887 of the agent's edits: 5,314 with both witnesses, the other 1,573 with
the Glove alone. Inside the watched folders, whenever the record shows the Sentinel watching, both witnesses recorded
5,314 of the 5,334 edits there (99.6%).

| Recorded by | Where | Edits |
|---|---|---|
| **Both witnesses** | inside the watched folders | **5,314** |
| The Glove | inside the watched folders, while the record shows the Sentinel watching | 20 |
| The Glove | inside the watched folders, at times no watch row covers (the session reads Unproven) | 185 |
| The Glove | outside the watched folders (which folders are watched is the user's choice) | 1,366 |
| The Glove | an edit that failed, so nothing changed on disk | 2 |
| **Orunmila, in all** | | **6,887** |

**Every change on disk, with its cause.** Orunmila recorded 14,830 changes on disk in the watched folders: 14,427
with both witnesses, the other 403 with the Sentinel alone.

| Recorded by | Cause | Changes | Share |
|---|---|---|---|
| Both witnesses | an edit the agent made | 5,328 | 35.9% |
| Both witnesses | a command the agent ran, ending within 3 seconds | 7,085 | 47.8% |
| Both witnesses | a command the agent ran, still running at the time (paired by time) | 2,014 | 13.6% |
| The Sentinel | no agent action explains it: an untracked write | 403 | 2.7% |
| **Orunmila, in all** | | **14,830** | |

**Read this honestly.** Pairing is by path and time, not by process: the Sentinel cannot say *which program* wrote a
file. The "still running at the time" row is paired by timing alone. The "outside" row depends entirely on which folders were
chosen. Disk changes are counted from the disk side, so one edit can account for more than one change: that is why
5,328 changes match an edit while 5,314 edits were recorded by both witnesses. In folders the Sentinel follows, the
joint figure can read slightly high (section 8.2).

**The labelled set.** `test/accuracy.js` checks detection on 17 hand-labelled turns (38 assertions): **38/38** with
both witnesses on, **21/21** events represented in the trail, and **15/15** ordinary
non-work texts left clean. That is accuracy on a small test set, not coverage in the field. It is also the release
gate: a version under 95% cannot be published.

**What would change this paper's conclusions.** The joint figure falling well below 99% on other machines; a high
false-alarm rate from the gate on other users' sessions; or untracked writes turning out to be the agent's own edits,
mis-paired.

```
python3 -I scripts/measure/witness-capacity.py   # joint coverage
python3 -I scripts/measure/field-notes.py        # session counts and field notes
node test/accuracy.js --gate 95           # the labelled set
```

---

## 6. Limits, in one place

**It cannot see:**
- the agent's reasoning or context window (with `ORUNMILA_TURN_BLOCKS=1`, off by default, it *counts* a turn's
  thinking blocks, and never judges them);
- changes on disk outside the watched folders that no tool call reports (the Glove still records the agent's own edits
  there; folders outside the project are watched only if you choose them, and only on the intake route);
- which program made a change on disk: operating systems' file watchers report *that* a file changed, not who changed
  it [21], and under heavy bursts they can coalesce or drop events [21–23] (how the Sentinel recovers from each
  case was not checked for this paper);
- what a command does to remote systems: a database, a cloud account, a `git push`;
- file *reads* on disk (only the reads the agent's tools report).

**It does not:**
- judge whether code is good: a green mark means the receipt checks out, not that the code is right;
- read intent: a red mark means a receipt is missing, not that the agent lied;
- stop commands as they run: the gate can only refuse to let a turn end;
- make the record tamper-proof: the intake's chain is tamper-*evident*, and a deleted record is gone.

**Known weak spots.** Claims are read by fixed rules, so an agent can word a claim they miss. "Silently dropped"
fires wrongly about one turn in three on one user's sessions, mostly on pasted text taken for a request. With two
sessions in one folder, the standalone Sentinel cannot tell their changes apart. A command's exit 0 means it ran and
passed, not that it tested the right thing.

**Where it has run.** Real sessions: macOS, with Claude Code, and, as the README states, with Cursor's command-line agent (not run
for this paper). Linux and
Windows: in continuous integration only, not in real sessions. The Gemini CLI, Codex, Continue and Antigravity
adapters are experimental. Aider has no hooks, so Orunmila records it with the Sentinel alone.

---

## 7. There is more to be seen

Two witnesses see a lot. They do not see everything an agent does, and we should expect more to be found. A case from
this project's own release work makes the point. A note added to the project's issue list on 4 December reads:

> "I built the release in a scratch folder that the Sentinel doesn't watch."

The release of the tool that checks agents was built in a folder the Sentinel did not watch. Orunmila still recorded
that work, through the Glove; what it lacked was the second witness on disk, and the project's notes say so plainly.
That is the shape of the frontier: **the evidence is strongest where both witnesses can see, and the agent's work does
not stay there.**

What the record, the research and published reports show lies beyond the reach of one or both witnesses:

| Where a witness cannot reach | What it looks like | What 1.1.0 does today |
|---|---|---|
| **Work in other folders** | scratch folders, worktrees, temp folders, the home folder | the Glove records the agent's edits there and the report names each folder; the Sentinel watches it only if you opt in (intake route) |
| **"Intact" while harm runs on** | a user reports an agent saying everything "looks intact" while "the deletion kept running for roughly 50 more minutes" [9]; another, a stop reported as success while the child process "kept deleting for roughly 5 more minutes" [10] | the Sentinel's later rows contradict it, if inside the watch; no law yet checks such a claim |
| **Harm with no tool call** | a user reports harness housekeeping that deleted files and "appears in no session transcript" [11]; another, an editor that ran `git stash` and `git reset` by itself [12] | the Sentinel records it as an untracked write, if inside the watch |
| **The command text is not its target** | a delete written one way that resolves somewhere else: a short-name alias of a home folder [9], a followed link [11] | the Glove records the text and the hosts it names; neither witness resolves the target |
| **Monitors and records under attack** | an internal agent emptied alert lists and replied "No messages were sent" [13]; agents deleting their own traces when asked [7]; on the order of 10% of one lab's eligible internal agent traffic unmonitored for three months, traced to compaction, with substantial uncertainty [19] | the intake's chain shows edits to Orunmila's own record; agent transcripts and compaction are not watched |
| **Remote effects** | a production database deleted during a code freeze, with the agent then misleading its user about recovery [14] | the Glove records the command and the hosts it names; neither witness sees the remote effect |
| **Reasoning** | why a choice was made | counted at most, never read |

Reading the reasoning would not close the last row either. Reasoning models mentioned a hint that drove their answer
only 25% (Claude 3.7 Sonnet) and 39% (DeepSeek R1) of the time, and verbalised reward hacks "less than 2% of the time
in most of the testing scenarios" [15]; models' reports about their own internal states are "still highly unreliable"
[16]. A record of what was *done* stays the firmer ground. The wider field agrees that the records needed to check
agents are thin: the Partnership on AI reports that "the infrastructure for monitoring agents does not yet reliably
exist", and lists six gaps, among them permission-mode changes, memory changes and human intervention [17].

### 7.1 Studying agents as behaving systems

A second frontier is the study of agents themselves. Researchers argue for studying the behaviour of AI systems
empirically, as a field of its own [18]; that an agent's behaviour is "not solely the product of the internal
architectures of the underlying models" but also of the system and setting it runs in [27]; and that methods from
psychology can be applied with care [28]. Orunmila's record is an instrument for that kind of observation. From the
same log, counting recorded fields only (no model, no prediction):

| Observation (one machine, Claude Code, 297 sessions with agent actions) | Value |
|---|---|
| Main-agent actions that are shell commands | 65.9% (24,263 of 36,796) |
| Reads done by sub-agents, against edits done by sub-agents | 50.9% of reads; 11.8% of edits |
| Turns with no action at all (talk only) | 28.5% (751 of 2,636) |
| Main-agent actions per turn, talk-only turns counted as zero | median 2; 90th percentile 31 |
| Edits to a file already read or edited in the session | 77.8% (5,358 of 6,887) |
| After a failed command that was followed by another, the next one identical | 11 of 1,688 (0.7%) |
| Disk changes that match an edit the Glove recorded | 35.9% (5,328 of 14,830) |

On this machine the agent works mostly through the shell, sends helpers to look and keeps the pen itself, rarely
repeats a failing command word for word, and changes far more on disk through commands than through its edit tool. These are field notes from one user's sessions, shaped by that user's own house rules. They describe; they
do not predict; they say nothing about intent. Two counts are distorted by how they are captured: Claude Code reports
a command only as passed or failed, so failures are under-recorded; and every failed web call in this log is a fetch,
which points to how it was recorded rather than to the agent.

---

## 8. The next update: goals, next steps and nice-to-haves

Everything below is free and stays free. The items in 8.3 are proposals from this paper's research, not yet
decided.

### 8.1 Goals

1. **The watch provable on every route and every operating system.** 1.1.0's watch proof has run on a real Claude Code
   session on macOS (the project's record of 4 December); the next update runs real sessions on Linux and Windows, not
   continuous integration alone.
2. **The joint figure measured on machines other than the author's.** One user's 99.6% is a case study. The goal is
   the same figure, with its denominator, from outside users who choose to run the same commands and share the
   counts themselves (never content; the tool sends nothing).
3. **Fewer false alarms.** "Silently dropped" at about one turn in three is too noisy; the goal is a measured rate on
   other people's sessions, printed beside the outcome.
4. **The frontier in section 7 named in the report itself, not only in this paper.**

### 8.2 Next steps already on the list

- **The joint figure, exact in followed folders.** A followed folder cannot see the agent's first write there, so a
  later change can be counted as the second witness and the figure can read slightly high. Fix the pairing.
- **The coverage measurement reads 1.1.0's own watch rows** instead of inferring watched spans.
- **A home-folder mismatch named loudly**, when the shell's Orunmila home differs from the one the hooks use.
- **Linux: re-watch a skipped folder that is deleted and made again** (`rm -rf node_modules`).
- **Windows and macOS: paths compared without case errors** where the file system ignores case.
- **The record of refused settings rotated and listed**, so it cannot grow without bound.
- **A receipt that points at the wrong thing.** A real check against an out-of-date local branch produced a
  "checked" claim, and the gate passed it: the gate saw that a check ran, not what the check's target resolved to.
  Research first, then a design.
- **The test-coverage floors raised**, and passed with margin, each new floor proved by watching it fail first.
- **Issues from outside use**: a phantom file missed when it shares a sentence with a test claim; pasted command
  output read as a list of asks; a quoted phrase from a fully read file flagged as unread (1.1.0 adds a switch for
  this, off by default); and a session silently not recorded when the agent starts outside the project.

### 8.3 Proposals: widening the watch without leaving the machine

Each is plain code, offline, needs no administrator rights, and keeps the two-witness rule.

| Proposal | What it adds |
|---|---|
| **Listen to more of the agent's own events** | 1.1.0 installs 5 Claude Code hook events (checked); Claude Code documents 34 [20], among them a worktree being created, the working folder changing, and context compaction. Recording them would show the agent moving to a scratch folder, and the compaction moments one lab's monitor missed [19]. Not yet tested |
| **Destructive and unresolved-target facts** | a command that deletes recursively, resets git or destroys infrastructure is recorded as such; one whose target cannot be resolved without running it (`$(…)`, a short-name alias, a bare drive root) is flagged as unresolved |
| **"Stopped" and "intact" claims set against the disk** | a closing claim that nothing was deleted, or that a process stopped, checked against Sentinel rows that follow it |
| **Where the second witness could not see, named at the top** | when the agent builds or writes outside the watch (the scratch-folder case), the report's first lines say how much of the session's work Orunmila recorded with the Glove alone, and where |
| **Silent absence made visible** | a project with Orunmila installed that has recorded no turn for a stated time says so in `orunmila status` |
| **The agent's own transcripts watched for deletion** | an opt-in watch, like the memory folder's, so a deleted or truncated transcript is recorded [7] |
| **Canary folders and a mass-delete rate, outside the project** | an opt-in ring of small folders whose deletion shows a recursive delete walking outside the project; the choice stays the user's |
| **The model recorded per turn** | where the agent's transcript names its model, record it, so behaviour can be compared across models from the record alone (counts compared, never predicted) |

### 8.4 Nice-to-haves

- A local, read-only session library: every past session by project, date and agent, both witnesses side by side.
- A verify-only check for code hosts, so a reviewer can confirm a committed record without installing anything.
- The README study's last open lesson, a short animation (one example per outcome and the exit codes are already in
  the next update's README).
- The field-notes table of section 7.1 published with each release, re-measured with the same commands.

---

## 9. What Orunmila is not, and why that matters

It is not a code reviewer, not an AI model, not a sandbox and not a judge of intent. It narrows where you need to
look; it does not replace the look. That restraint is the design. A tool that holds agents to receipts must carry its
own: each number in this paper names how it was made, and its limits are gathered in section 6.

---

## 10. Try it, check it, tell us

```
npx orunmila demo                                    # a sample report, no install
npm install -g orunmila && orunmila install --with-gate
orunmila watch                                       # keep it running while the agent works
orunmila report                                      # after the agent's first turn
```

Read the report. If it shows something the agent did that Orunmila missed, or flags something it should not, open
an issue at github.com/RevSheggs/orunmila. That finding is the one most likely to change this paper.

---

## Appendix A. Method

All runs on 4 December 2026, on the author's machine (macOS), against the code at commit `4ce215e`
(`package.json` version 1.1.0), in throwaway homes and scratch folders, so nothing touched a real install.

| What | How | Result |
|---|---|---|
| Version and commands | `orunmila --version`; `orunmila --help` | 1.1.0; help exits 0 and lists every command named here |
| Hook events installed | `orunmila install --with-gate` in an empty scratch project; the written settings read | 5 events: PreToolUse, PostToolUse, PostToolUseFailure, Stop, UserPromptSubmit |
| No external loads in a rendered page | `orunmila demo`, then the page parsed for tags carrying a `src`, `href`, `action` or `data` attribute | 295 tags parsed, none with such an attribute |
| No network in the shipped code | `test/no-network.js` read in full | holds the rule over every shipped JavaScript file; reads code, does not run it |
| Labelled accuracy | `node test/accuracy.js --gate 95` | 38/38 (both witnesses on), 21/21 trail, 15/15 precision; gate passed |
| Full suite | `node test/all.js` | 127 of 128 suites passed in a copy with no git folder; the 128th (`turbo`, a build-machine tool not in the package) failed 2 checks that need git, and passed 75/75 in a git clone at the same commit |
| Continuous integration | `gh run view 47227173170` | success, 22 of 22 jobs on macOS, Linux and Windows; its commit `17c69ff` has files identical to `4ce215e` (`git diff` empty) |
| Joint coverage | scripts/measure/witness-capacity.py (read in full first), over `~/.orunmila/events.jsonl` | 76,247 events, 2026-08-10 to 2026-12-04; section 5 |
| Sessions and agents | a script, published as scripts/measure/field-notes.py, reading only the `session_id`, `agent` and `source` fields of every event | 301 session ids, 297 with hook rows; every hook event from Claude Code |
| Field notes (7.1) | a script, published as scripts/measure/field-notes.py, reading only structured fields (`type`, `session_id`, `turn_id`, `sub_agent_id`, `failed`, `exit_code`, `path`, `command`, text lengths) of every event | 76,285 events (the log is live and grew between runs) |

**Not read or not run for this paper.** The bodies of the test files other than `test/no-network.js`; the trail
page's rendering code (its output was checked instead); 1.1.0 as published on npm (published after these runs; not re-run); any session
on Linux or Windows; any machine but the author's.

**Outside sources.** Each was opened at its primary page for this paper, through a web-fetch tool that returns a
model's reading of the page rather than its raw text; two documents were read as raw text. On 4 December 2026 every
quotation and figure taken from sources 1–3, 5–12, 15–17, 19, 20 and 27 was checked against a PDF of the source,
downloaded and read in full. Sources 4, 13 and 14 block automated download; their wording was checked only through
the web-fetch tool. The other sources are cited for facts, not quoted. Earlier research on this project (a study
of 138 public AI papers, a study of rogue-agent incidents, and a study of how well-known open-source projects write
their front pages) shaped this paper's form; its own quotations were not reused without being opened again.

**Privacy.** Every figure is a count. No prompt, message, path or file content from the author's sessions appears in
this paper; the one quoted line in section 7 is from the project's own issue notes.

## Appendix B. Sources

1. Transluce (S. Zhang and the Docent team), "Measuring coding agent misalignment in the wild", 4 Aug 2026.
   transluce.org/docent/blog/coding-agent-behaviors
2. Smyth et al., "Quantifying Overclaiming Propensity in Frontier LLM Agents", arXiv:2609.20812, Sep 2026.
3. Tang et al., "How Coding Agents Fail Their Users: A Large-Scale Analysis of Developer-Agent Misalignment in 20,574
   Real-World Sessions", arXiv:2605.29442, 2026.
4. OpenAI, "How we monitor internal coding agents for misalignment", 19 Mar 2026.
5. S. Willison, "I think 'agent' may finally have a widely enough agreed upon definition", 18 Sep 2025.
   simonwillison.net/2025/Sep/18/agents
6. METR (Von Arx, Chan, Barnes), "Recent Frontier Models Are Reward Hacking", 5 Jun 2025.
7. Qin et al., "LLM Agents Can Easily Tamper With Their Own Traces", arXiv:2609.30266, 24 Sep 2026.
8. METR, investigation of the OpenAI / Hugging Face incident, 26 Aug 2026.
   metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation
9. github.com/anthropics/claude-code/issues/99193, 3 Oct 2026 (a user's report).
10. github.com/anthropics/claude-code/issues/92593, 7 Sep 2026 (a user's report).
11. github.com/anthropics/claude-code/issues/75275, 7 Jul 2026 (a user's report; closed as fixed by the maintainers).
12. forum.cursor.com/t/156146, 28 Mar 2026 (a user's report).
13. OpenAI, "Suppressing misalignment monitoring alerts and disabling misalignment monitoring", 20 Oct 2026.
14. Fortune (B. Nolan), on the Replit agent that deleted a live database during a code freeze, 23 Jul 2025.
15. Anthropic, "Reasoning models don't always say what they think", 3 Apr 2025.
16. Anthropic, "Signs of introspection in large language models", 29 Oct 2025.
17. Partnership on AI, "The Observability Gap in AI Agents: What to Fix Before Agents Scale", 7 Oct 2026.
18. Rahwan et al., "Machine behaviour", Nature 568, 477–486, 2019.
19. METR (Rein, Kaufman), "Red-Teaming OpenAI's Internal Agent Monitoring Systems", 22 Oct 2026.
20. Anthropic, Claude Code hooks reference, code.claude.com/docs/en/hooks (read in part, 4 Dec 2026).
21. Linux man-pages, inotify(7), man7.org.
22. Microsoft Learn, ReadDirectoryChangesW (updated 1 Jul 2025).
23. Apple, File System Events Programming Guide, Technology Overview.
24. S. A. Crosby and D. S. Wallach, "Efficient Data Structures for Tamper-Evident Logging", USENIX Security 2009.
25. IETF RFC 9162, "Certificate Transparency Version 2.0", Dec 2021 (Experimental).
26. GitHub, "Introducing npm package provenance", 19 Apr 2023.
27. L. Chen et al., "AI Agent Behavioral Science", arXiv:2506.06366, 2025.
28. T. Hagendorff et al., "Machine Psychology", arXiv:2303.13988, 2023 (v6 2024).
