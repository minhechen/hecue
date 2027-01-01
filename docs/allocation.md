# Limit model work before dispatch

Use an allocation to put a ceiling on the **internal cost assigned to a task**. Set fixed charges per CLI launch for the writer and independent reviewer. These amounts come from your own accounting policy. The example uses invented values. Do not use them as a quotation.

The Codex integration cannot enforce the amount a provider will bill. A launch can make multiple requests. If your task requires a provider spending cap, use `--hard-limit-micros N`. Hecue refuses that approval on current hosts, even for zero. Stay with offline checks until an enforceable payment limit is available. A token stop or an allocation does not satisfy this requirement.

## Preview a budget without sending data

Save this example as `allocation.json` outside the project being measured. One USD micro is one millionth of a dollar. Use whole numbers within the safe integer range. The limit and overhead may be zero. Both per-launch rates must be positive.

```json
{
  "currency": "USD",
  "limitMicros": 100000,
  "overheadMicros": 10000,
  "writerMicros": 60000,
  "reviewerMicros": 30000
}
```

Use the installed executable below or replace it with `node tools/cli.ts` in the source checkout. A fresh task ID is required.

```sh
./node_modules/.bin/hecue plan settings budget-example codex 2 --allocation allocation.json --stop-tokens 8000
./node_modules/.bin/hecue dispatch budget-example
./node_modules/.bin/hecue show budget-example
```

The preview earmarks 10,000 for overhead and leaves 90,000. The example allows at most two model launches. Only one writer launch fits the allocation. Planning this example neither approves a launch nor contacts a provider.

## How the limit works

- Use the same options after the call count in a managed `task`, `project` or `plan`. The validated rates become part of the plan. Changing the input file, restarting, revising the task or changing the call count cannot replenish funds.
- The baseline requires no model launch. Design and edits use the writer rate. Checking for omissions uses the independent reviewer rate when configured and the writer rate otherwise. An independent assessment uses the reviewer rate.
- Design must leave room for the omissions check. A repair requiring independent assessment must leave room for that assessment. Extra reviews and corrected proposals consume their own allocations. The scheduler stops with `allocation-limit` when the next operation cannot fit.
- The journal records a reservation before launch. Failed edits and interrupted invocations count. Only a confirmed non-launch releases its reservation. Unknown usage blocks subsequent launches even if the allocation has room. A late receipt settles the same charge once.
- Inspect `meter.allocation` in `inspect` or `usage.allocation` in `dispatch`. The balance covers this task only. A token stop applies between launches. Time limits, approval, evidence and call limits still apply.

For an internal budget shared by a fixed batch, assign each task a separate envelope before starting. Keep the sum within the approved batch amount and include every operator and retry. Hecue does not coordinate a shared account across machines. Use [cost reconciliation](cost.md) to compare the actual fees and total cost per successful delivery with the frozen limits.
