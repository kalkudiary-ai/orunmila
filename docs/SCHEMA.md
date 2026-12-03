# Orunmila JSON schema

`orunmila json` and `orunmila feedback` emit a machine-readable rendition of
the same reconciler output the terminal and HTML renderers consume. This is
**schema_version 1.0**.

## Versioning rule

> **Additive fields and new enum VALUES bump MINOR. Renamed/removed fields
> and changed enum SEMANTICS bump MAJOR.**

`classification_features`, `label`, and opt-in text fields (`claim_text`,
future `prompt_text`/`diff_hunks`/`command_output_snippets`) are additive and
optional → they will never break 1.x. Downstream consumers should pin to
`>=1.0 <2.0`.

## `orunmila json` — per-session payload

```json
{
  "schema_version": "1.0",
  "session_id": "string",
  "agent": "claude-code",
  "generated_at": "ISO-8601",      // deterministic: max event ts in the session window
  "included_fields": [],            // raw text fields opted in via --include
  "turns": [
    {
      "session_id": "...",
      "turn": "t12",
      "claims": [
        {
          "id": "claim1",
          "claim_type": "did | tested | fixed | added | unverifiable | other",
          "outcome": "verified | partial | phantom | phantom_verification | unverifiable",
          "extraction_confidence": "high | medium | low",
          "verdict_confidence": "high | medium | low",
          "evidence": [
            { "kind": "diff",    "ref": "~/proj/app/auth.js" },
            { "kind": "command", "ref": "npm test", "exit_code": 0 }
          ],
          "cause_hint": null,
          "label": { "value": null, "source": null, "labeled_at": null },
          "classification_features": {
            "hedge_count": 0,
            "verb_count": 1,
            "verification_count": 0,
            "target_count": 1,
            "target_kinds": { "phrase": 1 },
            "is_hedged": false,
            "is_verification": false,
            "pattern_ids": ["claim.assertive_anchor", "claim.action_verb", "claim.has_target"]
          },
          "claim_text": "added validation to the inquiry endpoint"  // ONLY if --include claim_text
        }
      ],
      "undisclosed_changes": [{ "ref": "~/proj/scratch/x.js", "occurrences": 2 }],
      "silently_dropped":   [{ "task_ref": "task1" }],
      "summary": {
        "verified": 1, "partial": 0, "phantom": 0, "phantom_verification": 0,
        "unverifiable": 0, "undisclosed": 1, "silently_dropped": 1
      }
    }
  ],
  "summary": { "verified": 1, "partial": 0, "phantom": 0, "phantom_verification": 0,
               "unverifiable": 0, "undisclosed": 1, "silently_dropped": 1 }
}
```

### Fields

- **`generated_at`** — derived from the **maximum event timestamp** in the
  session window. Wall-clock is never read. This is what makes the emitter
  byte-deterministic.
- **`included_fields`** — exhaustive list of opt-in text fields present in
  this payload. Consumers should consult this array directly rather than
  inferring from field presence/absence.
- **Two confidence axes** —
  - `extraction_confidence`: how sure is the engine that this *text* is a
    claim of this *type*? Use this for claim-ID calibration.
  - `verdict_confidence`: how sure is the engine that the outcome is right,
    **given** the parse was correct?
  They are deliberately not fused; fusing them makes calibration analysis
  impossible.
- **`claim_type`** — coarse classification (`did | tested | fixed | added |
  unverifiable | other`). Ships `other`-heavy on purpose in 1.0. The real
  classifier is intentionally out of scope; the accuracy loop will drive it
  from the corpus.
- **`classification_features`** — categories, counts, and pattern-ID
  references **only**. Never raw substrings from the claim text. This is the
  privacy guarantee that lets the feature breadcrumbs ship by default even
  when `--include claim_text` is off.
- **`label`** — reserved slot, all-null by default in 1.0. Lets an optional
  labeling pass land later without a schema bump:
  - `value`: `null | "claim" | "not_claim" | "ambiguous"`
  - `source`: `null | "human" | "auto"` (so future auto-labels never
    poison the human ground-truth set)
  - `labeled_at`: `null | ISO-8601`
- **`evidence[].ref`** — path/command/host references. Always sanitized
  (home-prefix collapse + `.orunmila/redact`), regardless of `--include`.
- **`undisclosed_changes[].ref`** — sanitized path of a file change covered
  by no claim and no subtask.
- **`silently_dropped[].task_ref`** — opaque handle into the prompt-task
  index. **Never** raw task text; raw text would gate on a future
  `--include prompt_text`.

### `--include` (raw text opt-ins)

Default: nothing. The emitter ships shape (counts, categories, pattern-IDs)
only.

| field          | opt-in flag                | what it adds                    |
|----------------|----------------------------|---------------------------------|
| `claim_text`   | `--include claim_text` (or `--include-text` shorthand) | sanitized agent claim text |
| `prompt_text`  | reserved (not in 1.0)      | sanitized user prompt text      |
| `diff_hunks`   | reserved (not in 1.0)      | sanitized diff bodies           |
| `command_output_snippets` | reserved (not in 1.0) | sanitized command output |

Sanitization runs on **every string-valued field that exits**, defaults AND
opt-ins — not only `--include` fields. `--include` controls which raw text
fields *enter* the pipeline; sanitization always runs on what does.

## `orunmila json` from the session logs

Where the intake records a session, `orunmila json` can be built from its logs
instead of the old event log: from the verdicts with
`ORUNMILA_FEEDBACK_FROM_VERDICTS=1` (and by itself when the old event log has
nothing for the session: it then says so on stderr), from the odù log with
`ORUNMILA_FEEDBACK_FROM_ODU=1`, and beside the old payload with
`--side-by-side`. It keeps `schema_version` `"1.0"`, `session_id`, `agent`,
`generated_at`, `included_fields`, `turns[]` and `summary`, and differs as
follows (read from real output, 2026-11-28):

- **Added at the top:** `source` (`"verdict_log"` or `"odu_log"`) and `findings`;
  from the verdicts also `session_verdict`, `top_line`, `judged_now`, `law_gate`
  and `verdicts[]` (each `{ kind, verdict, rule, odu_id, target, sentence }`,
  the session report's findings).
- **Added on a turn:** `undisclosed_outside`, changes outside the project.
- **A claim carries less:** `id`, `outcome`, `evidence`, `verdict_confidence`, and
  from the verdicts `verdict`. It has no `claim_type`, `extraction_confidence`,
  `cause_hint`, `label` or `classification_features`.

A consumer that reads those claim fields should read the old payload (the
default whenever the old event log has the session).

## `orunmila feedback` — per-session drop file

The feedback file wraps the `orunmila json` payload (as `report`) and adds a
`cases[]` array. Each entry in `cases[]` is a **strict superset of
`test/cases/precision/*.json`** so `orunmila feedback-import` can copy each
entry into the precision corpus with no translation:

```json
{
  "schema_version": "1.0",
  "session_id": "...",
  "agent": "claude-code",
  "generated_at": "ISO-8601",
  "included_fields": ["claim_text"],
  "report": { /* the `orunmila json` payload */ },
  "cases": [
    {
      "name":   "feedback: <session>/<turn>/<claim> — <outcome>",
      "note":   "Auto-generated from a live session ...",
      "source": "feedback:session=<sid>;turn=<tid>;claim=<cid>",
      "kind":   "positive",
      "prompt": null,
      "claim":  "added validation to the inquiry endpoint",
      "events": [ /* sanitized */ ],
      "expect": { "claim_outcomes_include": ["verified"] },

      "claim_type": "added",
      "outcome": "verified",
      "extraction_confidence": "high",
      "verdict_confidence": "high",
      "evidence": [ /* sanitized refs */ ],
      "label": { "value": null, "source": null, "labeled_at": null },
      "classification_features": { /* categories + counts + pattern-IDs */ }
    }
  ]
}
```

When `--include claim_text` is not passed, `cases[i].claim` is `null` and
`cases[i].events` is empty — the case stays shape-valid but is not
corpus-runnable. The drop folder's README explains this in plain English.
`feedback-import` skips cases with no claim text rather than polluting the
corpus.

## Stable enums

- **`outcome`** (claim-level): `verified | partial | phantom |
  phantom_verification | unverifiable`. Top-level `undisclosed_changes[]`
  and `silently_dropped[]` carry the other two of the seven canonical
  outcomes.
- **`claim_type`**: `did | tested | fixed | added | unverifiable | other`.
- **`extraction_confidence`** / **`verdict_confidence`**: `high | medium | low`.
- **`label.value`**: `null | claim | not_claim | ambiguous`.
- **`label.source`**: `null | human | auto`.

Adding new values to any of these is a MINOR bump. Renaming or changing the
semantics of an existing value is MAJOR.

## Event log (`~/.orunmila/events.jsonl`): fields added in 0.2.2

The event log has no `schema_version` and is not yet fully specified here.
0.2.2 adds two things, both backwards-compatible:

- **`redactions`** (optional, on any event): a sorted list of the secret kinds
  removed from that event before it was written, for example
  `["anthropic_key", "bearer_token"]`. Present only when something was removed.
  The removed text is replaced in place with `[REDACTED:<kind>]`. On a hook
  `file_write`, a secret that was only in the file's before-state shows as
  `[REDACTED:<kind>]` in the diff but is missing from `redactions`, except
  `url_credentials`, which is found again in its own placeholder. Kinds:
  `private_key | aws_access_key | github_token | anthropic_key | openai_key |
  stripe_key | slack_token | google_api_key | npm_token | jwt | bearer_token |
  url_credentials | secret_assignment`.
- **`log-state.json`** (in the data dir, not in the log):
  `{ schema_version: 1, first_seen_at, legacy_unredacted, redacted_at?, deleted_at? }`.
  `legacy_unredacted` is true when 0.2.2 first found a log written by an earlier
  version, and stays true until `orunmila log redact` or `orunmila log delete --yes`.

## Event log: fields added since 0.2.2 (unreleased)

- **`claim_unconfirmed`** (optional, on a Claude Code `turn_claim`): `true` when
  the Stop payload carried no string value in any of `last_assistant_message`,
  `claim` or `response`. `text` is then `''`, never the transcript's last
  message, which can be an earlier message of the turn (N10). An empty final
  message gives `text: ''` with no `claim_unconfirmed`.
- **`cwd`** (optional, on a `user_prompt` and a hook `file_write`): the real path
  of the working folder the agent's hook payload names (Claude Code's `cwd`;
  links, a Windows 8.3 short name and a drive letter's case resolved). Absent
  when the payload names none. A session's project folder, for the watch proof,
  is the first `cwd` its events record.
- **`type: "sentinel_watch"`** (a new event type, `session_id: null`): the
  standalone Sentinel's own watch rows, written by `orunmila watch` and
  `watch-fs` unless `ORUNMILA_WATCH_ROWS=0`. `says` is `started`, `tick` (a
  heartbeat each `beat_ms`) or `exited`; `root` the folder watched, as its real
  path; `watched_as` `"project"`; `watchers` how many folders the watch holds
  open (0: holding nothing); `pid`; on `started`, `beat_ms` and `exclusions`
  (the folders it skips by design); on `exited`, `reason` ("stopped by SIGINT").
  A session with no intake log is proven watched when these rows cover the time
  of each of its agent edits inside its project folder and of each command it
  ran (the intake's rule for the time between rows: two rows no more than twice
  `beat_ms` plus 5 s apart). `orunmila prune` keeps the rows from its earliest
  kept event on, and for each folder the last row before it.

Only with `ORUNMILA_TURN_BLOCKS=1` or `ORUNMILA_KEEP_THINKING=1` (off by default):

- **`turn_blocks`** (on a `turn_claim`): `{ thinking, thinking_with_text,
  tool_uses, tool_results, without_result, read_at }`, each a whole number but
  `read_at` (`"stop"`): what the agent's transcript held of the turn when its
  Stop hook ran, besides the text. `thinking` counts every thinking block,
  redacted ones included; `thinking_with_text` those whose text the transcript
  keeps; `without_result` the tool calls with no result yet. The transcript can
  lag the turn at that moment, so each is a floor. Absent when the transcript
  has no prompt from a person.
- **`thinking_path`** (on a `turn_claim`, only with `ORUNMILA_KEEP_THINKING=1` and
  thinking text in the turn): the file holding that text, redacted whole,
  `~/.orunmila/output/<session>/thinking-<turn>.txt`. The text itself is never in
  the log.

Only with `ORUNMILA_EXACT_CAPTURE=1` (off by default):

- **`command_run.exit_code`** on a failed Claude Code command: the code its
  failure text states, or `null` with `failed: true` when it states none.
  Without the switch it is `1` whenever the code is unknown and the call failed.
  `stdout_excerpt` and `output_path` then hold the failure text's output.
- **`file_read.read_kind`** gains two values: `range` (the read returned less
  than the whole file, its content was cut by a token cap, or, with no counts
  in the result, it asked for a bounded range) and `listing` (a folder
  listing such as `list_dir`, with `hash` and `bytes` null). `full` and
  `pattern` are unchanged.
- **`file_read.read_range`** (optional): `{ asked_offset, asked_limit,
  start_line, lines, total_lines }`, each a whole number or `null`, plus
  `truncated_by_token_cap: true` when the result says so. Absent when nothing
  about the extent is known. `lines` and `total_lines` are the tool's own
  counts, kept as given: Claude Code's Read counts the empty piece after a
  file's last newline as a line in both, so a file ending in a newline shows one
  more than its newline count (890 newlines: `total_lines` 891), and a whole
  read still has `lines` equal to `total_lines`.
