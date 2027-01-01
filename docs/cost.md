# Reconcile cost per successful delivery

Use `hecue cost` to compare a batch of task journals with external payment records and an acceptance register. The command reads local evidence and prints JSON. It does not start work, call a provider, change a verdict or authorize publication.

## Prepare the batch

Before running the tasks, record the complete assignment list, deadline, spending ceiling and accounting rules outside the task directory. Include failed, interrupted and undelivered assignments. Freeze how to allocate shared fees and the cost of required human work. Keep separate batches for different workflows and for later diagnostic reruns.

At the deadline, stop work and use the same task home or a private snapshot of it. Generate a template for every assignment in the batch. Replace these example IDs with your own. In a source checkout use `node tools/cli.ts` in place of `hecue`.

```sh
umask 077
hecue cost template order-a order-b > costs.json
hecue inspect order-a
hecue inspect order-b
```

Keep the template and payment records private. Compare the task IDs against the independent assignment list. Hecue can detect missing launches inside a listed journal. It cannot identify an omitted journal, verify an external invoice or attest to the independence of a reviewer. An assignment that has no usable journal requires separate reconciliation before relying on the batch.

## Fill in the template

Use nonnegative whole USD micros. One dollar is 1,000,000 micros. Leave an unknown amount as `null`. Enter `0` only for a confirmed zero cost.

| Field | Source |
| --- | --- |
| `maxPerSuccessMicros` | The inclusive ceiling agreed before the evaluation. |
| `taskId`, `digest` | Generated from the task journal. Regenerate the template and reconcile it again if the journal changes. |
| `acceptedBuildId` | Leave null unless an external reviewer accepted this exact build by the deadline. Copy the full build ID from the independent record and compare it with the last build in `inspect`. Only a finished project with intact passing evidence qualifies. A passing local check alone leaves this field null. |
| `launches[].feeMicros` | The provider cost assigned to the indicated attempt, including planning, retries and review. Keep each generated attempt ID exactly once. An interrupted call still counts. Only a proven non-launch is omitted. The offline writer has a zero provider fee. |
| `computeMicros` | Attributable machine cost, including local inference and verification. |
| `humanMicros` | Cost of required human work, including assistance and rework. |
| `directMicros` | Other direct fees allocated to this task. Count each cost only once. |

An [internal task allocation](allocation.md) reserves funds at fixed rates before dispatch. Never copy those rates into the fee fields as proof of an actual charge. The report compares each task's observed cost, including overhead, to its original allocation when present. It also checks the separate batch ceiling. A token threshold, a subscription login and a complete usage ledger cannot establish the provider bill.

## Read the decision

```sh
hecue cost costs.json
hecue cost costs.json --check > cost-report.json
```

For a valid file the default command exits 0 even when the decision is pending or failed. With `--check`, exit 0 requires a pass. Exit 2 retains the JSON report for a failed or pending decision. Invalid files, duplicate tasks, mismatched attempts, stale journals and unsupported acceptance claims exit 1.

- `known` and `knownMicros` show only supplied subtotals. Missing amounts, active operations and unresolved usage keep `totalMicros` null.
- `perSuccessMicros` divides the complete cost of **all** assignments by the externally accepted count, rounded up once. With zero accepted builds it stays null. For example, 21 micros across three tasks with two successes costs 11 micros per success. A ceiling of 10 fails.
- `overBudgetRows` identifies tasks by their one-based position in the input. A known subtotal above a task allocation fails even when other charges remain unknown. Otherwise an incomplete total, absent ceiling or zero successes leaves the decision pending.
- Keep the exact file with its report. `manifestSha256` identifies the input bytes. This retrospective check cannot enforce a live provider spending cap. A mandatory hard monetary cap still blocks dispatch on unsupported hosts.

One report accepts 1–128 journals and a regular JSON file up to 512 KiB. Split unrelated batches before collecting data. Never omit a failed task to reach a passing decision.
