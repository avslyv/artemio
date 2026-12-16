# Contributing to Artёmio

**Bug reports and feature requests are welcome.** External patches, including code submitted in issues, are not currently accepted. You can still fork and modify the project under the [AGPL](LICENSE).

## Open an issue

1. Search for an existing report. Describe what you expected and what happened. For a feature request, explain the problem and how the change would help.
2. For a bug, include the Artёmio version, operating system, relevant provider or local model and minimal reproduction steps. Use fictional examples.
3. Remove account details, credentials, personal file paths, screenshots with private content, meeting audio and transcripts. Do not post contracts or personal documents. Follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Working on a fork

Use the Node.js version specified in [package.json](package.json). Run `npm ci`, `npm run prompts:check` and `npm test`. For native changes, run `make lint-swift test-native` on macOS or `make lint-windows` for the Windows helper. Keep both READMEs in sync for user-visible changes. Preserve the [third-party notices](THIRD_PARTY_NOTICES.md).
