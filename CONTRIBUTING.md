# Contributing to AI Context Hub

Thanks for helping people find their past conversations. A small bug report, a clearer setup step or a new parser test is a great first contribution. English and Chinese are welcome.

## Run the project

Fork the repository, clone your fork and enter the checkout. Use Node.js 22.13.0 or newer. You can run the tests and demo directly.

```sh
npm test
npm run demo
```

The demo uses synthetic conversations in memory. Stop it with Ctrl+C.

## Choose a change

- **Adapters** live in `src/capture.mjs`. Add a tiny invented transcript to `test/capture.test.mjs` and check what gets included and excluded. See the [capture guide](docs/capture.md).
- **Search and storage** live in `src/store.mjs`. Try repeated prompts, short search terms and non-English text.
- **Interface changes** live in `web/`. Try a narrow screen, keyboard navigation and both languages with the demo.

For a new client or a change to the sync format, [open an issue](https://github.com/minhechen/ai-context-hub/issues/new/choose) to discuss the use case and compatibility.

## Protect private data

Use invented conversations, devices, project names and file paths throughout. Never attach a real transcript, database, token, sync key or log. Use demo data for screenshots. Keep tests isolated from installed AI clients and personal configuration.

## Send a pull request

Keep the change focused. Add a regression test for a fix, update relevant docs and run `npm test`. Review `git diff --cached` before committing. Tell reviewers what changed, how you tested it and whether data crosses a new boundary.
