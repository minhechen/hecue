# Measure first use with independent observers

Use `experience` to compare a specific first-use journey on two trusted static websites. Hecue checks both builds in Chromium and keeps participant observations separate from automatic results. This local study never changes a project task, contacts participants, sends data to a model or approves a release.

## Run a rehearsal first

Prepare an original and a revised copy outside the checkout. Work in a new private directory with approved synthetic data. Use `node tools/cli.ts` in the source checkout or the installed `hecue` executable. The template is a small download example.

```sh
node tools/cli.ts experience template > protocol.json
```

Edit the template to identify your selected HTML entry and every file it needs. Use a short neutral prompt to describe the goal. Include independent [Web checks](../README.md#check-a-website) without width or height fields. The first check is the ordinary journey. Add separate checks for failures, recovery and regressions. All checks must start from the same HTML page. Keep IDs under 44 characters to allow for a viewport suffix. Do not include secrets or identifying data.

Include an action the participant performs to achieve the goal in the first check. A negative pointer probe (`probeClick`), a wait or a reload by itself cannot establish a successful first-use interaction. For example, select an available option and verify the new total before checking that an unavailable option leaves the total unchanged.

For downloads, supply an independent byte expectation, such as a known CSV with all expected rows. If using a frozen source asset, select the same read-only asset on both builds. Test recovery separately with `failFirst: true`, visible error feedback and a retry. The moderator must independently check any additional conditions such as asset identity or decoded dimensions. A matching file name or a text assertion alone cannot verify a downloaded file.

Review the selected files and the code that will run. Once approved, create a new directory for the study.

```sh
node tools/cli.ts experience start ./practice protocol.json ./original ./revised --approve
node tools/cli.ts experience report ./practice
```

Hecue snapshots both inputs and freezes the protocol and assignment order before measuring either build. At least one selected file must differ in content. A permission change alone cannot qualify a pair. Hecue creates two separate local baseline tasks with empty sharing lists. Each check runs at 390 × 844 and 1440 × 900. Both builds must pass the required observations. A failed or incomplete preflight blocks enrollment. Inspect the opaque tasks under `packets/` and the checks in their evidence directories. After any change, keep this study as a diagnostic and create a new one.

To exercise assignment with invented records, keep `mode` set to `rehearsal` and all three reference digests null. Use a new random 64-character lowercase hex token for each synthetic assignment.

```sh
TOKEN=$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))")
node tools/cli.ts experience assign ./practice "$TOKEN" --simulate > practice-form.json
```

The same recording procedure below applies to rehearsals. Use synthetic evidence references only. The results can show simulated rubric outcomes. A complete rehearsal still leaves participant acceptance pending. Never reuse a practice directory, token, record or participant in an actual study.

## Before inviting anyone

1. Have an independent custodian approve the protocol, procedure and data retention plan. Obtain informed consent separately. Never store names, emails, account identifiers, raw consent documents, participant photos or personal files in Hecue.
2. Choose a separate group to calibrate the time limit. Freeze `limitMs` before testing either build. The example uses 60 seconds. Set distinct pseudonymous aliases for the writer, moderator, result verifier and design reviewer.
3. Set `mode` to `participant` in a fresh protocol. Set `calibration`, `positive` and `counterexample` to the lowercase SHA-256 digests of the approved calibration record, positive design reference and design counterexample. Keep the approved materials in independent custody. Execute `start` with a new private destination.
4. Preserve the initial `head` and all later record heads in an independent log. The custodian retains exclusive access to the study directory. Its protocol contains the allocation key. Never give reviewers, participants or the writer the directory or the key.
5. Use the selected snapshot in `packets/PACKET/input/` from the assigned form. Run a trusted local copy in a clean, isolated browser. Do not display filenames, authors, version labels, expected results or the task journal. Check for identifying cues before exposure. Confirm the snapshot matches the recorded build. Use the predeclared data, fonts, locale, zoom and sign-in state. The study CLI records external observation forms. It does not host the participant page, monitor participants or capture their browser activity.

## Observe the first attempt

Recruit ten consenting newcomers. Hecue assigns five to each arm in random order. Use a random enrollment token from the custodian's de-identified consent ledger. Never hash an email or a person's name for a token. The `--consent` flag attests to prior consent, eligibility and no earlier exposure. It cannot establish those facts.

```sh
node tools/cli.ts experience assign ./study "$TOKEN" --consent > session.json
node tools/cli.ts experience form ./study
```

The second command retrieves the open form after an interruption. Record the current session before assigning another. Show only its assigned page, at 390 × 844 in a fresh context. Read the prompt exactly once. Start timing when the page is ready and the prompt ends. Give no hints. Stop at a completion claim, abandonment, product crash or the deadline. If the goal involves a download, ask the participant to identify the actual file. A separate observer verifies the outcome against the frozen requirements.

Fill only the null fields. Keep all bindings intact. Retain independent, redacted evidence outside the study directory. Each proof must bind the study head, slot, anonymous packet and measured result.

| Field | Value |
| --- | --- |
| `firstAction` | `target`, `other` or `none`, classified against the frozen journey. |
| `elapsedMs` | Whole milliseconds through the deadline. For a timeout use the exact limit. |
| `wrongSelections` | Nonnegative integer including any incorrect first action. |
| `assisted` | Boolean. Include requests for help even if the moderator refused. |
| `stop` | `declared`, `abandoned`, `crash`, `timeout`, `recorder-failure` or `unsolicited-hint`. |
| `verification` | Independent verdict of `correct`, `wrong` or `absent` for a declared completion. Otherwise use `not-declared`. |
| `proof` | Unique lowercase SHA-256 digest of the independent session record. |

```sh
node tools/cli.ts experience record ./study session.json ./selected/ledger.csv
```

Supply the file argument only for a declared download with a present file, including an incorrect one. Hecue compares its bytes to the verified narrow download for that build and keeps only its digest in the participant record. A regular file larger than 4 MiB exceeds the expected size and counts as a mistake without reading its contents. Automatic preflight evidence retains the test download and screenshots separately. An incorrect or missing result declared complete counts as a mistake. A verifier's positive answer cannot override a file mismatch. For non-file tasks the verifier must directly check the state or artifact described in the independent rubric.

Crashes, abandonment, help and timeouts count against success. Only recorder failure or an unsolicited hint can exclude a session. Log the disruption and use a fresh replacement on the same arm. Stop at ten valid sessions or twelve total assignments. Exhausted replacements leave incomplete results pending. Record every assignment even after a known failure.

## Review and interpret

After ten valid observations, submit two separate reviews in the randomized order supplied by the tool.

```sh
node tools/cli.ts experience design ./study > first.json
node tools/cli.ts experience record ./study first.json
node tools/cli.ts experience design ./study > second.json
node tools/cli.ts experience record ./study second.json
node tools/cli.ts experience report ./study
```

Before each `record`, have the independent designer inspect that anonymous build at both widths against the approved references. For hierarchy, clarity and layout at each width record a Boolean `accepted`, one concrete redacted `observation` and an `evidence` digest identifying the corresponding screenshot or trace. Verify all six observations and attach the unique `proof` digest of the independent review. Confirm `reviewedBlind` only if blinding held. The second assessment adds `preference` with one of `first`, `second`, `tie`, `neither` or `unable`. Preference cannot change acceptance. Hold the study if the reference, evidence or reviewer independence is disputed.

The final report reveals the original and revised arms only after both reviews. First use requires at least four of five unaided successes and zero mistaken completions. For an improvement the original must fall short, the revision must pass first use and all six design dimensions, and successes must increase or mistakes decrease without either metric worsening. A passing original cannot demonstrate the proposed improvement. These small groups describe the observed sessions only.

Hecue keeps the event count and latest head in a separate `checkpoint.json`. Each read replays the log and checks both values. Losing the last observation cannot silently reopen a completed slot. A missing checkpoint, unfinished update or disagreement blocks the study. Preserve the directory for audit. Never reconstruct a checkpoint from the remaining records or replace a lost session with a new assignment.

The custodian must reconcile the final record against the independent log and artifacts, including consent, authorship, calibration, timestamps, actual browser identity, exclusions and conflicts. Local digests support replay and drift detection. They cannot authenticate people, establish that an external statement is true, detect coordinated replacement of the log and checkpoint or turn a narrow viewport into physical-device evidence. Protect all copies and remove them under the approved retention plan.
