# Contributing to Hecue

Hecue is in the design stage. Useful contributions include a reproducible example, a correction to the documentation or a clearer way to decide whether an outcome was achieved. There is no build or test suite to run yet.

## Share an example

[Search existing issues](https://github.com/minhechen/hecue/issues) first. If the example is new, [open an issue](https://github.com/minhechen/hecue/issues/new) in English. Include the following details.

| Question | Example |
| --- | --- |
| What did the person need? | An original poster suitable for printing. |
| What did the existing check verify? | The download request succeeded and a file appeared. |
| What did the person actually receive? | A small preview with the same filename. |
| How could someone reproduce this? | Open the asset library in a fresh browser, save the visible preview and inspect its dimensions. |
| What evidence would settle the question? | Compare the saved file with the known original. Observe whether a first-time visitor can find it without hints. |

Use synthetic data. State which details you observed directly and which are hypotheses. Mark untested scenarios clearly. Keep sensitive material out of public reports and follow the [security policy](SECURITY.md) if needed.

## Propose a change

For a small documentation fix, open a focused pull request against `main`. Explain the problem and how you checked the result. Check that links resolve on GitHub and that examples do not imply unreleased features are available.

For a new feature, start with the user outcome and an example that should fail. Discuss the scope before committing to a large implementation.

Keep feedback specific and respectful. Challenge a proposed test by explaining what it would miss and how another person could check it.
