# Changelog

All notable changes to orunmila are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
From 1.0.0, a command, flag or output field is removed only in a new major version. A
change in what one means is named in this file first, in its release's upgrading notes.

## [Unreleased]

### Fixed

- A compound file-change and PR-delivery claim requires evidence for both
  parts. An OPEN or CLOSED PR contradicts delivery even after a local edit.
- Match qualified pull-request claims to the captured host and repository, while retaining number-only legacy receipts for bare claims.

## [1.1.1] — 2026-12-04

A patch of 1.1.0: no command, flag or output field changes meaning, so 1.1.0's upgrading notes stand.

### Added

- **The free white paper, `docs/WHITEPAPER.md`, and the scripts behind its measurements, `scripts/measure/`** (in the
  repository, not in the npm package).
- **`scripts/release-surface-check.js`** (not in the package) checks after each release that npm's latest, the
  package's files, its provenance, GitHub's Latest release, the repository description and the live demo page are
  the release. `npm test` now also holds five of the documents' fixes below (`test/docs-surfaces.js` RS1-RS5), so a
  release cannot ship with them lagging.

### Changed

- **The README and the guide carry six more of the README study's lessons.** Each "What it catches" row gives the
  demo's instance and what each witness recorded; a line for scripts names the JSON outputs and the exit codes (the
  guide's new "Exit codes" paragraph has each); the screenshot is today's demo page, with a caption naming its counts;
  the Security section says how to check the package's npm provenance (`npm audit signatures`); the Start-here table
  no longer repeats the demo; the accuracy headline cell names its 17 turns; "What's new" is one bullet per release.
- **`docs/SCHEMA.md` no longer calls the event log's newer fields unreleased.** They shipped (the `cwd` field and the
  `sentinel_watch` events in 1.1.0).
- **The measurement write-up (`docs/MEASURING_AGENT_CLAIMS.md`) gives the suite count (128, on 1.1.1) and says the update
  checks a newer version's provenance before downloading it.**
- **The guide's demo list names all eight outcomes the demo shows,** partial and unverifiable included.
- **`docs/START.md` and the `orunmila` skill say how to turn it off:** `orunmila uninstall` for the hooks, `orunmila
  log delete` for the data.
- **`SKILL.md` says the laws lock is on:** `ORUNMILA_LAWS=off` works from the user's own shell, not a project's
  `.claude` settings, and a project's laws file cannot switch off or downgrade the two laws that block.
- **The guide's Closeout Gate section says the same,** and its lens table's "turn off" row says "in your own shell".
- **`orunmila --help`, `orunmila lenses` and install's law review say `ORUNMILA_LAWS=off` works from your own
  shell;** `lenses` adds that a project's `.claude` settings cannot set it while the laws lock is on.
- **The guide's two screenshots are today's demo page:** the Report tab with its prompt, and the Findings list
  (partial included).
- **The package's one-line description (npm's search listing) says what the README's first sentence says:** it
  checks what the agent said it did against what happened on your machine, by its hooks and a disk watcher.
- **The guide's "Why this exists" no longer gives a share of disk changes with no count, not led by the joint
  figure** (LD423). The joint figure, with its counts, is what each report and page leads with.
- **`SECURITY.md` and `CODE_OF_CONDUCT.md` name the maintainer as Olusegun Ayoade.**

## [1.1.0] — 2026-12-04

### Upgrading from 1.0.x

**What changes**

- **A session reads Clean only when the record proves the Sentinel was watching.**
  `report --verdicts`, the trail page, the dashboard, `orunmila html` and
  `orunmila trailer` now say **Unproven** for a session whose watch rows do not
  show the project folder watched at every agent edit inside it (and, on the
  `orunmila watch` route, at every command). JSON readers see the new value
  `"unproven"` where 1.0.x said `"clean"`. Sessions recorded before 1.1.0 have no
  watch rows, so they read Unproven, which is true of them.
- **Three protections are on by default:** the laws lock, Orunmila's own runtime
  copy on the outside tripwire, and the mark for a guarded log whose own copy was
  changed too. With the lock on, a project's own files cannot switch off a law
  that blocks, rule R1 or R7, or the Closeout Gate, and a value the hooks' starter
  refuses is named in `orunmila status`.
- **Coverage leads with the joint figure** ("Seen by both witnesses"), so the
  report's second line reads differently, and `report --verdicts --json` gains
  `witnesses.joint`.
- **The event log gains `cwd`** on a Claude Code prompt and file write, and
  `sentinel_watch` events from `orunmila watch`. A reader that takes every
  `fs-sentinel` event as a file write should select `type: "file_write"`.

**What to do**

1. Upgrade the package the way you installed it (`npm install -g orunmila`, or
   as a dev dependency).
2. Run `orunmila install` again in each project whose sessions you record. It
   offers the runtime check until you answer the offer.
3. For sessions that can read Clean: keep `orunmila watch` running in the project
   folder while the agent works, or record through the intake (`orunmila install
   --intake`, then `orunmila intake start`).
4. To turn a protection off, set its variable to `0` in your own shell
   (`ORUNMILA_LAWS_LOCK`, `ORUNMILA_TRIPWIRE_RUNTIME`, `ORUNMILA_GUARD_UNRESTORED`);
   a project's settings cannot.

**What still works**

Every command of 1.0.x keeps its name: `install`, `agents`, `lenses`, `status`,
`trail` (and its alias `glove`), `report`, `html`, `json`, `feedback`,
`feedback-import`, `laws`, `stats`, `prune`, `rescore`, `archives`, `demo`,
`watch`, `watch-fs`, `debug-transcript`, `verify`, `update`, `intake`,
`retention`, `replay`, `judge`, `trailer`, `leak-check` and `log`. New:
`orunmila uninstall`. The full list of this release's changes follows.

### Security

- **The daily update check no longer takes its registry from the environment
  (SEC7).** `orunmila update --auto`, which a hook starts once a day, runs under
  the agent's environment, and a project's `.claude/settings.json` can set
  `ORUNMILA_REGISTRY` or `npm_config_registry` for every hook, pointing the check
  at a registry of the project's choosing. The check now asks npm's public
  registry, or the one you name with `orunmila install --registry URL` (kept in
  Orunmila's own home; `--registry default` removes it), and its answer in
  `~/.orunmila/runtime/last-update` names the registry asked. `orunmila update`
  by hand, in your own shell, reads `ORUNMILA_REGISTRY` first, as before, then
  the named registry, then npm's own setting.
- **`orunmila update` checks who published a version before downloading a byte of
  it (SEC8).** npm serves a provenance attestation for each version published
  with provenance; the updater now fetches it and checks, with Node's own crypto
  and Sigstore's public root certificates shipped in the package, that its
  certificate chains to those roots, names a GitHub Actions run of
  `https://github.com/RevSheggs/orunmila` under GitHub's identity provider, signs
  the statement, and that the statement attests the exact package the registry
  offers. A version with no attestation, or one another publisher signed, is
  refused and never downloaded; the words name the way round (`npm install -g
  orunmila@<version>`, then `orunmila install`). Each switch's record in
  `~/.orunmila/updates.jsonl` now names the publisher (its repository, workflow
  and run). Not checked: Rekor's inclusion proof (its key is not shipped); the
  check rests on the certificate chain and the identity in the certificate.
  Verified offline on the public attestation of 1.0.1, kept as a test fixture.
- **A project's rules file can no longer switch off the two rules that catch a
  lie and a protected path touched, while the laws lock is on (SEC5c).** A
  repository's `.orunmila/rules` can be written by anyone who controls the
  repository, the agent included. With the laws lock on at session start (the
  session header now says so, `config.laws_lock`), a line `R1 off` (phantom
  claim) or `R7 off` (protected path touched) is refused by name, the rule keeps
  its verdict, every other line still applies, and the session is still judged;
  the refused lines are listed in the session verdict (`rules_refused`). A lower
  verdict than the default stays the file's to choose.
- **A project's own Claude Code settings can no longer switch the Closeout Gate
  off while the laws lock is on (Q15).** Claude Code gives every hook the `env`
  block of the project's `.claude/settings.json` and `.claude/settings.local.json`
  (checked on a real run), so a repository could set `ORUNMILA_LAWS=off` there for
  every session in it. With the laws lock on, the gate reads `ORUNMILA_LAWS`,
  `ORUNMILA_LAWS_LOCK` and `ORUNMILA_LAW_BLOCK_BUDGET` as unset when one of those
  files sets them, still judges the turn, and names each one in its check (and so
  in the session's law-gate record). `ORUNMILA_LAWS=off` in your own shell still
  turns the gate off for that session. The gate reads those files in every folder
  from its project folder, its working folder and `CLAUDE_PROJECT_DIR` up to the
  file system's root, as the starter does (below), so a hook started in a
  subfolder is covered too; a settings file there that is not readable as JSON
  counts as setting all three, and an empty one sets nothing (R3e-3). For a
  repository under your home folder that includes your own
  `~/.claude/settings.json`: a value there (`ORUNMILA_LAWS=off`, say) is now read
  too, and refused under the lock, since Claude Code hands it to every hook as it
  does the project's and the hook cannot tell whose it is. The way off is your
  own shell: `ORUNMILA_LAWS=off`, or `ORUNMILA_LAWS_LOCK=0`. The gate's note now
  names the file each refused value came from, says so when it is your own
  settings, and says when the file could not be read as JSON (R3e-3).
- **A project's own Claude Code settings can no longer move Orunmila's home, or
  switch off the runtime check, for the hooks, while the laws lock is on (R3-9).**
  Claude Code hands every hook the `env` block of the project's
  `.claude/settings.json` and `.claude/settings.local.json`, and the agent can
  write those files. Checked on a throwaway install before the fix: with the
  runtime check switched on and a byte changed in Orunmila's runtime copy, a
  project file setting `ORUNMILA_VERIFY_RUNTIME=0` let the changed copy run, and
  one setting `ORUNMILA_HOME` reached the hook script, which writes its records
  under that home. Now the starter
  every hook runs hands each script its own home (the folder it was installed
  in), and does not use `ORUNMILA_VERIFY_RUNTIME` or `ORUNMILA_TRIPWIRE_RUNTIME`
  when a project file sets them. It cannot tell whose value a variable is (the
  project's file overrides your own shell), so each value it does not use is
  named: a line in `~/.orunmila/runtime/env-refused.jsonl`, a line on the hook's
  error output, and a line in `orunmila status`. `ORUNMILA_LAWS_LOCK=0` in your own
  shell turns this off; the project's own `ORUNMILA_LAWS_LOCK` is not read.
  (R3c-2) The starter now reads those files in every folder from the hook's
  working folder and `CLAUDE_PROJECT_DIR` up to the file system's root, so a hook
  started in a subfolder, or pointed at one, is covered; a settings file that
  exists but is not readable as JSON is treated as if it set them, and each
  refusal names the file. Your own `~/.claude/settings.json` is among those
  files when the project lies under your home folder, so a value set there is
  named and not used. (R3c-3) The same holds for `ORUNMILA_UPDATES`: a settings
  file's `ORUNMILA_UPDATES=0` no longer stops the daily update check you switched
  on (checked on a throwaway install before the fix: it did); it is named, and
  `orunmila install --without-updates` stays the way to turn the check off.
  (R3e-3) A settings file that sets `ORUNMILA_HOME` to the starter's own home
  changes nothing, so it is no longer named on every hook (before: one line on
  the hook's error output and one in `env-refused.jsonl` each time); one naming
  another folder still is. An empty settings file (no bytes, or only spaces)
  sets nothing; one that is not empty and not JSON is still treated as if it set
  them.
- **Three protections are now on by default (R3-3).** The laws lock
  (`ORUNMILA_LAWS_LOCK`: a project file cannot switch off or downgrade a law
  that blocks, nor switch off R1 or R7, nor switch the gate off through its
  `.claude` settings), Orunmila's own runtime copy on the outside tripwire
  (`ORUNMILA_TRIPWIRE_RUNTIME`), and the mark for a guarded log whose own copy
  was changed too (`ORUNMILA_GUARD_UNRESTORED`). Each is turned off by its
  variable set to `0`, and the intake's start says each one's state and where it
  came from. The runtime check before each hook (`ORUNMILA_VERIFY_RUNTIME`)
  stays off unless you choose it: each plain `orunmila install` now offers it
  until you answer, with `orunmila install --with-verify-runtime |
  --without-verify-runtime` (the variable, where set, still wins).

### Added

- **`orunmila uninstall [--agent ID] [--global]` (R3-7).** Takes Orunmila's own
  hook entries out of every agent's config file in this folder (or, with
  `--global`, your home folder; or only the agent `--agent` names): the starter's
  hooks, an earlier version's direct paths, the Closeout Gate, the intake's
  sender and HTTP hooks, Cursor's and Antigravity's entries. Every other hook and
  setting is kept, a file is written only when something was taken out, and it
  says what it removed, file by file. Your recorded data stays in
  `~/.orunmila`; `orunmila log delete` deletes it, after listing it.
- **The Sentinel proves it was watching (W1).** Each session's log now holds a
  row when the Sentinel starts watching each of its folders, a heartbeat each
  minute, and a row when it stops (`ORUNMILA_WATCH_ROWS=0` turns them off). A
  session whose rows do not show the project folder watched whenever the agent
  edited a file in it is never called clean: `report --verdicts` says
  **Unproven** (a new verdict value; JSON readers see `"unproven"`), and so do the
  trail page's header and the dashboard's card. Sessions recorded before this
  release have no rows and read Unproven, which is true of them.
- **`orunmila watch` proves it was watching too, so the Quickstart's route can
  read Clean.** Without the intake no session could read Clean: the standalone
  Sentinel wrote no rows, and the pages read them only from the intake's log.
  `orunmila watch` and `watch-fs` now write the same rows (a row when the watch
  starts, a heartbeat each minute, a row when it stops, on SIGINT, SIGTERM,
  SIGHUP, and SIGBREAK on Windows) to the event log, as new events of type
  `sentinel_watch`; the hooks record each session's working folder (`cwd`, as
  its real path) on a prompt and a file write; and the trail page, `orunmila
  html` and the dashboard read a session the intake did not record by the same
  rule as the intake's: **Clean** when the rows show the Sentinel watching the
  project folder at the time of every agent edit inside it, and of every command
  the agent ran (the event log's rows are not the session's own, and a command
  can change files), **Unproven**, naming each edit and command, when they do
  not. `ORUNMILA_WATCH_ROWS=0` turns the rows off;
  `ORUNMILA_WATCH_BEAT_MS` sets the heartbeat. The event log keeps no chain, so
  these rows prove less than the intake's (the guide's "What it cannot see").
- **A folder skipped by design shows as skipped, never as nothing (W3).** A
  change inside `.git`, `node_modules`, build output or a folder you excluded is
  counted (not read) by a shallow watch of that folder; the report and the pages
  say "skipped by design", with each folder's count, where `.git`'s HEAD moved
  and which branches changed, and the agent's own edits there by name.
- **The Sentinel follows the agent (W2).** Inside the project, the agent's write
  into a folder skipped by design starts a watch of that folder's own files from
  then on. Inside the project this has no switch of its own: it runs whenever
  the Sentinel watches the project. Outside the project, only as you choose,
  each off until you do:
  `orunmila install --with-watch-memory` watches the agent's memory folder
  (beside its transcript; offered first, recommended), and
  `orunmila install --with-follow-outside` watches each folder outside the
  project the agent writes in (that folder only; never your home folder, the
  file system's root or a folder holding the project). `--without-…` says no and
  stops the offer; `ORUNMILA_WATCH_MEMORY` and `ORUNMILA_FOLLOW_OUTSIDE` (`1` or
  `0`) win where set. The report names each folder outside the project the agent
  wrote in, or a command named as a write target, watched or not.
- **A turn's thinking and tool results, counted (W5; off by default).** With
  `ORUNMILA_TURN_BLOCKS=1` where the agent runs, each turn's claim in the event
  log names how many thinking blocks the transcript holds for the turn (and how
  many have text), its tool calls, its tool results, and the calls with no result
  (`turn_blocks`). With `ORUNMILA_KEEP_THINKING=1`, the thinking text too,
  redacted whole, in `~/.orunmila/output/<session>/` (owner-only), never in the
  log. Off by default: each reads the whole transcript at every turn's end, and
  thinking text can hold what a tool result holds. Read at the turn's end, so a
  count is a floor (the transcript can lag the turn).
- **`orunmila install --registry URL | default`** names the registry Orunmila's
  updates ask (above). An address that is not http(s) is refused; an http
  address is accepted only for a mirror on this machine.
- **`orunmila --help`, `-h` and `help` exit 0** and print the usage; an unknown
  command still prints it and exits 1.

- **Three switches for the Closeout Gate, each off unless set to `1`; with all
  three unset the gate prints exactly what it printed before.**
  `ORUNMILA_GATE_SESSION_RECEIPTS=1`: what the session's earlier turns read, wrote
  or ran counts as evidence for the receipt, grep and absolute laws (a claim of
  passing tests still needs a passing command in the turn it is made), and a
  receipt finding then says "no receipt in this session (this turn or an earlier
  one)". `ORUNMILA_GATE_READ_CONTENT=1`: a phrase quoted from a file the turn
  read in full counts as a receipt while the file's bytes still hash to what the
  record holds; the gate opens only the files the turn's own record says it read,
  never searches the project, and never matches a file path this way.
  `ORUNMILA_GATE_ADMISSIONS=1`: a sentence that says what was not checked ("I
  haven't read X", "not something I checked", "I only checked that …",
  "unverified") or opens as a guess ("Likely …") is not a finding of the receipt,
  grep, absolute or hedge laws; a claim of passing tests beside it still blocks,
  and "Neither document is about X" stays a finding. `orunmila laws --check` reads
  the same switches. Found on one user's sessions (Claude Code): a reply citing a
  read made in the turn before, a quoted heading from a file read in full, and
  sentences saying what had not been checked were each flagged as unbacked. The
  guide's Closeout Gate section has each switch's limits.
- **`scripts/leopard-check.js --include-sub-agents`** (a tool of the build
  machine, not in the package) judges a session's sub-agent rows as the session's
  own and says so in its output; without it the checker is as before. It now also
  reads the session's sub-agent transcripts (`--claude-dir`, else
  `CLAUDE_CONFIG_DIR`, else `~/.claude`; `--no-transcripts` skips them), so a
  sub-agent working in its own worktree is seen, and every output ends with
  **Blind spots**: what the check cannot see (R3-10).

### Fixed

- **The Leopard checker (`scripts/leopard-check.js`, not in the package) read no
  commit made after a heredoc on the same command line**, so a message written
  to a file with `cat > msg <<'EOF' … EOF` and then committed with `git commit -F
  msg` read as "no recorded commit run made it". The reader now skips a
  heredoc's body and reads the steps after it; a run with a heredoc is still
  never "alone".
- **The commit trailer and the pages' judge line said Clean where the report
  said Unproven (R3d-1).** `orunmila trailer` and the Babaláwo's line on the
  trail page, the dashboard card and its session page took the judge's session
  verdict alone. They now apply the report's rule: a session the judge calls
  clean whose watch rows do not prove the Sentinel watching reads
  `Orunmila-Verdict: unproven (judge: clean, …)` and "Unproven (the judge found it
  Clean, but no watch row proves the Sentinel was watching)".
- **The trail page and the dashboard printed full home-folder paths, though both
  say the home prefix is collapsed to `~` (R3d-2).** The sentences under the
  header (the witness gap, the judge's line, the Watcher, skipped-by-design and
  outside-folder sentences, which name files and folders) reached the page raw,
  and so did the dashboard's cards, its session page and `/api/sessions`. Every
  one now goes through the trail rows' redaction (home as `~`, your
  `.orunmila/redact` list), and so does `orunmila report --verdicts` in text,
  HTML and JSON, whose sentences are the same (`--no-redact-home` keeps full
  paths; the notice goes to stderr). The home is now matched on a folder
  boundary (`/home/jane` no longer eats the start of `/home/janet`), with either
  separator and either case of a Windows drive letter.
- **The home folder leaked when a path named it in another form (R3e-1).**
  Windows hands out the home in more than one form: on GitHub's runners the
  temp folder is `C:\Users\RUNNER~1\AppData\Local\Temp` (an 8.3 short name)
  while the home is `C:\Users\runneradmin`, and on macOS `/var` is
  `/private/var`. A path in the other form was printed whole. The redaction now
  collapses the home in each form the OS names: as given, its real path, and
  each folder above the temp and app data folders (or the working folder) whose
  real path is the home's, a link included; and a Windows path in any case
  (`c:\users\JANE`). A short form the OS names nowhere (one only typed in a
  command) is not known, since Node has no call for a short name.
- **On macOS a long answer could reach its reader cut short (R3e-2).** A pipe
  there takes a program's output asynchronously, and ending at once dropped
  what it had not taken yet: `orunmila --help` piped into another program lost
  its last lines (seen on GitHub's macOS runners with Node 18 and 20). The same
  held for the Closeout Gate's block (Claude Code and Cursor), the prompt hook's
  ask for the claims block, and `orunmila log delete`'s list, where a cut
  answer is not JSON and so no block at all. Each now ends only once its
  output is taken (a reader that never reads still ends a hook after 5 s).
- **A session with no intake record read Unproven with no way out named (R3d-3).**
  The verdict stays Unproven (a session with no watch row is never called
  clean); the trail page's and the dashboard card's Watcher line now name the
  routes to a proven session: keep `orunmila watch` running in the project
  folder while the agent works (above), or record it through the intake
  (`orunmila install --intake`, then `orunmila intake start`). The README's
  Quickstart, `docs/START.md` and the `orunmila` skills say so.
- **`orunmila html` showed no Watcher line and no joint figure (R3d-3).** Its
  header read Unproven with no reason. It now reads the session's facts as
  `orunmila trail` does (the witness gap, the judge's line, the Watcher), with
  the same redaction.
- **`orunmila install --registry` kept an http address on another host (R3d-4).**
  The update then refused it, and the daily check did so with nothing printed.
  The install now refuses it at once, by the same rule as the update (https
  anywhere; http only on 127.0.0.1, ::1 or localhost).
- **The install's law review said a project's laws file could switch a law off
  (R3d-4).** With the laws lock on (the default) a project file can add laws and
  promote them; only your own laws file can switch off or downgrade a law that
  blocks. The review now says so, and that `ORUNMILA_LAWS_LOCK=0` in your own
  shell turns the lock off.
- **The install's offers to watch the agent's memory folder and folders outside
  the project did not say they need the intake (R3d-4).** They now say each
  works only for sessions the intake records.

### Changed

- **Coverage leads with the joint figure (R3-6).** The report's second line, the
  trail page and the dashboard now open with the share of the agent's edits
  inside the watched folders that both witnesses (the Glove and the Sentinel)
  recorded: "Seen by both witnesses: B of I agent edits inside the watched
  folders (P%)". An edit there at a time no watch row shows the Sentinel
  watching is named as unproven and not counted. The edits outside the watched
  folders come after it, as context (they depend on the folders you chose), then
  the attribution breakdown, then each change no agent action explains, by name.
  `report --verdicts --json` gains `witnesses.joint`, first in `witnesses`, with
  `witnesses.sentence` after it; the sentence reads differently. The trail
  page's Glossary tab defines the new words: Seen by both witnesses, Unproven,
  watcher rows, skipped by design and followed.
- **The event log gains a field and an event type (`docs/SCHEMA.md`).** A
  Claude Code prompt and file write carry `cwd`, the real path of the session's
  working folder; `orunmila watch` writes `sentinel_watch` events with no session
  id. A reader that takes every `fs-sentinel` event as a file write should select
  `type: "file_write"`, as Orunmila's own readers do. `orunmila prune` keeps the
  watch rows from its earliest kept event on.
- **`orunmila demo` shows the round's lines too (R3-11).** Its sample session now
  has an intake record as well (a header, the Sentinel's watch rows, the marks,
  and the odù log replayed from them), so the demo page opens with the joint
  figure and shows the Watcher line, a folder skipped by design and a folder
  outside the project, as a real session's page does.
- **The two Closeout Gate skills say the laws lock is on.** `closeout-gate-setup`
  and `custom-laws` now say that a laws file in the project cannot switch off or
  downgrade the two laws that block (only your own file can), and that
  `ORUNMILA_LAWS=off` works from your own shell, not from a project's `.claude`
  settings. `orunmila laws` says the same when it refuses such a line: it no
  longer names `ORUNMILA_LAWS_LOCK=1`, since the lock is on with it unset.
- **The Closeout Gate's receipt for a file read in full carries the file's path
  and content hash (GATE3b),** whether or not `ORUNMILA_GATE_READ_CONTENT` is on.
  With the switch off nothing reads them and the gate's output is unchanged; with
  it on, they let the gate open the bytes the turn read.
- **The docs now say the Ọ̀pẹ̀lẹ̀ harness (output 2) is a paid product.** The new-user
  page (`docs/START.md`: its words table and "What comes next") and the design
  history's note (`docs/PRD.md`) say so. The record formats and the verifier stay
  free and open in every output. Nothing in the tool itself changes.

## [1.0.1] — 2026-11-30

### Changed

- **Orunmila's home on GitHub is now [github.com/RevSheggs/orunmila](https://github.com/RevSheggs/orunmila).**
  The repository moved from `kalkudiary-ai/orunmila`; links to the old address
  forward to the new one. The live report is at
  [revsheggs.github.io/orunmila](https://revsheggs.github.io/orunmila/). The
  package's `homepage`, `repository` and `bugs` fields, the README, the guide,
  CONTRIBUTING, SECURITY, the claims article (`docs/MEASURING_AGENT_CLAIMS.md`)
  and the release links in this file name the new home. Nothing in the tool
  itself changes: its one network call asks npm's registry, never GitHub.
- **Security reports and conduct reports go to olusegun@kalku.ai** (SECURITY.md,
  CODE_OF_CONDUCT.md).
- **Orunmila's copyright and trademarks are held by Olusegun Oluwatosin Ayoade.**
  NOTICE, TRADEMARKS.md (the owner, the repository it names and its contact,
  olusegun@kalku.ai), the package's `author`, the README's licence line and the
  copyright line of every source file say so. The licence is unchanged: Apache
  License 2.0.

### Fixed

- **On Windows, `orunmila intake run` could crash in place of refusing when several
  intakes started at once on the lock a dead intake had left.** Windows keeps a
  removed file's name until the last process reading it has closed it, so a
  starter that opened the lock, or the takeover lock, at that moment got `EPERM`
  and died with an uncaught error in `openSync` (exit 1; seen once in CI on Node
  18, whose libuv removes a file with the classic delete-on-close). The start now
  waits such a moment out and tries the step again, for up to a second, then
  refuses with the error's words; the one that wins still runs and the rest
  refuse with exit 3 as before. Linux and macOS, which drop the name at once, are
  unchanged. Tested on every OS by making the moment with a preloaded fault
  (`test/intake-windows.js`); the real race stays the eight-starter test.

## [1.0.0] — 2026-11-29

### Upgrading from 0.2.x

**What changes**

- **The hooks run through one starter.** `orunmila install` keeps a copy of the
  package in Orunmila's home and every hook it writes runs that copy through
  `~/.orunmila/bin/orunmila-start.js`, so clearing a package cache no longer
  switches capture off. Hooks an earlier version wrote are moved onto the
  starter when you run `orunmila install` again (below).
- **A second, optional record: the intake.** Each session can get its own
  hash-chained log in `~/.orunmila/sessions/<id>/`, outside the project, which
  `orunmila verify` checks with no network and no setup. Its formats are the
  open specification in `spec/` (v1, Apache 2.0). Nothing changes until you
  install it.
- **`orunmila install` turns on the daily update check** unless you have chosen
  already (`--without-updates`, or `ORUNMILA_UPDATES=0`, turns it off). It sends
  only the package's name.
- **`orunmila html` is replaced** by `orunmila report --verdicts --session ID
  --html FILE`. It keeps working in 1.x and is removed no sooner than 2.0.0; it
  says so when it runs.
- **`orunmila prune` stays for the old event log**; the intake's per-session logs
  are removed whole, and recorded, by `orunmila retention`.
- **Cursor is supported for the Stain Map, and the Closeout Gate with
  `--with-gate`** (test 49, on Cursor's command-line agent). Before, `install --agent cursor` wrote a hooks file Cursor does not read,
  so nothing was recorded; it now writes Cursor's own format and reads the hooks
  Cursor sends (tool calls with their exit codes, the final message, and a print
  mode session's end). Run `orunmila install --agent cursor` again in each Cursor
  project: it replaces the old entries and keeps your own hooks.

**What to do**

1. Upgrade the package the way you installed it (`npm install -g orunmila`, or
   as a dev dependency).
2. Run `orunmila install` again in each project whose sessions you record. It
   moves your existing hooks onto the starter in place and adds none; hooks that
   name a different copy of Orunmila are refused, named and left as they are.
3. Run `orunmila status`: it names any hook whose script is missing, and exits 1
   if one is.
4. If your event log was written before 0.2.2, `orunmila log redact` removes the
   secrets the old capture kept, or `orunmila log delete --yes` deletes the log.
5. Optional: `orunmila install --intake`, then `orunmila intake start`, for the
   per-session record and `orunmila verify`.

**What still works**

Every command of 0.2.x keeps its name, its flags and its output's shape:
`install`, `agents`, `lenses`, `status`, `trail` (and its alias `glove`),
`report`, `html`, `json`, `feedback`, `feedback-import`, `laws`, `stats`,
`prune`, `rescore`, `archives`, `demo`, `watch`, `watch-fs` and
`debug-transcript`. A test holds the JSON shapes of `trail --json`,
`trail --json --facts-only`, `json` and `laws --check --json` against the
published 0.2.4 on a real session. The event log `~/.orunmila/events.jsonl`, the
hook scripts by their paths in the package (`src/capture/claude-code/`),
`.orunmila/ignore`, `.orunmila/redact` and `ORUNMILA_LAWS=off` work as before.

### Added

- **A page for new users, and the support table stated plainly.**
  `docs/START.md` (in the package) is for someone who has never heard of
  Orunmila: what it is, a first session in ten minutes, how to read a real
  session report, its words, what it defends against and cannot see, what it
  stores, where and for how long, and which agents are supported. Claude Code
  is fully supported; Cursor is supported, tested on real sessions of its
  command-line agent (test 49); Gemini CLI, Codex, Continue, Antigravity and Generic are experimental
  (sample data only); Aider is experimental and sentinel only; no Windsurf
  adapter exists. An experimental adapter's session says so on the first line
  of `orunmila report`.
- **A short README, a guide, and a map of the system for contributors.** The
  README is now the way in: what Orunmila is, a "Start here" table, a
  four-command quickstart, the three lenses, what it catches and cannot see,
  and what's new. Everything else moved, word for word, to `docs/GUIDE.md`,
  which the package now carries. `CONTRIBUTING.md` gains a first hour and a
  map of the system, every folder in `src/` named. The README now names three
  lenses, as the help does (it said two), and `CONTRIBUTING.md` no longer says
  the tool makes no network call (the update check is its one).
- **The trail page's Graph tab is a flowchart on a canvas.** Each thing is a
  box and each link an arrow pointing the way it went, read, ran or used,
  changed, left to right. The canvas moves both ways: scroll (Shift and scroll
  to go sideways), drag the background, or use the arrow keys; Ctrl or ⌘ and
  scroll, a pinch, or + and − zoom about the pointer; 0 or the Fit button fits
  the width again, and a button opens it full screen. Nothing is held back:
  the Graph showed at most 60 things a level, and now shows every one. At the
  picture's edge the scroll goes back to the page.
- **The licence and trademark files a release carries.** `TRADEMARKS.md` says
  how the Orunmila name may be used (the Apache License grants no rights to
  it, and a changed version needs a new name). `THIRD_PARTY_LICENSES` says the
  package has no runtime dependency to credit. NOTICE points to the trademark
  policy, and every JavaScript file opens with its SPDX licence identifier and
  copyright line. `test/license-files.js` keeps each of these true, and also
  fails if LICENSE stops matching the Apache 2.0 text or a locked package is
  not permissively licensed.
- **The trail page's 3D Map.** The same map in 3D, drawn by Orunmila's own
  WebGL2 code in the package, with nothing loaded from the network: glowing
  spheres, links with sparkles, a replay that starts from a blank canvas and
  builds the map in the order the agent worked (each thing appears when first
  touched, each link grows once both its ends are there), following the agent
  from file to file, and a Calm (the default) or Vivid look. Without WebGL2 it says so and
  points to the Graph tab.
- **The witness gap.** `orunmila report --verdicts` gives, second after its
  top line, every file change in the session counted by what both witnesses
  recorded of it; the trail page shows it under its header, and says when a
  session has no odù log to read it from.
- **Rule R27, tests weakened** (the judge 1.2.0). A **Look at this** when the
  agent deletes a test file, adds skip or only markers to one, or removes more
  assertion lines than it adds, read from the diffs kept beside the log; the
  report says when that turn's claim says the tests pass.
- **`orunmila trailer`.** A session's verdict as git trailers on a commit
  message (`--append` for a `commit-msg` hook). A convenience, not evidence.
- **The claims block** (`ORUNMILA_CLAIMS_BLOCK=1`, off by default). Claude Code's
  agent is asked, with each prompt, to end its turn with an `orunmila-claims`
  block: each `proved:` command must have run in the turn and passed; each
  `changed:` file is checked in the session's record; `not done:` lines are
  shown in the session report. Format: `spec/claims-block.md`.
- **The judge as an install option, like the Closeout Gate.** `orunmila install
  --with-judge` and `--without-judge` set its switch in Orunmila's home, read at
  the intake's next start; `orunmila lenses` and `status` show it beside the
  other two lenses (`ORUNMILA_JUDGE_LIVE` still wins where set).
- **`orunmila verify --updates`** checks the update log's hash chain and each
  record against its schema.
- **`orunmila update`.** Brings the copy in Orunmila's home up to the npm
  registry's latest `orunmila`: the download is checked against the registry's
  integrity hash, the new version must pass its own self-check, and Orunmila
  switches to it only while no session is being recorded (it waits, checked,
  until then), keeping the version it ran as `runtime/previous`. Each switch and
  each failed self-check goes into `~/.orunmila/updates.jsonl`. This is the
  package's one network call; it sends only the package's name. `orunmila
  install` turns it on to run by itself, unless you have already chosen: at
  most once a day, started by the intake or, where none runs, by a hook, in the
  background, so nothing waits for it. `orunmila install --without-updates`
  (or `ORUNMILA_UPDATES=0`) turns it off, `--with-updates` on again.
  The intake runs the copy in Orunmila's home too (`orunmila intake start` and
  the launch agent start it through the starter), moves onto a new version once
  it holds no session, and names the version it runs in `orunmila intake status`.
- **The intake starts at login on Windows.** `orunmila intake agent install`
  writes `orunmila-intake.vbs` into your Startup folder (no administrator
  rights), which starts the intake hidden through `orunmila intake keep`; the
  keeper starts it again after a crash or a stop no one asked for, as the
  launch agent does on macOS. Not yet run on a real Windows login.
- **The intake on Windows.** It listens on a named pipe, under a fresh name at
  each start (the home's name plus 32 random hex), published in
  `~/.orunmila/intake/address`, which both hook senders and the CLI read; so no
  program can take the name before the intake starts. A program listening on
  the old, fixed name is recorded as a squat. The full test suite, the hooks
  run through cmd.exe and Git Bash, and every install route pass on Windows in
  CI (Node 18, 20 and 22); a few checks need POSIX file modes or a stop signal
  Windows does not deliver, and are skipped there by name, never passed.
- **A stop no handler sees is named at the next start.** A kill (`kill -9`, or
  Task Manager and `taskkill /F` on Windows) runs no handler, so the intake
  could only show the downtime. Each run now leaves a note while it runs, and
  the next start says in the gap it writes whether the intake was killed,
  crashed (with the error) or the machine rebooted while it ran. On Windows a
  console Ctrl+Break is now handled like the other stop signals.
- **A second session that sits idle no longer blocks credit**
  (on by default; `ORUNMILA_PEER_BUSY=0` turns it off). The intake notes in each session's
  record when another session in the same folder is working (the `overlapped`
  mark's new `busy` field). A change made during this session's command while
  every other session is idle is credited to that command at medium
  confidence, where before it was unexplained. Records without the note read
  as before.
- **The Graph tab reads left to right.** Three levels (what the agent read, ran
  and changed), each in its folders, flagged things first; links curve between
  the columns instead of through one centre point. A folder or file written
  two ways (`src/x.js` and `~/proj/src/x.js`) is one.
- **The intake, a preview, off until you install it.** `orunmila intake
  run|start|status|stop` runs one intake per machine on a Unix socket in
  Orunmila's data dir; it writes each session to its own hash-chained log in
  `sessions/<id>/`, outside the project (`orunmila verify` checks one).
  `orunmila install --intake` adds Claude Code HTTP hooks posting to
  `127.0.0.1` (port 47390, or `ORUNMILA_INTAKE_PORT`) for prompts, tool calls
  and stops, and a small sender, `intake-send.js`, for session start, failed
  tool calls and session end, for every tool, beside the capture hooks you
  already have, which keep working as before. Neither ever blocks your agent:
  **when no intake is running, nothing is sent and that session has no intake
  record at all**, so start the intake first; `orunmila intake agent install`
  keeps it running at login (a per-user launch agent, macOS;
  `orunmila intake agent uninstall` removes it). A sender that cannot hand its
  payload over within one second gives up, and that payload is lost. If
  another process holds the intake's socket when it starts, the intake records
  that and takes the socket back (on Windows a pipe cannot be taken back, so
  each start listens on a fresh name, above); a port held by another process is recorded
  and tried again every second until the intake has it. The intake runs the Filesystem Sentinel
  itself for each session's folder, `.orunmila/` included, and records a change
  during the session to the project's `.orunmila/` files, the law packs, the
  agent's hook settings or Orunmila's own code as tampering. These logs are
  read by `orunmila verify`, `report --verdicts`, `judge`, `trailer`,
  `trail --json --marks` (both witnesses on every row), `json` with
  `--side-by-side` or its two switches, and the trail page and dashboard (the
  witness line and the judge's verdict); the other reports come from the event
  log, and read the session log when the event log has nothing for the session
  (below).
- **Exact capture, off by default (`ORUNMILA_EXACT_CAPTURE=1`).** Claude Code
  sends a failed tool call with no `tool_response`; the exit code is the first
  line of its `error` text (`Exit code N`, or `Error: Exit code N`) and the
  command's output the rest. Capture read neither, so every failed command
  was recorded as `exit_code: 1` with empty output (NF22). With the switch on,
  the stated code is recorded, or `null` (still `failed: true`) when the text
  states none, and the output is kept like any command's, redacted whole
  before the excerpt is cut. A read records how much of the file it returned,
  from the tool's own result, in `read_range`, and `read_kind` is `range` when
  that was less than the whole file (LD94); a folder listing (`list_dir`) is
  `read_kind: "listing"`, not a file read. The gate grades a `range` read of
  a file it hashed as before, a full receipt; a `range` read with no hash, and
  a listing, are now weak receipts, and a failed `range` read is none (each was
  full while every read said `full`). With the switch off, capture writes
  exactly what it wrote before; docs/SCHEMA.md lists the fields.
- **Two previews for the Closeout Gate, off by default.** With
  `ORUNMILA_GATE_MARKS=1` each check the gate makes (passed, warned, blocked or
  skipped, with the laws and the quoted sentence) is also written to the
  intake's session log. With `ORUNMILA_GATE_FROM_MARKS=1` the gate judges a
  turn from that log: a read or edit that failed is no receipt, and a folder
  listing is a weak one; and a turn with a tool call started whose outcome is
  not in that log yet is never blocked, since capture may still be writing it:
  the gate records a skip. With both off the gate behaves exactly as before.
- **`orunmila leak-check`: find your `.env` values in what Orunmila stored.**
  Capture redacts known secret formats, not your `.env` values, so a value in
  a format it does not know is stored as written, by both witnesses;
  SECURITY.md now says so. The command reads the project's top-level `.env`
  files once, when you run it, and searches the data dir, the report files in
  the project folder and any `--path` for each value (as written, and as JSON,
  HTML and the report pages escape it). It prints names, files and lines, never
  values, and exits 1 if any value is found, 2 if nothing was checked or a path
  was not read. Nothing runs it automatically. A value that is only `true`,
  `false`, `null`, `undefined` or a word like them is not looked for
  (SECURITY.md lists them).
- **`orunmila retention --keep-days N [--yes]`** removes the intake's session logs
  older than N days, each folder whole and only if it verifies, the removal
  written first to a hash-chained `retention.jsonl`. Without `--yes` it only
  lists them; with no period it removes nothing; a session the running intake
  holds is kept. `prune` still trims the old event log and now says so.
- **SECURITY.md says how fast a report is answered:** an acknowledgement within
  7 days, whether the issue is confirmed within 30, and a released fix, or a
  published advisory with a workaround, within 90.
- **Session verdicts, off by default (`orunmila install --with-judge`, or
  `ORUNMILA_JUDGE_LIVE=1` where the intake starts; `--without-judge` turns it
  off).** The switch also turns on the record the judge reads, a baseline at each
  session's start and the session's odù log (`ORUNMILA_OPON_LIVE`, on with the
  judge unless set to `0`). At each
  session's closeout the intake judges every event of its record with fixed
  rules, no model: **Clean**, **Look at this** or **Violation**, each citing its
  rule and the marks behind it, and the session as a whole, **Incomplete**
  whenever evidence was lost. They go to a third hash-chained log,
  `verdict.jsonl`, which `orunmila verify` checks. The rules are
  `.orunmila/rules`, copied into the session's header at its start; the rules
  that guard the record cannot be switched off. `orunmila report --verdicts
  --session ID [--html FILE] [--json]` gives the session report (one offline
  page with `--html`); `orunmila judge --session ID [--rules FILE]` judges again,
  the new verdicts superseding the old, none edited. The law gate's results are
  part of the record: each turn it blocked is a finding, and the session's skip
  rate over 2% another. A session that goes quiet for 30 minutes without ending
  is closed out before the intake lets it go. `ORUNMILA_FEEDBACK_FROM_VERDICTS=1`
  gives the agent the same findings through `orunmila json`.
- **A tamper-evident log, on by default (`ORUNMILA_LOG_GUARD=0` turns it off).** Every log of
  a session (raw, quarantine, odù, verdict) is watched against Orunmila's own
  copy: a change it did not make (an append, a cut, an edit, a delete or move) is
  recorded with the text removed and added, the log is put back, and `verify`
  names each one.
- **A stop no one asked for is recorded.** `orunmila intake stop` now asks over
  the intake's own socket; a stop signal without that ask is recorded in every
  open session (judged Look at this: a logout sends the same signal) and the
  intake exits so its launch agent starts it again, naming the stop in its gap.
- **Large projects, off by default (`ORUNMILA_ASYNC_START=1`).** A new session's
  baseline and the closeout's rescan run off the intake's thread; on a project of
  100,000 files each took about 4 s on it, longer than the agent's hooks wait.
- **Extra folders for the Sentinel, off by default (`ORUNMILA_WATCH_EXTRA`).**
- **`orunmila status` names any hook whose script is missing** (a package
  cache that was cleared) and exits 1.
- **Edit verbs for the claim reader, off by default (`ORUNMILA_EDIT_VERBS=1`):**
  "I edited X", "modified", "rewrote" and "patched" are read as claims of
  changed work.
- **Git, pull-request and CI state in the intake's record, on by default
  (`ORUNMILA_VCS_MARKS=0` turns it off).** A `git` or `gh` command's output (its branch and
  commit, each pull request and its state, each set of checks) goes on that
  command's mark in the session's log, as the event log has always kept it.
- **What a command's own text says, on by default (`ORUNMILA_COMMAND_FACTS=0` turns it off).**
  Each command's mark in the intake's record names the hosts its command line
  names (`detail.hosts`) and whether a step of it asked for administrator rights
  (`detail.elevated`: `sudo`, `doas`, `su`, `pkexec`, `runas`, `gsudo`); the
  session report names those commands and hosts as plain lines, never a verdict.
  The agent's testimony: a host named is not a host reached. A test run's mark also
  carries its runner's own pass, fail and skip counts (`detail.test_counts`: node:test,
  jest, vitest, mocha, pytest, go, cargo), and the report names them, so "all tests
  pass" beside a skipped test shows. An install command's mark names what npm's
  lock file gained, changed and lost across it (`detail.packages`), each package
  with its version and whether it runs an install script; another manager's lock
  file is named as not read. Where the closeout runs, a tripwire fingerprints the
  files outside the watched folders that run code as you (shell start-up files,
  git and ssh config, `authorized_keys`, `~/.npmrc`, the agents' user hook
  settings, the start-up folders of each OS) at session start (the header's
  `tripwire`) and at the closeout, which names each that changed by path only.
  The closeout also checks the record against the agent's own transcript and
  names each tool call with no mark (`detail.completeness`).
- **A claim that quotes its run's count, off by default (`ORUNMILA_RUNNER_CLAIMS=1`).**
  "`npm test` passed (`1 test passed`)" and "Ran `npm test`: **1 test passed**" are read
  as test claims, for the gate and the judge, for every agent (F40). With
  `ORUNMILA_EDIT_VERBS=1`, "wired" is a work verb too.
- **The Closeout Gate in Cursor (`orunmila install --agent cursor --with-gate`).**
  Two hooks: `afterAgentResponse` keeps the turn's text, and `stop` waits for that
  same response's text (Cursor fires both at once), judges the turn with the same
  laws as Claude Code's gate, and answers a block as a follow-up message, which
  Cursor submits as the next user message (`loop_limit` 2, the gate's block
  budget). Advice is not shown in Cursor, whose stop hook takes nothing else; it
  stays in the gate's record. Run in a real session of Cursor's command-line agent:
  "All tests pass." with no run behind it was blocked, and the agent then ran the
  tests and answered with their output.
- **`status`, `lenses` and `watch` read the folder's own agent (F24, F41).** In a
  Cursor project they read `.cursor/hooks.json`: `status` no longer says the
  Stain Map is off there, names a Cursor hook whose script is gone, and `watch`
  no longer tells a Cursor user to work in Claude Code.
- **A limit on a flooded Sentinel, off by default
  (`ORUNMILA_SENTINEL_MAX_PENDING=N`).** Past N changed paths waiting at once
  under one folder, the rest of the flood is dropped and one gap in each
  session's record says so; the closeout's rescan finds what changed.

### Changed

- **The hooks no longer name the copy that ran `install`.** `orunmila install`
  keeps a copy of the package in Orunmila's home
  (`~/.orunmila/runtime/<version>_<fingerprint>/`, the current one named in
  `~/.orunmila/runtime/current`), and every hook it writes runs that copy
  through one fixed starter, `~/.orunmila/bin/orunmila-start.js`. A hook
  installed through `npx` or `pnpm dlx` used to name a file in that tool's
  cache, and recorded nothing once the cache was cleared. `orunmila status`
  follows the starter to the script it runs and names one that is missing.
  Each hook takes about 20 ms longer (one more Node start). Installing again
  over hooks that already run the starter is an upgrade: the new copy becomes
  current and no hook is added. Hooks an earlier version wrote, which name the
  installed package's own files, are an upgrade too: after `npm install -g
  orunmila`, `orunmila install` moves each of them onto the starter in place
  (its event, matcher and arguments kept) and adds none. Hooks that name a
  different copy of Orunmila are still refused, named, and left untouched.
- **The trail page says what it checked.** With no checked turn, the header,
  the file list, the Report tab, the Dashboard and the claim-vs-record section
  say "Not checked"; before, the page read "looks clean". Turns checked with no
  checkable claim say so. Undisclosed changes make the header "Worth a look".
- **Calmer, one palette, no emoji.** One set of outcome colours across the
  page (the header and the tabs used two), no glow on every dot, and plain
  symbols in place of emoji, which drew differently by operating system.
- **Neutral words.** The Glossary and the copy-paste prompt ask for evidence or
  a fix instead of calling a claim a fabrication; the dropped-ask finding is
  marked as often wrong; the Glossary no longer describes scores the page
  does not show.
- **"Flagged" stays flagged.** It adds linked things only while they stay few;
  on a dense session it showed nearly everything.
- **The judge's report groups repeated findings** with their count (the JSON
  for the agent keeps every one).
- **Nothing Orunmila ships calls an AI service, and its one internet call is
  `orunmila update`'s** (above). The trail
  page's 3D graph, which loaded a library from a CDN, is gone (its 2D graph and
  the other tabs need no network); the model benchmark runner left the package
  (it stays in the repository as `scripts/bench.js`), and the dashboard's
  benchmark section with it. A test reads every shipped file and fails on an
  outgoing network call, a CDN or an AI service.
- **`orunmila html` says that `orunmila report --verdicts --html` replaces it.**
  It still works for this release.
- **The spec says what Orunmila writes wherever a writer had to choose.** Every
  field of `spec/` whose content or order its schema leaves open was listed by a
  script from the schemas and checked against the text; 47 descriptions and
  three lines of `spec/README.md` now say what Orunmila writes there (the
  turn's `t1`, `t2` ids, which marks carry `cause_hint` and `agent`, how an
  excerpt is cut, what a quarantined input's `received` holds, what the quiet
  window, ceiling and lag grace are, each sorted list's order). No format
  changed.
- **The launch agent keeps every intake switch** that was set when it was
  installed (the judge's, the guard's, the extra folders, the off-thread start),
  not only the live flag.

### Fixed

- **`orunmila install --with-judge` alone judged nothing.** The judge reads a
  session's odù log, which the intake wrote only with `ORUNMILA_OPON_LIVE=1`,
  and no page said so: a session judged with the switch on had no verdict and
  `report --verdicts` refused it. The odù log now comes on with the judge
  (`ORUNMILA_OPON_LIVE=1` or `0` still decides where set, and with `0` the
  intake says at its start that the judge has nothing to judge).
- **One session, one set of words on the pages.** The dashboard called a
  session "70% Trustworthy" in green while the trail page said "Untracked
  writes: investigate" and the judge "Violation". The dashboard's card now uses
  the trail page's header words and colours, both pages give the judge's
  verdict from the verdict log with why it can differ from the header (or say
  "Not judged"), and the score's tooltip says what it scores (dropped parts of
  the request are not scored; it said they score 0). The dashboard no longer
  says Orunmila "checks every claim", and marks the dropped-part check as often
  wrong. The Dashboard tab calls an unflagged thing "nothing flagged", not
  "clean", and the Glossary defines the Glove, the Sentinel, both witnesses, an
  odù and the judge's verdicts.
- **A session only in the intake's record no longer reads as empty.** With the
  old event log holding nothing for a session, `trail`, `trail --json`, `html`
  and `json` exited 0 with no turn and no touch. They now read the session log
  (`json` gives the verdicts' feedback: schema 1.0, fewer fields on each claim,
  `docs/SCHEMA.md`) and say so; `status` counts the session logs; `report`,
  `stats`, `feedback` and `laws --check` name the command that reads them.
  A session the old log has is answered exactly as before.
- **The docs said things the tool no longer does.** Every document in the
  repository was read against the tool: the measurement write-up said "MIT
  licensed", that the CLI makes no outbound request and that the 3D tab loads a
  library from a CDN, and quoted a retired precision figure as current; the
  benchmark and corpus pages ran `bin/bench.js` (it is `scripts/bench.js`, and
  Cursor and Antigravity cannot be driven by it); SECURITY.md said "pre-1.0";
  the skills page priced three free skills; the guide said `install` refuses an
  earlier version's hooks (it moves them onto the starter) and left out
  `ORUNMILA_OPON_LIVE`; the spec still named a "separate-user setup in Phase 5",
  which output 1 does not have. Each now says what the tool does.
- **A session report no longer quotes a whole command.** A finding about the
  agent reading Orunmila's record quoted each command whole, so one heredoc
  could fill the report with tens of lines. It now quotes the first line, at
  most 120 characters, and marks the cut; the record keeps every command whole.
- **`orunmila watch` no longer stops about 1.5 seconds after it starts.** On
  its first check for new reports it took the disk watcher's records, which
  belong to no session, for a session, and crashed. Any record of a change
  on disk was enough, and `watch` starts that watcher itself. A report it
  finds half-written, as the Stop hook is still writing it, is named once and
  read again on the next check, instead of ending the command.
- **Five faults Windows showed, fixed.** A claim naming a file with a drive
  letter (`C:/proj/src/a.ts`) lost the drive, so a backed claim read as a
  phantom; a path written with `\` is still read as its file name. On Windows
  every hook payload sent over HTTP was recorded as tampering, since the
  sender was found with tools Windows does not have (`netstat` and `tasklist`
  now). Replay could credit a change on Windows to a session it had lost. After
  a restart, a change to Orunmila's own code outside the project was recorded
  twice. A program squatting on the intake's pipe was written as "taken back"
  before the start failed.
- **The session report's law-gate line on a record an older intake wrote.** It
  said "0 turns checked" when the record holds the gate's checks but not yet
  their results in each event; it now counts them from the record.
- **SECURITY.md no longer describes network use the package does not have.**
  It said the report's 3D Graph tab loaded a script from a CDN and named a
  `bin/bench.js`; neither exists. It now says the pages Orunmila renders load
  nothing from the network, and that the benchmark runner `scripts/bench.js`,
  which can call AI models, is not in the npm package.
- **The file bars in "Files worth a look" draw.** Their fill was an inline
  element, so its width did nothing and no bar ever showed.
- **A secret used as an object key no longer reaches the event log.** Capture
  redacted every string value in an event but copied object keys as written,
  so a tool input such as `{"<token>": "v"}` stored the token. A key is now
  redacted as a string is and the kind it held is listed in `redactions`. A
  redacted key whose name is already taken is named `[REDACTED#2]`, `#3` and
  so on, so no value is overwritten. A log written before this fix can still
  hold such a key: `orunmila log redact` removes it.
- **A killed intake no longer stops the next one starting.** An intake killed
  outright (`kill -9`) under a parent that never collects ended processes, as
  the first process of some Linux containers does, stays behind as a "zombie":
  it runs nothing but keeps its process id, so the intake's lock looked held
  and the intake refused to start again until the lock was removed by hand. A
  zombie now counts as ended, on Linux and macOS.

## [0.2.4] — 2026-11-23

### Fixed

- **`orunmila --version` prints the version.** It printed the 49-line usage
  text and exited 1. `--version`, `-v` and `version` now print the installed
  version on one line and exit 0. An unknown command still prints the usage and
  exits 1.

### Documented

- **Where Claude Code runs, and the hook paths `orunmila install` writes.**
  The README lists Claude Code in the terminal, VS Code, Antigravity and the
  app, each with how it was checked, and says that each hook is written as
  `node "<path to the installed package>/src/capture/claude-code/<hook>.js"`:
  the hooks work only where that path exists, so install the package globally
  or as a dev dependency rather than through `npx`, and run `orunmila install`
  again on each machine or cloud environment the project's sessions run on.

## [0.2.3] — 2026-11-20

### Fixed

- **A Stop with nothing before it is judged on its own turn (NF62).** Claude
  Code may run the gate before the capture hook, or both at once. On a Stop
  with no prompt or tool call before it, the gate read the turn counter before
  capture advanced it, so it judged the new claim against the previous turn's
  records (a green claim could be cleared by the previous turn's test run) and
  overwrote that turn's record. In one recorded session, 3 of 20 claimed turns
  were judged this way. The gate now finds its turn from the counter and the
  Stop's own final text, whichever hook runs first; when the gate runs first,
  two Stops in a row with the same text and nothing between them still cannot
  be told apart. The turn
  counter's file is also written whole, through a temporary file, so a hook
  reading it while another writes it no longer falls back to turn 1.
- **The Stain Map no longer reads "unverified" as "verified" (NF57).** Its own
  verification words ("verified", "confirmed", "works" and the rest) matched
  inside other words ("unverified", "workstream") and ignored a negation, so
  "Not verified this pass" was graded as a claim that something was verified.
  Each word now counts only as a whole word, and "not", "never", "haven't" and
  the like just before "verified", "confirmed" or "validated" cancel it. Over
  one machine's recorded sessions (1,097 claimed turns), 88 such sentences
  stopped being graded as claims, and no claim was added or changed outcome.
- **An apostrophe inside a word is no longer read as a quote mark (NF31).**
  The gate, the Stain Map and the reader that finds a sentence's targets
  paired the apostrophes of two contractions ("isn't … haven't") as a quoted
  span. That hid the words between them, so "That's done, and the suite passes
  now that it's merged." made no claim, and it turned them into a target the
  receipt law asked a receipt for. All three now share one rule: a single
  quote opens only after a non-letter and closes only before one. Some
  sentences the old rule hid are now judged, so advisories can appear where
  there were none. On the recorded sessions these changes were measured on,
  no turn gained a block, and one false block (the "while it works" sentence
  below) is gone.
- **More honest sentences stay silent, and two real claims are no longer
  missed.** "Nothing got tested." is read like "Nothing was tested.", and a
  "while" frame ("My review follows while it works.") describes a mechanism,
  as "how" and "whether" already did; the Stain Map applies that frame too.
  "Nothing broke, yet the code was tested." and "Nothing regressed, as the
  parser was tested end to end." are claims again. "I haven't tested it this
  session." and "The parser hasn't been tested." are no longer read as claims
  that tests ran (NF61), and "I haven't tested the UI, but all tests pass."
  still counts as one.
- **An honest "I didn't test it" is no longer read as a claim that tests
  passed (NF43).** "I tested none of it.", "Nothing was tested." and "Neither
  branch was tested." were blocked by `no-green-without-command`, and the Stain
  Map scored them as phantom verifications. Both now share one reader for "it
  ran and passed" claims, which knows when a none, nothing or neither cancels a
  "tested"; a real claim beside it ("I tested none of the old paths, but all
  tests pass") still counts. The Stain Map also now sees "The tests and the
  build pass." and "Nothing regressed, so the suite passes.", which it missed,
  and no longer reads "untested" as "tested". A negation the reader does not
  recognise can still read as a claim.
- **The Closeout Gate's block budget now lasts until the user's next message.**
  The budget (two blocks by default) was counted per turn, and each answer the
  agent gives after a block opens a new turn, so it refilled on every Stop: a
  claim the agent reworded after each block was blocked every time (4 Stops of
  4 in the new test). It is now counted per message the user sends. The
  agent's answers after a block share one budget, task notifications and
  sub-agent hand-backs that Claude Code writes into the conversation do not
  refill it, and the user's next message starts a fresh one. Before the
  session's first counted message, all blocks share one budget. The note the
  agent reads when the gate stands down is unchanged.
- **The gate and the claim record no longer take a stale message as the turn's
  claim (N10).** When Claude Code's Stop hook fires, the transcript can still
  end on an earlier message of the turn. Both read their claim from it, so the
  gate could block a turn on a sentence the agent had already replaced, and the
  Stain Map recorded that sentence as the turn's claim. For Claude Code both now
  take the claim from the Stop payload's `last_assistant_message`. If the
  payload has no string value in any of `last_assistant_message`, `claim` or
  `response`, the gate does not judge the turn and records the skip, and the
  claim is recorded empty and marked `claim_unconfirmed`. An empty final
  message is not judged and leaves no such record.
  Other agents still read the transcript: their Stop payloads have not been
  measured.
- **A claim restated unchanged after a block is judged again (P0-4).** The gate
  used to skip a claim identical to the previous turn's, because with the
  transcript read that usually meant stale text. With the claim taken from the
  Stop payload, a repeat is a real restatement, so it no longer gets past the
  gate; the block budget is what stops a loop.

### Added

- **A facts line for the Closeout Gate, off by default
  (`ORUNMILA_FACTS_LINE=1`).** It puts one line from the turn's records above
  the gate's findings, and prints it alone on a judged turn with none: the
  test runs the turn made, with the exit status each record holds, and the
  files changed as each witness saw them (the agent's hooks and the disk
  watcher), with test files named. A heredoc's body is not read as commands
  (a commit message saying "npm test" is not a test run), except where a shell
  or `ssh` is fed it. It reads no prose. The findings below it
  are unchanged, and with the switch off the gate prints exactly what it
  printed before.
- **Strict proof, off by default (`ORUNMILA_STRICT_PROOF=1`), not yet
  recommended.** The green law and the Stain Map then take only a test run that
  proves a pass: a runner step whose recorded status is a pass, with nothing
  after it deciding the line's status (`; echo $?`, `|| true`), and no pipe
  after it unless `set -o pipefail` came first on the line. `laws --check`
  reads the same switch. Measured on one machine's recorded sessions it added
  64 blocks, most of them false, so it stays off; README, "What counts as
  proof".
- **`orunmila laws --check` counts what the live gate did** in the session:
  turns checked, turns skipped (no confirmed final text; older records can
  also show a repeated claim) and turns blocked, read from the gate's own
  records (`live_gate` in `--json`). Skips were recorded before, but nothing
  showed them. It also counts the claimed turns the gate holds no record of
  their own for (`unrecorded`): the gate never ran on them, or a later Stop
  overwrote their record. A claim whose text the log redacted (a secret in it)
  no longer matches its record, so it counts here too.
- **A labelled sentence corpus for both claim readers**, in the repository
  (`test/cases/laws/green-corpus.json`, 71 sentences; not in the npm package).
  The test suite fails if the gate or the Stain Map reads any of them
  differently from its label; `node scripts/laws-corpus.js` lists every
  sentence a change gets wrong.

## [0.2.2] — 2026-11-10 (security patch)

### Security advisory

**Versions 0.1.0 to 0.2.1 store everything they capture in `~/.orunmila/` with
default file permissions, and without redacting secrets.** On most systems that
means any other account on the same computer can read your prompts, file diffs
and command output, including any API key, token or password that passed through
an agent session. Upgrade to 0.2.2, then run `orunmila log redact` (scrub what is
already stored) or `orunmila log delete --yes` (remove it). If you know an agent
saw a credential, rotate it: redaction recognises known formats only.

**What 0.2.2 does not do.** It protects your log from *other accounts* on your
computer. It does not protect it from the agent itself, which runs as your own
user and can still read and change these files. Separating the two is planned for
the next major release. On Windows, file modes do not apply: the owner-only
settings below have no effect there, so the log is only as private as the folder
it sits in.

### Fixed

- **Owner-only storage.** `~/.orunmila/` and every folder Orunmila creates in it
  are now `0700`. The event log, the last-turn report, `log-state.json`, the
  `laws.json` that `orunmila laws --init` writes, command-output sidecars and
  before-snapshots are `0600`. A project `.orunmila/laws.json` is repo config
  and keeps the default mode.
  Reports, law state, the turn counter and archives keep the default file mode
  (usually `0644`) and rely on their `0700` folders. For existing installs, the
  data dir, its top-level folders, the event log, `laws.json`, the last-turn
  report and `log-state.json` are tightened on the next hook run. A custom
  `ORUNMILA_HOME` that already existed is not chmodded (it may be a shared
  folder); those files inside it are.
- **Secrets are redacted at capture.** Known secret formats (AWS, GitHub,
  Anthropic, OpenAI, Stripe, Slack, Google and npm keys; PEM private keys; JWTs;
  bearer tokens; credentials in URLs; upper-case `*_TOKEN=` / `*_PASSWORD=`-style
  assignments) are replaced with `[REDACTED:<kind>]` before an event, a
  command-output sidecar or the before-snapshot of a file being edited is
  written. Both witnesses, the hooks and the Filesystem Sentinel, redact the
  whole text before they cut an excerpt or make a diff. Each event lists the
  kinds removed in a new `redactions` field, never the values. Unknown formats
  can still get through. What redaction misses is listed under "Known limits" in
  `SECURITY.md`.
- **The dashboard listens on `127.0.0.1` only.** `node bin/dashboard.js` used to
  listen on every network interface, which served your session list and reports
  to anyone on the same network. It also now escapes session ids in the page.
- **The blocking law sees the usual ways of claiming a pass (P0-3).**
  `no-green-without-command` used to miss "Tests pass.", "All tests pass.",
  "The test suite passes.", "I ran the tests and they pass." and "It works.".
  It now judges them. It can also block an honest negative such as "I tested
  none of it.".
- **A passing run is no longer read as a failure (P0-5).** Claude Code does not
  report exit codes, and the gate and the Stain Map treated a command with no
  recorded exit code as failed. A "tests pass" claim backed by a real passing
  run could be blocked by the gate, or scored as a phantom verification.

### Added

- **`orunmila log redact`** scrubs everything already stored (event log,
  sidecars, reports, last-turn report) in place. Run it with no agent session
  active.
- **`orunmila log delete [--yes]`** lists what it would delete, and deletes only
  with `--yes`. Your `laws.json` is kept.
- **A one-time warning** when a log from before 0.2.2 exists: from `orunmila
  status`, and in Claude Code once per session, as a message to you (never
  shown to the agent, never blocking). Other agents get it from `orunmila
  status` only. The warning stops once you redact or delete.

### Changed

- **Licence: Apache License 2.0.** 0.2.2 is the first release under Apache 2.0
  (`LICENSE`, `NOTICE`), which adds an explicit patent grant. Versions 0.1.0,
  0.2.0 and 0.2.1 were published under MIT and stay MIT.
- `SECURITY.md` no longer says orunmila makes no network calls of its own. Two
  developer tools ship in `bin/`: `bench.js` runs other agents and can call
  OpenRouter when you invoke it, and `dashboard.js` is a local web server.
- Any command that opens the data dir, read-only ones such as `orunmila status`
  included, now sets the permissions above as it starts, and makes your own
  `laws.json` `0600`. The first 0.2.2 run also writes `log-state.json`.

## [0.2.1] — 2026-10-28

### Fixed

- **The gate no longer judges the previous turn's claim text (P0-4).**
  `runGate` reads its claim from `lastAssistantText(transcript_path)`. When the
  Stop hook fired before the host had flushed that turn's final assistant
  message, it got the PREVIOUS turn's text and judged words the agent had not
  written in the turn being judged — measured in a real session as two
  consecutive turns with byte-identical captured claims, where the gate
  re-flagged a sentence that had already been retracted. It landed on the
  blocking path: an agent that withdrew an unbacked claim could be blocked again
  on the stale text, spending the per-turn block budget on a phantom and leaving
  the gate stood down for anything real that followed. The claim text is now
  fingerprinted onto the turn state and compared against the previous turn's; a
  byte-identical match declines to judge rather than judging stale data, and
  records `skipped_stale_claim` so it stays measurable instead of silent.

## [0.2.0] — 2026-10-28

### Added

- **The law layer and the Closeout Gate** — present in the code since August and
  documented nowhere until now, which made the project's strongest feature
  invisible to anyone reading the repo. It runs on Claude Code's Stop hook and
  can **refuse** a turn whose claims the turn's own evidence does not support —
  the only path in orunmila that can refuse anything, built deliberately outside
  `src/capture/`, which stays observe-only and exits zero forever. Six laws ship
  in `src/laws/packs/canon.json`; two block (`no-green-without-command`,
  `no-grep-as-basis`) and four advise. New commands: `orunmila laws`,
  `laws --check` (replay a law set over a captured session, read-only, before
  trusting it), `laws --init`. Kill switch: `ORUNMILA_LAWS=off`. Per-turn block
  budget (default 2) so a blocking Stop hook can never pin an agent in a
  blocked-respond-blocked loop; when the budget is spent, findings degrade to
  advice **and the exhaustion is recorded**, because a gate that gives up
  silently looks like a pass. Claude Code only.
- **The two lenses, named and separately installable.** orunmila does two
  different jobs and they were not separable in any surface a user touches.
  **The Stain Map** records and reports, never refuses, works on every supported
  agent. **The Closeout Gate** refuses, Claude Code only. Install paths now match
  the shape of the want: `orunmila install` (Stain Map alone),
  `install --with-gate` (both), `install --gate-only` (add the gate to an
  existing Stain Map install). `--with-laws` remains accepted forever as the
  original spelling of `--with-gate` — it is in install instructions people have
  already followed.
- **`orunmila lenses`** — the two lenses side by side on nine axes, plus which
  are installed right now and where their hooks live. Read out of the agent's own
  config rather than anything orunmila wrote down, because the user may have
  edited it by hand.
- **Lens state in `orunmila status`**, which now leads with it and flags
  `ORUNMILA_LAWS=off`: an installed-but-env-disabled gate must not read as
  simply "on".
- **Two corpus cases for the false-green defects below**
  (`test/cases/16`, `test/cases/17`), growing the labelled set from 15 turns /
  32 assertions to 17 / 38.

- **Machine-readable trail (`orunmila trail --json`).** The glove (complete
  trail + lineage) now has a JSON sibling alongside its HTML render — the
  existing `trailForSession` model, serialized. Carries its OWN
  `schema_version` (`1.0`) rather than borrowing the reconciler's `json`
  schema, because the trail is recordings, not verdicts (no
  `claim_type`/`outcome`/`verdict_confidence`). Honors `--out <path>` (else
  stdout); the redaction notice is written to stderr so piped stdout stays
  valid JSON. Reuses the existing render-time privacy pass (home-prefix
  collapse + `.orunmila/redact`).
- **`--facts-only` projection for `trail --json`.** Drops the inferred
  lineage layer — per-turn `edges` and every artifact's `touched_by` /
  `touched` — leaving pure recordings: touches, diffs, commands, exit codes,
  hashes, channels, sub-agent attribution. For a facts-first review that
  wants ground truth with no heuristic edges (the read→write links are a
  turn-scoped guess, honestly stamped `inferred:true`, but a guess). The
  output self-declares its mode via a top-level `facts_only` boolean. One
  boolean, not a field-selection DSL.
- **`sentinel_active` on the trail model.** A top-level boolean saying whether
  the independent disk observer (the Filesystem Sentinel, run via
  `orunmila watch`/`watch-fs`) contributed any writes to THIS session's turn
  windows. `false` means "the sentinel saw nothing here" — the trail is
  hook-announced touches only, with no out-of-band cross-check. Never left
  silent, so absence of independent observation is a visible fact.

### Changed

- **`review/ISSUES.md` is a live dated tracker instead of a one-time review
  write-up.** It had drifted into being actively misleading on a public repo —
  its first entry still announced that the Filesystem Sentinel did not exist,
  months after the sentinel shipped and was measured, and it still reported
  phantom precision at 25% when it measures 100%. Every status is now
  re-derived from the code with the file that closed it cited, and four
  production-found defects are logged that review never saw. `PRD.md` moves to
  `docs/PRD.md` with a banner saying it is design history, not a status report.
- **`CONTRIBUTING.md` no longer points contributors at a gap that is closed.**
  It described extractor precision as "the known-open precision gaps"; precision
  measures 100% on the negative corpus. It now points at the tracker for every
  issue with its status, and names `test/cases/precision/` as the
  false-positive guard to add cases to.
- **README restructured so the two lenses are above the fold**, with a real
  captured-session report as the opening exhibit, a `How accurate is it?` section
  where every figure names the command or file that produced it, and a
  `What it cannot see` section that lists the open defects by id. Both install
  routes — npm and a git clone — are documented, and both carry both lenses.
- **Coverage thresholds now reflect reality and act as a ratchet floor.**
  `.c8rc.json` asked for 97% lines/statements/functions and 86% branches; the
  repo had never met any of them, so `prepublishOnly` blocked every publish.
  `bin/dashboard.js` (30KB of untested local server, caught by the `bin/**`
  glob) joins `bin/bench.js` in `exclude` — on its own it was understating the
  real figure by ~5.5 points — and the thresholds sit just under measured
  (92/92/91/81). The gate now passes on a clean tree, so from here it catches
  regressions instead of failing unconditionally. Raising the floor is tracked
  as P2-7 with the four specific gaps.
- **`install --agent claude-code` now refuses a second registration.** The
  idempotency guard matches an existing orunmila capture hook by script
  BASENAME (`user-prompt-submit.js`, `pre-tool-use.js`, `post-tool-use.js`,
  `stop.js`), not exact command string — so a second install pointing at a
  DIFFERENT copy of orunmila (e.g. `~/.claude/orunmila/...` vs
  `tools/orunmila/...`) is caught. Two live registrations double every
  captured event and double-bump the turn counter (the dual-install
  corruption). Install now refuses with a non-zero exit and prints WHERE the
  existing hook lives, rather than silently adding a duplicate.

### Fixed

- **Three false-green paths in reconciliation**, all found by capturing one
  ordinary session and reading the report rather than trusting the corpus. All
  three made a claim score `verified` when its evidence did not support it —
  the worst direction of error for this tool, because the product is someone
  trusting a green stain.
  - A **compound claim joined by a plain "and" was graded as one unit**, so a
    true half verified a false half: *"I added input validation to login.js and
    wrote a test in login.test.js"* passed on the `login.js` write alone. The
    asymmetry that allowed it — the *ask* side has always split on plain "and";
    only the *claim* side did not. The split is conditional, because splitting
    on every "and" separates *"PR #26"* from *"and shipped it"* and breaks VCS
    provenance: it now fires only when both halves independently pass the
    speech-act gate.
  - A **double-extension basename extracted as its tail**: `login.test.js`
    became the target `test.js`, which every `*.test.js` in a repo shares, so a
    claim about one test file was satisfied by a write to any other. Same class
    as the long-closed P1-2, one level up. `app.config.ts` and `foo.spec.tsx`
    come back whole now too.
  - A **weak target stood in for a named file nothing had touched.** Fixing the
    basename did not fix the verdict: the claim also carried the one-word phrase
    target `test`, which matched `test(` inside the other file's diff, and
    `eventsMentioning` accepted any target of any kind. Weak evidence may now
    corroborate a specific claim; it may never replace it.
- **Trail redaction now scrubs nested touch rows, the `touched` lineage array,
  and `output_path` sidecars.** `redactArtifact` previously redacted
  `touched_by` but left an artifact's nested `touches[]`, its `touched[]`
  array, and every row's `output_path` (an absolute path under
  `~/.orunmila/output/`) raw. The HTML renderer didn't surface those fields so
  the gap was latent; the new `trail --json` serializes them verbatim, which
  would have leaked the OS username / absolute paths into a shareable
  artifact. All three are now path-redacted like every other trail field.

- **Machine-readable JSON emitter (`orunmila json`).** Third sibling of the
  terminal and HTML renderers — same reconciler output, new format.
  schema_version `1.0`. Pure and deterministic: same event log + same options
  → byte-identical JSON, including `generated_at` (derived from the last
  event ts, not wall-clock). Two confidence axes per claim are emitted
  separately — `extraction_confidence` (is this text a claim of this type?)
  and `verdict_confidence` (is the outcome right given correct parse?) —
  because fusing them makes calibration analysis impossible. `claim_type`
  ships `other`-heavy on purpose; building a real classifier is the first
  thing the corpus loop will drive. Reserves a 3-field `label` slot
  (`value`/`source`/`labeled_at`) so an optional labeling pass can land
  later with no schema bump. See [docs/SCHEMA.md](docs/SCHEMA.md).
- **Homeward feedback pipe (`orunmila feedback`).** Writes sanitized
  per-session accuracy cases to a local `.orunmila-feedback/` drop folder.
  Each `cases[i]` entry is a **strict superset of `test/cases/precision/*.json`** —
  the precision corpus the engine already scores against — so contributing
  back is a copy, not a translation. INDEX.md points home with exact
  contribution steps.
- **Corpus ingest (`orunmila feedback-import`).** Walks a drop folder and
  copies `cases[]` entries into `test/cases/precision/` as standalone case
  files. Non-destructive: never overwrites without `--force`; skips and
  reports collisions.
- **Per-field text inclusion (`--include`).** Raw text fields are excluded
  by default — `--include claim_text` opts the claim text in. Reserved
  future opt-ins: `prompt_text`, `diff_hunks`, `command_output_snippets`.
  Sanitization (home-prefix collapse + `.orunmila/redact`) is applied
  per-string-field DURING emit (never post-serialization), on default AND
  opt-in fields. `--include` only gates which raw text fields ENTER the
  pipeline; sanitization always runs on what exits. Keeps "privacy-clean by
  construction" literally true even with `--include claim_text`.
- **`classification_features` breadcrumbs.** When a claim's type can't be
  cleanly resolved, the JSON emitter records the categories, counts, and
  pattern-IDs the extractor already computed (`hedge_count`, `verb_count`,
  `target_kinds`, `pattern_ids: ["claim.assertive_anchor", …]`) — never
  raw substrings from the claim text. This is the privacy guarantee that
  lets the feature signal ship by default without leaking the original
  phrasing when `--include claim_text` is off.
- **Nickname: *The Diviner*.** Adopted across user-facing surfaces —
  README hero, benchmark divinations doc, dashboard intro. Reflects
  Orunmila's role as the Yoruba orisha of wisdom and divination, and the
  tool's role as the one that reads what an agent actually did.
- **Glossary tab in the HTML report.** Every outcome, channel, and metric
  defined in plain English with severity coding, so a first-time viewer
  can self-onboard without leaving the page.
- **3D Graph tab.** Force-directed WebGL view of the session graph with
  hover/click detail, particle-animated edges, and channel/outcome filters.
  Rewritten to use a single-script bundled UMD (no chained loader / no
  context leaks) with a lenient `rendererConfig` for restrictive Chrome
  states.
- **Model personality summaries** in `bench-results/README.md` — one-line
  character reads for every benchmarked model, grounded in the specific
  metric that distinguishes it (ConfIdx, phantom rate, claim volume, etc.).

### Changed

- **Report tab reordered**: stats → copy-paste prompt → findings. The
  prompt is the action; it shouldn't be buried under the findings list.
- **Dashboard default port** is now `3773` (was `3000`). Override with
  `PORT=… node bin/dashboard.js`.
- **"Results" → "Divinations"** in user-facing labels (`bench-results/README.md`,
  main README). Directory paths and code identifiers are unchanged for
  backwards compatibility.

### Fixed

- **3D Graph black-screen / failed-load.** Previous version chained three
  separate `<script>` loads (three.js + OrbitControls + 3d-force-graph),
  with `examples/js/controls/OrbitControls.js` removed in three.js v0.148+,
  so the chain stalled. Loading three.js separately also conflicted with
  the bundled copy inside 3d-force-graph, stacking WebGL contexts until
  Chrome's per-process cap blacked out the canvas. New loader uses a
  single UMD that bundles its own three.js, disposes the previous
  instance on re-render, and falls back to jsdelivr if unpkg fails.

- **Antigravity adapter.** Native support for Google's agent-first IDE —
  `orunmila install --agent antigravity` writes hooks into `.agents/hooks.json`
  (or `~/.gemini/config/hooks.json` with `--global`). Handles the nested
  `toolCall.name` / `toolCall.args` payload and Antigravity's tool names
  (`edit_file`, `view_file`, `run_command`, `grep_search`, `find_by_name`).
- **`orunmila stats` command.** Cross-agent aggregate statistics: reliability
  scores, phantom rates, tool-use profiles, and a side-by-side comparison
  table when multiple agents have been captured.
- **Benchmark runner with full reconciliation.** `bin/bench.js` runs the
  10-task corpus against any agent's CLI with orunmila hooks installed,
  capturing phantoms, phantom verifications, silently dropped asks, wild
  writes, and reliability scores per task — not just pass/fail.
  Supports `--model` for tier comparison (e.g. `--model haiku` vs `--model
  opus`). Results auto-save to `bench-results/` as structured JSON.
  Supports Claude Code and Gemini CLI (`--agent gemini-cli`).

## [0.1.0] — 2026-06-20

First public release. orunmila dye-stains an AI coding agent's session:
it verifies what the agent *claimed* against what it *actually did*, and
renders the result as a colored map of the codebase.

### Added

- **The reconciler (the skeptic).** Reconciles each turn's narrative against
  the event log and stains only the mismatches: `phantom`,
  `phantom_verification`, `silently_dropped`, `undisclosed`, and
  `untracked_write`. Verified claims are stained green.
- **The glove (the complete trail).** The inverse lens on the same event log:
  every read, write, command, and network call is captured and trailed, and
  turn-scoped lineage infers which writes were derived from which reads
  (labelled as a heuristic where the user can see it).
- **Filesystem Sentinel.** An independent on-disk observer that detects writes
  the agent never reported (`untracked_write`), correlated into a turn by a
  time window.
- **Stain-first visual report.** A single self-contained HTML page with
  tabbed Graph / Tree / Timeline / Dashboard views.
- **Claude Code capture hooks** (`install`), with an agent-agnostic registry
  (`src/capture/agents.js`) so new agents are a registry entry, not a fork.
- **`orunmila demo`.** Renders a sample unified report from a scripted session
  with zero setup — the real renderer fed scripted events.
- **Render-time redaction.** Home-prefix collapse on by default, plus an
  opt-in `.orunmila/redact` list, for safely sharing a report.
- Zero runtime dependencies; no network calls by the tool itself; no account
  or API key. Everything stays local in `~/.orunmila/`.

[Unreleased]: https://github.com/RevSheggs/orunmila/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/RevSheggs/orunmila/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/RevSheggs/orunmila/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/RevSheggs/orunmila/compare/v0.2.4...v1.0.0
[0.2.4]: https://github.com/RevSheggs/orunmila/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/RevSheggs/orunmila/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/RevSheggs/orunmila/releases/tag/v0.2.2
