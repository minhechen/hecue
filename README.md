# Hecue

Hecue is an AI agent framework for checking whether a change helps people complete a task.

**Project status** · [0.0.1](VERSION) is the first planned version. Hecue is in the design stage. There is no installable package or command-line tool yet.

## What can a passing test miss?

A browser test downloads the original poster from an asset library. A first-time visitor saves the preview instead, sees a file with the right name and sends a low-resolution image to print.

The test shows that a download path works. The visitor's experience raises two more questions. Can someone find that path without instructions? Did they leave with the file they needed?

## How Hecue will evaluate a change

1. **Agree on the outcome.** Define what success looks like, what would count as failure and who can verify it.
2. **Observe the product.** Record the starting behavior and test the change in an isolated workspace. Check the result a user receives.
3. **Review the evidence.** Tie each observation to the exact build. Distinguish an observed failure from a check that still needs someone to perform it.
4. **Verify the improvement.** Repeat the task under the same conditions and report what changed, what regressed and what remains uncertain.

For the poster example, the planned report could confirm that the downloaded bytes match the original while leaving first-time discovery **pending** until someone observes new users.

## Contributing

Have you seen a change pass its tests while a user still got the wrong result? A short, reproducible example can help shape Hecue's first checks. Read the [contribution guide](CONTRIBUTING.md) or [browse open issues](https://github.com/minhechen/hecue/issues).

[Security reporting](SECURITY.md) · [MIT license](LICENSE)
