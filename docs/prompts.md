# Artёmio prompts

## Editing a built-in prompt

To edit the **Coding interview** mode, open [coding.md](../src/prompts/modes/coding.md). Artёmio includes the entire file in the request it sends to the model. Write only the instructions, without a metadata header. When reading the file, Artёmio converts CRLF line endings to LF and removes one trailing newline. Keep placeholders such as `{{appName}}` intact.

1. Edit the English text. Run `npm run prompts:check` to see which translations are out of date.
2. Run `npm run prompts:sync` to translate the changes once. To translate changes whenever you save a file, run `npm run prompts:watch` in a separate terminal. Press Ctrl+C to stop watching.
3. Review the changes in [ru.json](../src/prompts/locales/ru.json) and edit the `text` field as needed. Run `npm run prompts:check` and `node --test tests/prompt-catalog.test.cjs` again. Restart the app to reload the catalog.

Automatic translation requires a configured Codex CLI. The `sync` and `watch` commands use the model you selected in Codex, which may run in the cloud. They send only the keys and English text of built-in prompts with missing or outdated translations. Codex uses a separate temporary session for each language. Requests exclude your Artёmio history, custom modes and documents. If all translations are up to date, the commands skip Codex entirely.

### Adding a translation without a model

Save the translation as a separate UTF-8 Markdown file. For example, run the following commands for **Coding interview**.

```sh
npm run prompts:apply -- ru modes/coding ./coding.ru.md
npm run prompts:check
```

The `prompts:apply` command checks the template placeholders, computes the SHA-256 hash of the English source and updates only the specified key. Make sure the translation matches the current source. If Codex is unavailable or returns invalid data, the file for that language stays unchanged. After resolving the issue, rerun `npm run prompts:sync` or add the translation manually.

The app uses the translations bundled with it. Catalog checks, CI and builds never invoke the model.

## Catalog structure

| Path | Contents |
| --- | --- |
| [catalog.json](../src/prompts/catalog.json) | Mode IDs, order and names, actions, quick reply order and the list of system prompts to translate |
| [modes](../src/prompts/modes) | English instructions for 18 modes. The 19th mode, Plain, still works independently |
| [system](../src/prompts/system) | Shared instructions, screenshot transcription, notes, reply settings, math, diagrams and provider-specific rules |
| [actions](../src/prompts/actions) | Built-in actions and quick replies. Identical prompts share a single source |
| [locales](../src/prompts/locales) | The translated text and SHA-256 hash of the source Markdown for each translatable key |
| [legacy-defaults.json](../src/prompts/legacy-defaults.json) | Fingerprints of previous defaults used to load history files without a version number. Leave these intact during routine prompt edits |

The interface language determines which default prompts the app uses. You can set the reply language separately. Artёmio also uses the selected reply language for notes. As before, translations cover 18 modes, four shared prompts and nine quick replies. Internal commands and formatting rules previously sent in English remain in English. A single request can contain both languages.

Each translation is tied to the SHA-256 hash of its source text. The catalog as a whole has a version based on its contents. If a translation is missing or out of date, the app falls back to English. CI and npm builds fail if any translation keys are missing, outdated or unexpected. During sync, the tool checks the template placeholders and writes the entire language file to a temporary file before replacing the original. Developers review the translation for accuracy.

To add a language, register it as an interface language in [locales.js](../src/shared/locales.js), then run `npm run prompts:sync -- de`, replacing `de` with the language code you want. Review the new dictionary. When you change the instructions for an existing mode, keep its ID. The order of quick replies determines which keyboard shortcuts and attachments correspond to each reply.

## How Artёmio saves custom prompts

When Artёmio saves your history, it writes a `promptProfile` object to `history.json`. This object contains the format version, the catalog version and any changes to shared settings. For each built-in mode, Artёmio saves its ID and an `overrides` object. You can override `name`, `instructions` and `notesTemplate` independently. An omitted field inherits the current default. If you explicitly save empty instructions for a mode, they stay empty. Clearing a shared prompt restores its default.

For example, if you edit only the instructions for **Coding interview**, future updates to its notes template apply automatically. Your instructions stay in the language you wrote them in. Resetting a built-in mode restores its default name, instructions and notes template. A duplicate gets its own ID and stores its text independently of the original mode. Artёmio still saves custom quick replies in settings by keyboard shortcut number.

Artёmio reads older profiles without writing to disk. It converts them to the new format on the next regular save, preserving any text that differs from known defaults. In the old format, there is no reliable way to tell whether you manually entered text that exactly matches a previous default. In the new format, an explicit override stays in effect even if a new default matches it exactly.

If you plan to roll back to an older version, back up the original `history.json` first. Older versions of the app cannot read the new overrides. The current version will not overwrite a history file from a newer version it does not recognize.
