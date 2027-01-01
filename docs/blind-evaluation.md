# Run a local blind comparison

The question is whether the delivered project passes an independently prepared test that neither planning nor editing could see. A separate evaluator supplies the test, negative and positive controls, and observations. Hecue freezes identities, shuffles source copies, validates observations and records a verdict. All files stay local. No command in this workflow invokes a model or launches the evaluator.

## Freeze the test

Use one private directory per task. Agree on the goal, the number of cases, an upstream build expected to fail, a correct control and a broken control before starting. Fix the set of tasks, call budget, stopping rule, exclusions and any allowed diagnostic rerun. Retain a separate record of the original denominator. Require a passing correct control and rejection of the broken control before using the evaluator.

Prepare a trusted source tree containing exactly the selected files and permissions. Exclude Git metadata, hidden tests, generated files and credentials. Save the exact task request as UTF-8. Hecue removes one optional terminal newline. Keep the request and observer manifest outside the source. The independent evaluator should bind the observer, stimuli, case IDs, expected results, control measurements and execution environment in its own immutable manifest.

```sh
node tools/cli.ts blind seal ./study ./original ./goal.txt ./private/observer.json 20 --approve
```

Save the returned commitment in a log outside the study. The last number is the required check count. The seal is the SHA-256 of the exact observer manifest bytes. Keep that file, the goal and the source in place. Have the evaluator independently verify all files listed in its manifest before scoring. Only the selected public task input and request enter the development workflow. Never include the study or observer directories.

## Prepare the anonymous copies

Run the task separately under its agreed budget. Use the directory containing the [local delivery receipt](../README.md#complete-a-fresh-task-without-intervention).

```sh
node tools/cli.ts blind pack ./study ./draft-run/delivery --approve
```

Hecue verifies the bundle, replay evidence, restored tree, request and original identity. It requires a changed, passing project. A stopped task, missing receipt or unchanged build has no eligible repair. In that case preserve the incident and run the following command for that task instead.

```sh
node tools/cli.ts blind pack ./study --missing --approve
```

Give a separate scorer only copies of `packets/ID/` in the returned order. Keep `private.json`, the task journal, timestamps of development and model outputs away from the scorer. Review identifying cues in the content. A recognizable upstream source may still disclose the condition. Never give the writer access to any private test, score or observation.

## Score and lock

Use a trusted, isolated observer on each anonymous copy. Retain all raw measurements, screenshots, tool failures and their digests. Use the same cases and environment every time. The scorer or its adapter writes a single JSON file at `scores/ID.json` for each packet. The following example shows two entries. A study sealed with 20 requires all 20.

```json
{
  "build": "<packet manifest>",
  "seal": "<observer manifest SHA-256>",
  "checks": [
    { "id": "empty-list", "pass": true },
    { "id": "reopen", "pass": false }
  ]
}
```

Compute `build` on the actual copy before and after observation. Use the exported `manifest` function in [workspace.ts](../tools/host/workspace.ts) from a source checkout. It hashes the UTF-8 JSON array of file records in sorted, depth-first order. Each record contains `path` (relative, forward slashes), `mode` (permission bits) and `sha256` (raw bytes), in that order. Files must be independent regular files. A missing result or observer crash is inconclusive and must be retained. Never infer a pass from the process exit code.

```sh
node tools/cli.ts blind lock ./study
```

Lock once. Save the commitment externally before revealing conditions. For multiple tasks, lock the entire cohort first. The lock checks packet identities, counts, unique case IDs, Boolean findings and matching case sets. It covers all score file bytes. It cannot establish that the observer is honest, that the submitted IDs implement the intended rubric, or that anyone stayed blind. Keep those checks under independent custody.

Preserve both `checkpoint.json` and `lock.json`. A new study reserves its single scoring attempt before writing the final lock. If a write is interrupted, either record disappears or the two disagree, stop and retain the directory for independent review. Earlier studies with a single lock remain readable. Compare their original commitments against the independently stored copies. Local records alone cannot detect a complete rollback.

```sh
node tools/cli.ts blind report ./study
```

A revised build must pass every case and the original must fail at least one. Two passing builds are inconclusive for a repair. Any failed revised case is a rejection. A missing delivery stays missing. Keep failures and unresolved trials in the denominator. Run later diagnostics under new identities with the original record intact. Never use a diagnostic pass to replace a first attempt.

A verified automatic result covers only the selected task and checks. It cannot grant release approval or replace [first-use research](experience-study.md).
