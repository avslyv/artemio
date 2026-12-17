<p align="center">
  <a href="https://avslyv.github.io/getartemio/"><img src="docs/media/banner-en.png" width="100%" alt="Already paying for Codex or Claude Code? Get live AI help in meetings and interviews with no extra fee for Artёmio."></a>
</p>
<p align="center">
  <img src="assets/artemio.png" width="108" height="108" alt="Artёmio logo">
</p>
<h1 align="center">Artёmio</h1>
<p align="center">
  <a href="https://github.com/avslyv/artemio/releases/latest"><img src="https://flat.badgen.net/github/release/avslyv/artemio/latest?color=3781f7" alt="Latest release"></a>
  <a href="https://github.com/avslyv/artemio/releases"><img src="https://flat.badgen.net/github/assets-dl/avslyv/artemio/total?label=downloads&amp;color=ec7030" alt="Release asset downloads"></a>
  <a href="https://github.com/avslyv/artemio/actions?query=workflow%3ATests+branch%3Amain"><img src="https://flat.badgen.net/badge/CI/tests/2da44e?icon=github" alt="CI tests on main"></a>
  <a href="#licensing"><img src="docs/badges/agpl.svg" alt="Artёmio · AGPL-3.0-only"></a>
  <a href="#quick-start"><img src="docs/badges/platforms.svg" alt="Supported platforms · macOS, Windows, Linux"></a>
  <a href="https://www.electronjs.org/"><img src="docs/badges/built-with-electron.svg" alt="Built with Electron 45"></a><br>
  <a href="https://github.com/avslyv/artemio"><img src="https://flat.badgen.net/github/stars/avslyv/artemio?icon=github&amp;color=d8b800" alt="GitHub stars"></a>
  <a href="https://github.com/avslyv/artemio/issues"><img src="https://flat.badgen.net/badge/discussions/ask%20or%20share/8957e5?icon=github" alt="Ask a question or share an idea in GitHub Issues"></a>
</p>
<p align="center">
  <strong>An open-source AI assistant for your screen, conversations, and documents.</strong><br>
  Get real-time transcription and answers based on your screenshots, code, and project files.<br>
  Works with Codex, Claude&nbsp;Code, and local&nbsp;models.
</p>
<p align="center">
  <strong><a href="https://avslyv.github.io/getartemio/">Website</a></strong> ·
  <strong><a href="https://github.com/avslyv/artemio/releases/latest">Download</a></strong> ·
  <strong><a href="https://avslyv.github.io/getartemio/guide/">Docs</a></strong> ·
  <strong><a href="https://avslyv.github.io/getartemio/#start">Guides</a></strong> ·
  <strong><a href="https://github.com/avslyv/artemio/releases">Changelog</a></strong> ·
  <strong><a href="https://github.com/avslyv/artemio/issues/new">Report a bug</a></strong><br>
  <strong>English</strong> · <a href="README.ru.md" lang="ru">Русский</a>
</p>

**“How does that work in our project?”** Ask out loud or type your question. Artёmio draws on the conversation, your project materials, and any screenshot you share. The answer appears right over your editor or meeting window.

<img src="docs/icons/chat.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;**Pick up where you left off.** Select the Codex or Claude Code account you already use in the CLI and continue an existing chat. Your plan’s usage limits still apply.

<img src="docs/icons/project.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;**Connect your project.** Add one or more project folders to a Codex chat and ask the AI to walk you through a module. Click **Live** to talk it over.

<img src="docs/icons/models.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;**Choose where your AI runs.** Run a model on your computer with **Ollama** or **LM Studio**, or [connect your own OpenAI-compatible API](#connect-models).

<img src="docs/icons/settings.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;**Make Artёmio your own.** Create a code review mode, customize your standup notes, or build your own version from the [source code](src/).

<p align="center">
  <strong><a href="#quick-start">Quick start</a></strong> · <a href="#demos">Watch demos</a> · <a href="#connect-models">Connect a model</a> · <a href="#how-it-compares">Compare alternatives</a><br>
  <a href="#languages">Languages</a> · <a href="#controls">Shortcuts</a> · <a href="#limits">Limits</a> · <a href="#tech-stack">Tech stack</a> · <a href="#development-and-tests">Development</a>
</p>

## Where Artёmio can help

- **At standup.** “What does our notification module do if the email service times out?” Artёmio finds the retry logic in your code and explains how many attempts the module makes and how long it waits between them.
- **During an interview.** “How would you make 100 async requests in Python with at most five in flight at a time?” Artёmio shows you how to limit concurrency with `asyncio.Semaphore(5)` and explains when the sixth request can start.
- **In everyday life.** “Where did we leave off with the bot yesterday? I’ve got half an hour. What can we finish?” Open your existing Codex project chat in Artёmio and click **Live** to talk it through. The AI picks up the conversation from your recent messages and replies out loud.

## How Artёmio helps during a technical interview

The interviewer shares code on screen and explains the problem out loud. During a session, [one keyboard shortcut](#controls) sends both the screenshot and a transcript of the question to the chat.

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="docs/media/interview-coding.webp" alt="A Python loop that keeps track of two consecutive Fibonacci numbers">
      <p><strong>Coding&nbsp;from&nbsp;a&nbsp;screenshot</strong></p>
      <p>“Can we compute Fibonacci numbers without recursion?”</p>
      <p>Artёmio walks you through an O(n) loop and explains why you only need to keep track of two consecutive numbers.</p>
    </td>
    <td width="33%" valign="top">
      <img src="docs/media/interview-materials.webp" alt="A résumé, Checkout API notes, and load test results">
      <p><strong>Examples&nbsp;from&nbsp;your&nbsp;work</strong></p>
      <p>“How did you speed up checkout?”</p>
      <p>Artёmio uses your résumé to identify which part of the API you owned, then finds the before-and-after response times in your knowledge base.</p>
    </td>
    <td width="33%" valign="top">
      <img src="docs/media/interview-architecture.webp" alt="Chat diagram highlighting the path from the Chat API to Postgres when the recipient is offline">
      <p><strong>System&nbsp;design&nbsp;diagrams</strong></p>
      <p>“How do we deliver a message if the recipient is offline?”</p>
      <p>Artёmio maps out two delivery paths in a chat diagram. Select Offline to see where the server stores the message until the recipient reconnects.</p>
    </td>
  </tr>
</table>

## Demos

**From a system design question to SQL.** What happens when two shoppers want the last item? Follow the cache hit and miss paths in a Codex diagram, switch to Claude Code and ask how to reserve stock in the same chat.

<p align="center">
  <img src="docs/media/system-design.gif" width="650" alt="Selecting cache paths in a Codex diagram and asking Claude Code for a safe stock update in the same chat">
</p>

[Watch the design review in MP4](docs/media/system-design.mp4) · [Diagram](docs/media/design.png) · [SQL answer](docs/media/code.png)

<details>
<summary><strong>From a live call to a decision</strong> · Watch the meeting demo</summary>

Can we invite 500 teams on Friday? Artёmio uses the transcript and a rollout plan to suggest a 50-team pilot. Open the source list, then generate notes with an owner and a deadline for each task.

<p align="center">
  <img src="docs/media/meeting.gif" width="650" alt="A question during a call, the rollout plan cited in the answer, and meeting notes beside the transcript">
</p>

[Watch the meeting in MP4](docs/media/meeting.mp4) · [Project context](docs/media/context.png) · [Transcript and notes](docs/media/notes.png)

</details>

| [Project context and knowledge base](docs/media/context.png) | [Transcript and meeting notes](docs/media/notes.png) |
| :---: | :---: |
| [![Atlas project profile with selected notes and reference documents](docs/media/context.png)](docs/media/context.png) | [![Speaker labels and a decision with two assigned tasks](docs/media/notes.png)](docs/media/notes.png) |

Demo timing is illustrative. Actual response times depend on your API provider or local model.

## Quick start

1. Install or build for [macOS](#macos-requirements), [Windows](#windows) or [Linux](#linux). If your Mac blocks the app, [check your security settings](#first-launch-on-macos). On first launch, choose whether to allow microphone and screen access. Select **Next** to choose a provider or **Skip** to go straight to **Home**. After setup, the default speech model is **GigaAM v4** (about 242 MB).
2. In **Dashboard → Settings → Account**, [connect a model](#connect-models). For local answers, start Ollama or LM Studio on this computer and choose a downloaded chat model. For screenshots, choose a model with image support.
3. On **Home**, choose **New meeting** or **Continue project chat**. Select the materials profile next to the mode in the floating panel.
4. Choose **Quick settings → Check audio**. With everyone’s permission, click **Start session**. Try asking “How can I suggest a different deadline politely?” and click **Send**. Artёmio uses the latest exchange to suggest a reply. To save decisions afterward, select **Session → Generate notes**.

**Before sending to a cloud model**, check the selected profile and attachments. Even with local transcription, the provider receives the text and files included in the request. Switching providers can share previous turns. [What leaves the device](#data-and-account-usage)

### Project meetings

- In **Materials → Project dictionary**, select a profile and enter one mapping per line, such as `kube control = kubectl`. Use **Test dictionary** to check a phrase before saving. Corrections apply locally to new speech. On Mac, local Whisper also gets a short spelling hint from the selected profile before transcription. Expand a correction to read the original recognition.
- Click the microphone and computer statuses next to **Start session** to test both inputs. They show the last test for the selected devices.
- Turn on **Preview before sending** under **Quick settings** to review the provider, text, history, instructions, images and project folders. Cancel to keep your draft. Screenshot transcription and the resulting question use separate confirmations. Automatic answers and notes also require confirmation. Search skips model-based query refinement. GPT Live and Codex dictation stream audio separately.
- Click the provider name under a reply, such as **Codex** or **Claude Code**, to see how long it took for the first words and the full answer to appear on screen. **Response time** starts at the end of the last recent utterance included in the request, if known, or at submission. Confirmation time is excluded. Expand **When Artёmio received the answer** to see when the text arrived from the model. These measurements appear directly if display time is unavailable. Measurements stay in local history.
- Open **History → Response time on screen** to see counts, medians and 95th percentiles by model for the filtered chats. Automatic replies start at the end of speech. Other replies start at submission. The app estimates display time using two successive animation frames and only counts replies with both first and final display measurements.
- Expand session notes and click a model-cited timestamp to reveal the transcript. Click **Back to note** to resume reading. A **Similar utterance** link indicates a local word match when a citation is missing.
- **History** searches all chats by default. If you have several profiles, choose one under **Context profile**. Select **Only chats with a transcript or notes** to hide text-only chats. Search terms can appear in different parts of the same chat. Select a result to open the utterance, notes or chat.

## How it compares

In Artёmio you can tailor suggestions to your role and meeting goals, add your own reference materials and choose when to get help. To work offline after setup, pair local speech recognition with a local model in Ollama or LM Studio.

<details>
<summary>Compare platforms, local models and integrations</summary>

| Desktop app | Platforms | Built-in local transcription | Local answers | Resume Codex or Claude Code chats |
| --- | --- | --- | --- | --- |
| **Artёmio** | **macOS, Windows, Linux** | **<img src="docs/icons/transcription.svg" width="16" height="16" align="absmiddle" alt="">&nbsp;GigaAM, Whisper, Parakeet** | **<img src="docs/icons/models.svg" width="16" height="16" align="absmiddle" alt="">&nbsp;Ollama, LM Studio, custom API** | **<img src="docs/icons/chat.svg" width="16" height="16" align="absmiddle" alt="">&nbsp;Both, by recent chat or ID** |
| [Cheating Daddy](https://github.com/sohzm/cheating-daddy#readme) | macOS, Windows¹ | — | — | — |
| [Screenpipe](https://docs.screenpipe.com/getting-started) | macOS, Windows, Linux | [Whisper](https://docs.screenpipe.com/private-meeting-notes) | [Ollama](https://docs.screenpipe.com/local-or-cloud-ai) | — |
| [Pluely](https://pluely.com/) | macOS, Windows, Linux | — | [Ollama](https://docs.pluely.com/docs/settings/connect-a-cli) | — |
| [Interviewr AI](https://github.com/PSYEONE/interviewr-ai#readme) | Linux | whisper.cpp | Ollama | — |
| [AI Interview Helper](https://github.com/pyk-boo/ai-interview-helper#readme) | Windows, macOS from source | — | Ollama | — |
| [Cluely](https://cluely.com/download) | macOS, Windows | — | — | — |
| [Final Round AI](https://www.finalroundai.com/download) | macOS, Windows | — | — | — |
| [LockedIn AI](https://www.lockedinai.com/) | macOS, Windows | — | — | — |
| [Interview Coder](https://www.interviewcoder.co/comparison) | macOS, Windows | — | — | — |

Public documentation checked on 15 December 2026. **—** means the linked sources do not confirm this workflow. Features can vary by version and plan. ¹ Cheating Daddy also documents an experimental microphone-only Linux build.

Artёmio charges no fee to connect Codex or Claude Code through the CLI. Provider limits and API charges may apply. [Pluely supports CLI connections with a paid license](https://docs.pluely.com/docs/settings/connect-a-cli). [Cheating Daddy](https://github.com/sohzm/cheating-daddy#readme) offers a free option with your own Gemini or Groq key.

[Screenpipe](https://docs.screenpipe.com/connect-your-assistant) and [LockedIn AI](https://www.lockedinai.com/mcp) let external assistants access their data over MCP. The last column checks whether you can pick an existing CLI thread and continue it inside the app.

</details>

## Languages

In **Dashboard → Settings → General settings**, choose your interface and reply languages under **Interface**, and the transcriber under **Audio → Speech to text**. These settings are independent.

| Feature | Languages and availability |
| --- | --- |
| Interface and built-in prompts | English, Russian |
| Interface translations under consideration | Spanish, French, German and Portuguese. No release dates or order confirmed. [How to add a translation](#interface-translations) |
| Model replies | Auto, Same as interface, English, Russian, French, Spanish, German, Italian, Portuguese. Output quality depends on the model. |
| [GigaAM v4](https://huggingface.co/ai-babai/gigaam-v4-onnx) · default | Russian and English |
| [Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) | Multilingual detection. The model card lists 99 languages. You can also select English or Russian explicitly. |
| [NVIDIA Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) | Automatic detection across 25 European languages, including English and Russian |
| Document OCR | English and Russian |

### Speech model downloads

| Local model | macOS on Apple Silicon | Windows and Linux |
| --- | --- | --- |
| GigaAM v4 | 242 MB · CPU | 242 MB · CPU |
| Whisper large-v3-turbo | 1.6 GB · MLX | 1.04 GB · CPU |
| Parakeet TDT v3 | 2.51 GB · MLX | 670 MB · CPU |

Approximate sizes for a fresh download. Artёmio downloads the selected local model if missing, shows progress and offers a retry. CPU models use sherpa-onnx. Pause recording and wait for pending speech before changing model or language. [Model files and versions](src/speech/speech-model.cjs)

**Codex dictation** is an experimental online option. It uses your Codex sign-in to send speech segments to ChatGPT’s undocumented `backend-api/transcribe` endpoint. If authentication or transcription fails, the rest of the recording uses local Parakeet, which may need to download first. The next recording tries Codex again.

## What it does

- **Personal suggestions.** Ask for an explanation, a short reply or a question about the terms on offer. Include your role, meeting goal and preferred tone in your instructions.
- **Meeting materials.** Ask about a slide or look up a detail in a document. After the call, generate notes with your own template and revisit the conversation in **History**.
- **Voice.** Use separate microphone and computer audio, echo suppression and optional speaker labels. On macOS, listen to completed answers through a chosen output. With Codex voice access, use **GPT Live** for a two-way conversation.
- **Overlay.** Adjust opacity, text size, audio source and capture display. Privacy mode hides the Dock and menu bar icons on macOS and the taskbar button on Windows. Check [capture limits](#limits) before sharing your screen.
- **Files.** Attach text, PDFs, Office and OpenDocument files, EPUBs, scans or images. [Supported formats and limits](#limits)

Choose one of **19 built-in modes**, duplicate a preset or create your own instructions and notes template in **Dashboard → Modes**.

### Built-in modes

| Use | Modes |
| --- | --- |
| General | General, Plain (nothing added) |
| Day-to-day work | Team meeting, Sales, Recruiting, Negotiations, Troubleshooting, Interpreter |
| Interviews | Interview, Behavioral interview, Coding interview, System design, Case interview, Recruiter screen |
| Study and assessments | Lecture, Online assessment, Exam, Exam practice, Project defense |

**Plain** skips mode instructions, user context and knowledge base search. Previously sent material stays in the conversation. If you selected project folders in Codex, their paths still go with the request.

## Windows

Run `artemio-0.1.0-windows-x64-setup.exe` to install Artёmio for your Windows account and add it to the Start menu. Before reinstalling or removing Artёmio, quit it from the notification area. To run the portable build, extract the ZIP for x64 or ARM64 and open `artemio.exe` from the extracted folder. Signing depends on the [release configuration](docs/releases.md). Both formats include Electron, WASAPI capture, and the ONNX speech runtime.

- After initial setup with default settings, Artёmio downloads GigaAM v4 to `%APPDATA%\Artёmio\models`. The installer and uninstaller leave the cache and history in your user profile. [Other speech models](#speech-model-downloads)
- Windows 10 and 11 support the microphone and system playback from the default output. Windows 11 can also capture an individual application from **Dashboard → Settings → General settings → Audio**. If the microphone is blocked, enable access for desktop apps in Windows microphone privacy settings.
- [Connect a model](#connect-models) in settings, or install and sign in to [Codex CLI](https://developers.openai.com/codex/auth) or [Claude Code](https://code.claude.com/docs/en/quickstart). For the CLI options, Artёmio finds the native Windows executable. You can also set `ARTEMIO_CODEX` or `ARTEMIO_CLAUDE` to its full `.exe` path.
- Office, OpenDocument, EPUB, scan and PDF imports use Python 3 with the Windows launcher (`py.exe`). To import PDFs, install the PDF dependency with `py -3 -m pip install pypdf`.
- For local OCR, install Tesseract with English and Russian language data and make `tesseract` available on PATH. Scanned PDFs also require Poppler's `pdftoppm` on PATH.

To build the Windows app, install Node.js 22.12 or newer, npm and the .NET 9 SDK, then run `npm ci`. For the installer, put NSIS `makensis` on your `PATH` and run `npm run build:windows:installer`. For portable ZIPs, use `npm run build:windows -- x64` or `npm run build:windows -- arm64`. The output is in `.build/windows`. These commands also support cross-building from macOS. To develop on Windows, build for the host architecture once to create the capture helper, then run `npm start`.

## Linux

On Debian, Ubuntu and Mint, install `artemio_0.1.0_amd64.deb` with `sudo apt install ./artemio_0.1.0_amd64.deb`. Use the `arm64` package for 64-bit ARM. Open **Artёmio** from the application menu. On other glibc-based Linux distributions, extract the `tar.gz` for your architecture and run `./artemio` from the extracted directory. The portable build requires the usual Electron desktop libraries and the PulseAudio tools `pactl` and `parec` from your distribution.

- The default GigaAM v4 download is cached in `${XDG_CONFIG_HOME:-$HOME/.config}/Artёmio/models`. [Other speech models](#speech-model-downloads)
- The app records the selected microphone and playback from the default output using PulseAudio or the PulseAudio service in PipeWire (`pipewire-pulse`). Start a new recording after changing the default output.
- Linux uses the Windows shortcut defaults. On Wayland, screenshot selection and global shortcuts depend on your desktop portals, and window placement is controlled by the compositor. The window can appear in screenshots and screen sharing. [Electron’s Wayland documentation](https://www.electronjs.org/blog/tech-talk-wayland)
- [Connect a model](#connect-models) in settings, or install and sign in to Codex CLI or Claude Code. Office, OpenDocument, EPUB, scan and PDF imports use `python3`. PDF import also needs `pypdf` available to that interpreter.
- For local OCR, install Tesseract with English and Russian language data and Poppler for scanned PDFs. On Debian and Ubuntu the packages are `tesseract-ocr`, `tesseract-ocr-eng`, `tesseract-ocr-rus` and `poppler-utils`.

To build the portable app, run `npm ci` with Node.js 22.12 or newer, then `npm run build:linux -- x64` or `npm run build:linux -- arm64`. Add `--deb` to also build the Debian package on a host with `dpkg-deb`. Output is in `.build/linux`. To develop on Linux, run `npm start` after installing the PulseAudio tools.

## macOS requirements

- A Mac running macOS 15 or later on Apple silicon.
- For building from source only, install Node.js 22.12 or newer, npm, standalone CPython 3.12 and Xcode Command Line Tools (`xcode-select --install`).
- At least one answer provider. You can use [a local server or cloud API](#connect-models) or one of these CLI integrations.
  - [Codex](https://developers.openai.com/codex/auth), signed in on this Mac with the desktop app or a standalone Codex CLI.
  - [Claude Code](https://code.claude.com/docs/en/quickstart), with an available local sign-in or configured API provider.
  - [Antigravity CLI](https://antigravity.google/docs/cli/getting-started/), with a Google account signed in to the selected CLI profile.
- Internet access for cloud providers and the first download of a local speech model.

### First launch on macOS

Download the macOS ZIP from [Artёmio releases on GitHub](https://github.com/avslyv/artemio/releases), unzip it and move Artёmio to **Applications**. Double-click the app to open it.

We sign the GitHub build ourselves and don’t submit it to Apple for notarization. On first launch, macOS may say it can’t verify the app or its developer. Continue only if you trust the source and are sure the file hasn’t been modified.

1. Dismiss the alert and open **System Settings → Privacy & Security**.
2. Scroll down to **Security** and click **Open Anyway** next to the message about Artёmio. The button is available for about an hour after you try to open the app.
3. Confirm that you want to open Artёmio. If prompted, enter your password or use Touch ID.

**If your Mac only allows apps from the App Store**, you can select **App Store and identified developers** in the same section. This change may require an administrator password and applies to all apps. You may still need to approve Artёmio separately.

**If macOS says the app is damaged or will harm your Mac, don’t open it.** [Apple’s guide to macOS security alerts](https://support.apple.com/en-us/102445)

## Build and run

To update a personal build, quit Artёmio and run `make install` followed by `make run`. The installer updates the existing copy in `/Applications` or `~/Applications` and preserves a symbolic link between them. New installations use `~/Applications`. The app includes Python, its libraries and the workers. You can move the app independently of the source directory.

For a new build, create a virtual environment using a standalone interpreter, for example with `uv venv --python 3.12 --managed-python --seed .venv`. Run `make` for the command list. On macOS, `make setup` installs the locked dependencies and prepares the local signing identity. Use `make build` to create a signed bundle under `.build/package` without installing it. Use `make dev` to run from source with separate local data. `make dev-ui` opens a sample conversation. `make check` runs linters and offline tests.

For a manual macOS build, install the JavaScript and Python dependencies from the project root.

```sh
npm ci
uv venv --python 3.12 --managed-python --seed .venv
.venv/bin/python -m pip install -r requirements.lock
```

Prepare the local signing identity and run the offline checks.

```sh
node scripts/signing.cjs --setup
npm test
npm run test:native
```

Quit Artёmio before running this step. It compiles the Swift capture helper, packages the ARM64 Electron app and installs it.

```sh
npm run build
make run
```

Once you build the capture helper, you can also run the development version with `npm start`. macOS may ask you to grant permissions separately for that version.

The default GigaAM v4 runs on the CPU. Whisper and Parakeet use MLX and can reuse matching Hugging Face snapshots. Downloads go to `~/Library/Application Support/Artёmio/models`. Local speech models load when you start listening and unload after 45 idle minutes with no pending transcription. [Download sizes](#speech-model-downloads)

### Permissions and signing

When macOS asks for microphone access, allow it. For screenshots and computer playback, open **System Settings → Privacy & Security → Screen & System Audio Recording** and enable Artёmio. Reopen it if prompted. During Listen, Core Audio process taps supply playback audio and AVFoundation captures the microphone in a separate session. Listen starts no screen-video stream. The system can still show recording indicators.

First-time setup creates the `Artёmio Personal Signing` certificate in a dedicated local keychain. Keep the entire `~/Library/Application Support/Artёmio Signing/` directory across upgrades. To reuse an identity stored elsewhere, set `ARTEMIO_SIGNING_DIR` to the directory containing `identity.json` before setup, tests and builds.

Personal builds and installations use `codesign` to check the new app and capture helper against the installed copy’s signing requirements. A mismatch stops the update before it replaces the app. If the signing files are missing while Artёmio is installed, `make setup` stops. Restore the signing directory from backup and retry the build.

The default build uses a personal signing identity. See [release configuration](docs/releases.md) for Developer ID, notarization and update feeds.

**Browser microphone (experimental, macOS).** Download GigaAM v4 first with the regular microphone selected. Under **General settings → Audio**, select a supported Chromium browser and follow **Set up browser extension…**. Grant microphone access to Artёmio Microphone in that browser. Browser recording requires the cached GigaAM model. If your browser was open during the Artёmio update, quit and reopen it once so the extension uses the updated native host.

## Connect models

Open **Dashboard → Settings → Account** or choose **Connection settings…** from the provider menu. Choose from all ten providers there. For an API connection, fill in the required fields, click **Save and connect**, and choose a model. To use a model that an API server omits from its list, enter the exact model ID in the connection settings.

| Provider | Setup |
| --- | --- |
| LM Studio | Start the API server in LM Studio. The default address is `http://localhost:1234/v1`. Enter a token if authentication is enabled. |
| Ollama | Start Ollama and install a chat model. The default address is `http://localhost:11434/v1`. |
| OpenAI API | Enter an OpenAI API key. Artёmio uses the official endpoint at `https://api.openai.com/v1`. |
| Google Gemini | Enter a Google Gemini API key. |
| OpenRouter, Anthropic API | Enter a key issued by the selected service. Anthropic API uses a Claude Platform key. |
| Custom API server | Enter the base address of your OpenAI-compatible server, such as `http://localhost:8000/v1`, and its key if required. The server must support Chat Completions. |
| Codex, Claude Code, Antigravity | Choose a profile and sign in through the provider’s desktop app or CLI. Artёmio uses the local CLI to connect. |

Artёmio also uses the Claude Agent SDK for model discovery, session history and some text requests. A Claude Code subscription does not guarantee access to every SDK feature. See [Anthropic’s authentication and usage terms](https://code.claude.com/docs/en/legal-and-compliance) for API key and cloud provider requirements.

API chats appear in Artёmio's local history. Reopen a chat to continue with its previous messages and model. Codex, Claude Code, and Antigravity CLI also let you pick a chat saved by the provider. Text and transcribed speech work with all chat providers. Screenshots require an image-capable model.

External API servers require HTTPS. HTTP on this computer works without confirmation through `localhost`, `127.0.0.0/8` or `[::1]`.

For a server on your local network, enter its private IP address, for example `http://192.168.1.20:11434/v1`. Click **Save and connect**, check the address in the warning and select **Allow HTTP** only if you trust the network. HTTP sends your API key, messages and images without encryption. Artёmio remembers your choice for that provider and address. Changing the IP, port or path requires a new confirmation.

Supported private ranges include IPv4 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) and IPv6 (`fc00::/7`). Hostnames other than `localhost` require HTTPS.

Artёmio stores API keys separately from chat history using operating-system encryption when available. Without protected storage, the key is held for the current run. Replace or remove it in connection settings. Changing an editable API address clears the old key unless you enter a new one.

**Existing Codex, Claude Code, and Antigravity chats.** In **Dashboard → Home**, select a provider and account profile, then expand **Continue in an existing chat**. Pick a recent chat and choose **Open in Artёmio**. For Codex, Claude Code, and Antigravity CLI, you can also enter the full chat ID. Codex also accepts `codex://threads/…` links. The panel displays the messages sent through Artёmio.

### Antigravity profiles

1. Install the latest [Antigravity CLI](https://antigravity.google/docs/cli/getting-started/).
2. Select **Antigravity** in **Settings → Account**. **Automatic** uses the default CLI profile. Choose **Choose profile folder…** to add and select another Antigravity data folder.
3. Use **Open Antigravity app** to sign in on desktop or **Sign in to Antigravity in Terminal…** for CLI sign-in. Artёmio checks the selected profile when you return from the desktop app and reconnects after successful Terminal sign-in.
4. In **Dashboard → Home**, expand **Continue in an existing Antigravity chat**. Pick a Desktop or CLI chat from the connected profile and choose **Open in Artёmio**. You can also enter the full ID of a CLI chat.

Artёmio uses `agy acp` for replies and reopens its Antigravity chats from History with the profile that created them. `ARTEMIO_ANTIGRAVITY` sets the executable path. The default profile follows `ARTEMIO_ANTIGRAVITY_HOME`, then `AGY_HOME`, then `~/.gemini`. Google Gemini has its own API-key connection in the same settings.

Desktop chats appear with an **Antigravity Desktop** label when they are saved locally in the selected profile. Artёmio imports the chat on first open and continues from its context in a local copy under `artemio-imports/` in that profile. You can reopen that copy from History. The original conversation in Desktop is preserved.

## Controls

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Find in the current chat | ⌘ + F | Ctrl + F |
| Send message, queued attachments and new speech | ⌘ + Enter | Ctrl + Alt + Enter |
| Queue a screenshot | ⌘ + Shift + Enter | Ctrl + Alt + Shift + Enter |
| Previous / next reply | ⌘ + ← / → | Ctrl + Alt + ← / → |
| Start / end recording session | ⌘ + Shift + S | Ctrl + Alt + Shift + S |
| Hide / show all windows | ⌘ + Shift + H | Ctrl + Alt + Shift + H |
| Capture screen and send (Quick Assist) | Ctrl + Option + `\` | Ctrl + Alt + `\` |
| Listen / Pause | Ctrl + Option + L | Ctrl + Alt + L |
| New chat | Ctrl + Option + N | Ctrl + Alt + N |
| Toggle screenshot transcription | Ctrl + Option + T | Ctrl + Alt + T |
| Show / hide panel | Ctrl + Option + Space | Ctrl + Alt + Space |
| Focus question input | Ctrl + Option + P | Ctrl + Alt + P |
| Move panel (hold to keep moving) | ⌘ + Shift + arrow | Ctrl + Alt + Shift + arrow |
| Scroll answers in Artёmio | ⌘ + ↑ / ↓ | Ctrl + ↑ / ↓ |
| Send a quick reply in Artёmio | ⌘ + 1 through ⌘ + 9 | Ctrl + 1 through Ctrl + 9 |
| Open Dashboard in Artёmio | ⌘ + , | Ctrl + , |
| Replay the latest reply | Ctrl + Option + R | — |

Customize shortcuts and quick reply prompts in **Dashboard → Settings → Keyboard shortcuts**. You can attach images or documents to each quick reply. Updates replace old defaults only when the new keys are free. **Restore defaults** applies the keys above.

By default, quick replies require focus. On macOS, the scroll shortcuts work while the floating panel is visible. On Windows and Linux, focus the panel first. Quick Assist uses the physical backslash key (**à** on Canadian–CSA).

<details>
<summary><strong>Recording, speaker labels and session notes</strong></summary>

- **Start session** begins recording. Enter sends your message, attachments and new speech. The Send shortcut also works outside Artёmio. **End session** stops capture. Use **Generate notes** or **Update notes** in **Session**. To automate this, enable **Settings → General settings → Answers → Generate notes when ending a session**. It is off by default. When enabled, the provider receives new transcript fragments and any existing notes.
- Before saving notes, Artёmio checks Cyrillic words for stray letters from other scripts. It allows Latin letters in names and technical terms. If the transcript cannot resolve a suspected typo, Artёmio may send the affected words and short excerpts to the same provider in one extra request. Request preview applies to this step too. If the check fails, your previous notes stay intact.
- Starting a recording session opens **Session**, with the live transcript and notes side by side. You can select and copy text from the transcript. Press **?** next to an utterance to open an explanation in a dialog over the session. The reply stays below the utterance. Press **?** again to read the saved explanation, or choose **Regenerate** in the dialog to get a new one.
- **Automatic replies** are off by default. Enable them in **Quick settings** or **Dashboard → Settings → General settings → Answers**. Artёmio waits for transcription and a pause of about two seconds, adapting to the conversation. It can skip filler words and unfinished remarks. If someone starts speaking again, it waits.
- **Dashboard → Settings → General settings → Audio → Echo suppression** is on by default. Artёmio uses the captured computer audio as a reference to reduce playback picked up by the microphone before transcription. Pause Listen to change this setting.
- **Dashboard → Settings → General settings → Audio → Speaker diarization** adds numbered speaker labels to computer audio. Enable it before starting Listen. The first use downloads about 33 MB for local processing. Voice matching continues when you pause and resume the same chat. After restarting the app or switching chats, returning speakers can get new numbers.
- On macOS, turn on **Speak answers** and choose an **Audio output** in **Quick settings** or **General settings → Answers**. Artёmio reads completed replies using a local macOS voice. Click the speaker button below a reply to hear it again, or press **Ctrl + Option + R** for the latest reply in the current chat. Playback stops when the output disconnects or the other speaker resumes.

</details>

<details>
<summary><strong>GPT Live and voice settings</strong></summary>

- **Talk to GPT Live.** Select Codex and click **Live** next to the message field. Speak when the status reads “Microphone on”. GPT replies aloud and both sides of the conversation appear in the chat. Click the microphone to mute or unmute. Click **End Live** or send a text message to continue typing in the same thread. Hiding the panel ends the call.
- Choose **Quick settings → GPT Live voice** before a call. If the picker says this also changes your ChatGPT voice, the choice is saved to the connected ChatGPT account. Older Codex versions save the choice in Artёmio only. End an active call before changing voices.
- **Files during Live.** Attach a screenshot or files, leave the message field empty and press Enter to share them without ending the call. Codex reads images and summarizes large document batches in a separate request. Live receives text. Sending a typed message with the files ends Live and switches to text chat.
- Live pauses session recording and stops local speech playback. Click **Resume recording** or **Start session** to switch back to the overlay assistant. Your automatic reply and playback settings stay in place.
- Live requires voice access through Codex. It uses your system default microphone and audio output, sending microphone audio to OpenAI over WebRTC. Artёmio starts the call with the mode instructions, enabled user context and recent chat messages within the Codex limit. This may include text from previously sent documents. Live does not automatically share system audio, screenshots, drafts, queued attachments or unsent transcript entries. Artёmio saves Live captions without recording the call audio.

</details>

<details>
<summary><strong>Screenshots, file search and attachments</strong></summary>

- Open **Quick settings** in the floating window to choose the microphone and screenshot monitor, change window opacity and text size, toggle **User context** or **Knowledge base**, and open **Manage context…**. Turn off **Queue multiple screenshots** to keep only the latest captured screenshot alongside attached files.
- Drag files onto the panel or paste a screenshot into the message field. Click **Attach screenshot** to capture the screen. The paperclip accepts multiple documents and images. Capturing temporarily hides the panel.
- Type `@` in the message field to find and attach files. Artёmio shows matches from the chat's current folder first, then searches the computer once you type two characters. Use **Change folder…** to set the starting folder for the chat. Wrap names with spaces in quotes, as in `@"Project notes"`. Select a suggestion with the arrow keys and Enter or click it. The selected file is queued for your next message, including in API chats.
- To send the current screen and recent speech together, use **… → Quick Assist · send screen and speech** or its keyboard shortcut. To add a screenshot automatically to typed questions without attachments, enable **Include screen with typed questions** in **General settings → Answers**. It is off by default.
- To check what was included, enable **General settings → Answers → Show request details under questions**.

</details>

<details>
<summary><strong>Switching models, brief replies and retries</strong></summary>

- Once the response is complete, you can switch providers by clicking the name next to **Model**. The provider name stays with each finished response.
- Open **Model** or **Dashboard → Settings → Account** to choose a model, reasoning effort and answer speed. Claude Code supplies the model list and the options for each model. Hover over the provider label on a Claude Code answer to see the model ID reported by the CLI. Fast mode can use additional credits. Artёmio reports when Claude Code confirms that a Fast request used standard speed.
- Click **Stop answer** to interrupt generation. Click **Pause** to pause recording without ending the session. Use the arrows beneath the answer to browse earlier replies.
- Click **⚡** beside the privacy icon in the bottom toolbar and choose **Always answer briefly** or **Auto**. Brief answers are off by default. Your choice applies across chats. **Auto** looks for quick follow-ups, changes of speaker, a long wait for the first words, or a request for brevity. A pause or a request for more detail restores normal reasoning.
- While waiting for the first words, choose **⚡ → Stop and retry with a brief answer** to resend just this question. The icon gets an outline after ten seconds. A retry can use additional credits and keeps your preference for future messages.
- For brief answers, Artёmio asks the model to lead with the answer and lowers reasoning effort for that turn when supported. The instruction stays out of the conversation. Linked chats only use lower reasoning when available. The provider's Fast setting stays unchanged. Brief answers use keyword search for the knowledge base. Notes, recaps, email drafts and fact checks keep their usual settings.
- Click a screenshot thumbnail to open a larger preview. Under any finished response, use the copy button or choose **Retry request** from the **···** menu. Repeating an earlier request sends it at the end of the chat. Repeating the latest request adds an answer version.

</details>

<details>
<summary><strong>Modes, profiles and document search</strong></summary>

- Open **Mode** to select a mode or toggle **Transcribe screenshots**. In **Dashboard → Modes**, edit a mode and its notes template, duplicate the current draft, or create a mode from scratch. Use **Restore defaults** to restore the selected built-in mode's original name, instructions, and notes template. Use **Make active** to try a copy in chat. The preview shows the instructions assembled for an Artёmio chat. In **Shared prompts**, edit the base instructions and the screenshot transcription prompt.
- Open **Dashboard → Context** to manage user context and the knowledge base for each profile. Existing documents and new chats use **Global** by default. Create a profile for a project or task, then choose it next to the mode in the chat toolbar. Each chat remembers its profile.
- Under **User context**, choose **Add files to user context…** or **Paste text…** to add your résumé or a project overview. When user context is on, Artёmio includes the full text of the selected files and notes in the chat instructions. Both sections accept the same file formats as chat attachments.
- Choose **Add files to the knowledge base…** to select manuals or reference guides. Keyword and semantic search run on your device. Artёmio builds a local index using [multilingual E5-small](https://huggingface.co/intfloat/multilingual-e5-small), with a one-time 135 MB download. Keyword search stays available during setup. Artёmio searches the chat's profile using the message, recent speech and recognized screenshot text, then sends up to five matching excerpts to the selected answer provider. The **Knowledge base sources** list in the chat shows which excerpts were sent. Automatic and brief replies use keyword search only.
- **Refine search queries with the selected model** is off by default. If you enable it, the selected provider receives an excerpt of the query and suggests alternative search phrases when both local keyword and semantic search find few matches.

</details>

<details>
<summary><strong>Code, diagrams and chat history</strong></summary>

- Code blocks get syntax highlighting automatically. After a response finishes, click the language label on a code block to open **Code language**. **Remember for this chat** sets the preferred programming language for future code in that chat. **Regenerate** sends the block to the selected provider for translation into another language, adds the result to **Code history**, and remembers that language for the chat. The original remains available in **Code history**.
- Artёmio asks the model to identify distinct paths automatically. When the model marks multiple paths in an architecture diagram, select a scenario above the diagram to highlight its components and connections. You can zoom and drag the diagram. Database schemas show tables, keys and references.
- Open **Find in chat** from the **···** menu or use its shortcut while Artёmio has focus. Press Enter or Shift + Enter to move between highlighted matches and Esc to close the search.
- In **Dashboard → History**, search chats, notes, and transcripts. **Current chat · TXT** saves a readable copy. **Export JSON…** lets you select chats to transfer. **Import JSON…** adds independent copies of selected chats from a chat or profile export. Use **Edit** to export or delete selected chats. Linked sessions can open in the corresponding Codex or Claude Code client.
- **…** contains Quick Assist, Transcript, Notes, New chat and Dashboard. On macOS, the menu-bar icon also opens the Dashboard when Privacy mode is off. Use the eye or incognito icon to turn Privacy mode on or off. The panel stays open.
- **New chat** (also ⌘ + N on macOS and Ctrl + N on Windows and Linux) leaves an already fresh chat in place, preserving its draft and queued images.

</details>

## Limits

| Per request or file | Limit |
| --- | ---: |
| New transcript for a regular answer | 24,000 characters |
| Transcript for a recap, notes or email draft | 160,000 characters |
| One file | 20 MiB |
| Extracted text per chat document or user context item | 100,000 characters |
| Extracted text per knowledge base file | 1,000,000 characters |
| Combined document text per message, quick reply or Live upload | 200,000 characters |
| Knowledge base excerpts sent with one request | 5 |
| Claude Code CLI input, including text and Base64 images | 10 MiB |

**Long conversations.** Artёmio includes the most recent complete lines that fit. Updating notes uses new fragments and the existing notes. A provider’s context window can be smaller. When its size is known, Artёmio estimates the request plus space for a reply. If it looks too large, a manual request offers **Go back** or **Send anyway**. Automatic replies stop before sending that request. [Transcript selection](src/conversation/transcript-window.cjs) · [Request limits](src/conversation/session-request.cjs) · [Claude Code input](src/providers/claude/print-request.cjs)

**Files and OCR.** Import UTF-8 text or UTF-16 with a byte-order mark, including files with no extension. Supported documents include PDF, DOCX, XLSX, PPTX, Office templates and macro-enabled variants, OpenDocument and EPUB. For PDFs, Artёmio reads the text layer first and runs OCR only on pages with no text. It can miss words inside images on a page that already contains text.

OCR accepts PNG, JPEG, BMP, GIF, TIFF and WebP, plus HEIC and HEIF on macOS. macOS uses PDFKit and Vision. Windows and Linux use pypdf, Tesseract with English and Russian data, and Poppler for scans. PNG and JPEG can also go directly to a vision model. **Transcribe screenshots** sends images to the selected provider in a separate request. [File formats](src/knowledge/file-formats.cjs)

**Audio.** Transcripts arrive in segments. Short or overlapping turns can be unlabeled or assigned to the wrong speaker. Echo suppression uses the selected playback source as a reference. Audio leaking into the microphone from another source can remain in the transcript.

**Screen sharing.** Privacy mode asks macOS and Windows to exclude the overlay from capture. Some capture tools, including apps using ScreenCaptureKit on macOS, can still show it. Linux has no capture exclusion here. The process remains visible in system tools. Test with your sharing app before a call. [Electron’s capture limitations](https://www.electronjs.org/docs/latest/api/browser-window#winsetcontentprotectionenable-macos-windows)

**Storage and updates.** Artёmio keeps its own history locally. It has no built-in cloud sync or calendar integration. Feed-enabled builds check and download automatically. On Mac, updates take effect on the next launch. Windows NSIS installations apply automatic updates on a normal exit after you finish your session. You can also restart from **Settings → General settings**. See [release configuration](docs/releases.md) for Linux and portable builds. Other builds use manual installation. See [macOS signing](#permissions-and-signing) and [Windows packages](#windows).

## Data and account usage

- **Speech.** GigaAM, Whisper and Parakeet process audio on the device. Codex dictation uploads microphone and computer audio segments to OpenAI. GPT Live sends microphone audio over WebRTC. The microphone can pick up anyone in the room.
- **Requests.** The selected provider can receive your message, transcript, images, extracted text, instructions, enabled user context and matching excerpts. Switching providers can send previous messages and supported images on the next turn. Automatic answers and notes can send requests without a separate click.
- **Local use.** For offline answers, use a downloaded model on this computer with local transcription. A CLI running locally can still call a cloud service. **Web research and higher reasoning** can enable web tools in Artёmio chats with Codex or Claude Code.
- **Usage.** ChatGPT sign-in draws on the account’s allowance. API requests follow the provider’s rates.
- **Gemini API.** [Google’s terms](https://ai.google.dev/gemini-api/terms) prohibit sending sensitive, confidential or personal information to unpaid services. Check meeting transcripts, screenshots and attachments before sending them. This also applies to automatic notes and replies.

<details>
<summary><strong>Codex project access and approval of changes</strong></summary>

Artёmio runs `codex app-server --listen stdio://` in a separate process. The selected profile supplies `CODEX_HOME` and the existing sign-in. Set `ARTEMIO_CODEX` to select a CLI executable. Automatic discovery also covers the CLI inside Codex or ChatGPT Desktop and Homebrew Node.js when launching from Finder.

In Codex threads it creates, Artёmio disables configured development MCP servers, memory, skills, hooks, apps and project documents. This keeps the conversation context small and keeps interview chats out of Codex memory. **Web research and higher reasoning** controls whether these threads can search the web.

In **General** mode, ask Codex to find a project, inspect code or suggest a change. Local file access works with **Web research and higher reasoning** off. Paths and file contents can still reach the model.

1. Click the folder name or **No folder selected** in the chat header. Choose **Add folders…** to add one or more paths to the chat context. Codex starts in the first folder and can refer to the others. Click **−** to the right of a folder to remove it from this chat. Files on disk stay intact.
2. **With confirmation** is the default for typed and microphone requests. Review the proposed changes, then choose **Apply changes** or **Decline**. Closing the window or pressing Esc declines them. For additional access, review the command or permissions before choosing **Run once** or **Allow for this reply**.
3. **Without confirmation** lets Codex edit files and run commands in the selected folders for both typed and microphone requests. Adding a folder turns this option off. Each chat remembers its own folders and setting across restarts. If a folder is replaced or becomes unavailable, select it again.

With automatic replies on, speech picked up by the microphone can trigger an edit request. **Me** identifies the audio source and cannot verify who spoke. Computer audio alone cannot authorize an edit.

</details>

<details>
<summary><strong>Profiles and linked chats</strong></summary>

Choose a **Codex profile** or **Claude Code profile** on **Home** or in **Settings → Account**. **Automatic** uses the available local sign-in. Codex checks the active running Switcher profile first, then the running default profile and other running profiles. When nothing is running it starts with the default. For Claude Code, Artёmio uses the default profile or a detected running profile. **Choose profile folder…** adds a profile manually. Set `ARTEMIO_CODEX_HOME` to choose a fixed Codex default or `ARTEMIO_CLAUDE` to specify a Claude Code executable.

**Settings → Account** shows the connected email when the provider supplies it. Open Codex or Claude from Account, or use the provider’s Terminal sign-in button. Artёmio checks the selected profile when you return from the desktop app and reconnects that profile after successful Terminal sign-in. On macOS, Artёmio can also use the Claude Code executable installed by Claude Desktop when a standalone CLI is unavailable.

In an Artёmio chat, switching profiles starts a new provider session and carries over earlier messages and images with the next request. Changing the profile or provider of an existing linked chat opens a new Artёmio chat. The linked chat stays in History with its original profile.

An existing Codex chat must be accessible to the configured Codex CLI's local history. The model picker can use that chat's settings or select a model for the chat. The model uses the existing context. The same file review settings apply as in a new Artёmio chat. Artёmio sends your message, queued screenshots, extracted attachment text and new speech. Its local view contains the turns sent from Artёmio. Use the chat from one client at a time. Chat history at chatgpt.com is outside the Codex App Server's scope.

Existing Codex chats default to **General** mode and the **Global** materials profile. Change either setting on the bottom toolbar. Artёmio remembers both choices for each chat. Switch to **Plain** to skip profile materials. Expand a sent message’s request details to check which project paths were included.

Under **Dashboard → Home**, load recent Claude Code chats or enter a local session ID. Choose **Use Claude Code chat settings** to let Claude Code resolve the session model, or select a model for that chat in Artёmio. The existing session receives your message, screenshots and new speech. Use one client at a time for a linked chat.

Artёmio streams Claude Code replies using `claude -p` and supplies mode instructions in the system prompt for its own chats. The **Web research and higher reasoning** setting enables WebSearch and WebFetch for those chats. For linked chats, Artёmio sends the new inputs in Plain mode with tools disabled. The Claude Code transport excludes configured MCP servers and restricts tools to the options above. The 10 MiB input limit includes text and encoded images.

</details>

<details>
<summary><strong>Local storage and migration</strong></summary>

Application data lives in `~/Library/Application Support/Artёmio/` on macOS, `%APPDATA%\Artёmio\` on Windows, and `${XDG_CONFIG_HOME:-$HOME/.config}/Artёmio/` on Linux.

In **Settings → General settings → Transfer profile**, select **Export profile**. On the other device, select **Import profile**, open the JSON file and check the groups and chats you want. Clear **Include attachments** to skip attachments. To import settings alone, click **Deselect all**, then check **App settings**.

Each import adds new copies of chats, custom modes and materials. Selected settings, shortcuts, built-in modes and instructions, quick replies and the global dictionary replace current values. Images are copied into the new profile. Documents transfer as saved text and context files become independent text entries. Original documents, prepared model requests, links to external sessions, API keys, sign-ins, project permissions, device settings and downloaded models stay on the original device.

**The JSON file is unencrypted.** Messages, instructions and attachments can contain private information. Store it securely and only import files you trust. Each file is limited to 128 MB. Transfer large histories in batches through **History**. Import accepts JSON files created by Artёmio export.

For a one-time automatic import, set `ARTEMIO_IMPORT_FROM` to a directory containing `history.json` before the first launch. Artёmio copies history, settings, images, diagnostics and workspace files only if the default folder has no history. It leaves the original files in place. Setting `ARTEMIO_DATA_DIR` uses a separate data folder and disables this import. Import omits knowledge base files, saved API connections and Codex project permissions.

- `history.json` holds messages, transcripts, notes, settings, modes, user context, image previews, and Codex, Claude Code, or Antigravity session IDs.
- `api-connections.json` holds connection settings and encrypted API keys when protected storage is available.
- `images/` stores attached image files.
- `knowledge/` holds imported documents and their local semantic index.
- `models/` caches downloaded speech models.
- `audio-temp/` holds temporary WAV segments, which are normally removed after transcription.
- `workspace/` contains a working directory for each CLI that Artёmio launches, including Codex, Claude Code and Antigravity.

History does not expire automatically. Provider CLIs can keep separate copies. A crash can leave temporary WAV files on disk.

</details>

## Tech stack

<p align="center">
  <img alt="Electron" src="docs/badges/electron.svg">
  <img alt="JavaScript" src="docs/badges/javascript.svg">
  <img alt="Node.js" src="docs/badges/nodejs.svg">
  <img alt="Swift" src="docs/badges/swift.svg">
  <img alt="Python" src="docs/badges/python.svg">
  <img alt=".NET" src="docs/badges/dotnet.svg">
  <img alt="C#" src="docs/badges/csharp.svg">
  <img alt="HTML5" src="docs/badges/html5.svg">
  <img alt="CSS" src="docs/badges/css.svg">
</p>
<p align="center">
  <img alt="GigaAM v4" src="docs/badges/gigaam.svg">
  <img alt="Whisper large-v3-turbo" src="docs/badges/whisper.svg">
  <img alt="NVIDIA Parakeet TDT v3" src="docs/badges/parakeet.svg">
  <img alt="MLX" src="docs/badges/mlx.svg">
  <img alt="sherpa-onnx" src="docs/badges/sherpa-onnx.svg">
  <img alt="ONNX Runtime" src="docs/badges/onnx-runtime.svg">
</p>

| Area | Technologies |
| --- | --- |
| Desktop | Electron, Chromium, Node.js, JavaScript, HTML, CSS, Geist, Electron IPC and `safeStorage` |
| Audio | Swift, Core Audio and AVFoundation on macOS · C# / .NET 9, NAudio and WASAPI on Windows · PulseAudio or PipeWire through `pipewire-pulse` on Linux |
| Speech | GigaAM v4, OpenAI Whisper large-v3-turbo, NVIDIA Parakeet TDT 0.6B v3, sherpa-onnx, Python 3.12 with MLX (`mlx-whisper`, `parakeet-mlx`), pyannote and WeSpeaker |
| Voice and browser | GPT Live over WebRTC, macOS speech synthesis, Chromium Manifest V3, AudioWorklet and Native Messaging |
| Models | Codex App Server, Claude Code CLI and Claude Agent SDK, Antigravity CLI over ACP, OpenAI-compatible Chat Completions, Anthropic Messages, `gpt-tokenizer` |
| Search and documents | BM25, multilingual E5-small, Hugging Face Tokenizers, ONNX Runtime, reciprocal rank fusion, PDFKit, Vision, pypdf, Tesseract, Poppler |
| Answers | Marked, DOMPurify, KaTeX, Prism Code Editor, highlight.js, Dagre, SVG, Material Icon Theme |
| Build and quality | npm, Make, Electron Packager, NSIS, dpkg-deb, Node test runner, Swift tests, Oxlint, Stylelint, HTML Validate, Ruff, Stryker, GitHub Actions |

[JavaScript dependencies](package.json) · [Locked npm versions](package-lock.json) · [Python environment](requirements.lock) · [Windows capture](native/windows/Capture.csproj) · [Standalone C process lookup](scripts/find_artemio.c)

## Development and tests

| Command | Scope |
| --- | --- |
| `npm test` | Offline JavaScript tests. The macOS signing test requires the identity created during setup. |
| `npm run test:native` | macOS only. Exercises the Swift capture helper with synthetic PCM audio buffers. |

Offline tests cover chat and provider routing, local profiles, history migration and persistence, knowledge retrieval, code blocks and diagrams, audio processing, and model download and reload behavior. Provider tests use local fixtures. CI runs the JavaScript suite on Linux. On macOS, it checks the Swift capture code and runs native audio tests. The signing test runs locally on macOS with the signing identity from setup. [CI workflow](.github/workflows/test.yml)

Run `npm run test:antigravity:live` with a signed-in Antigravity CLI. It checks that a saved CLI chat and a disposable chat staged in Desktop format both retain context across reconnects. Set `ARTEMIO_ANTIGRAVITY_HOME` to use a test profile.

<details>
<summary><strong>Linters, mutation testing and optional live checks</strong></summary>

After `npm ci`, use `make lint-js lint-css lint-html` for Oxlint, Stylelint and HTML Validate. `make lint-python` runs Ruff with Python 3.12 and can be used without the speech runtime. On macOS, `make check` runs these checks, Swift type checking and the offline tests. `make lint-windows` runs the recommended .NET 9 analyzers separately and requires the .NET 9 SDK.

```sh
make mutation-dry-run                               # Verify the sandbox and baseline tests
make mutation                                       # Run the configured JavaScript mutation suite
make mutation MUTATE=src/main/windows/privacy.cjs   # Run one file from that suite
```

Stryker uses selected offline `node:test` files to mutate conversation logic, history, the knowledge library, window helpers and audio processing. It works in a temporary copy under `.build`. Each mutation run replaces the HTML report at `.build/mutation/index.html` and the machine-readable report at `.build/mutation/mutation.json`. The score is informational.

Run the following checks separately. Live requests use the signed-in account’s allowance. For `tests/smoke/codex.cjs`, `tests/smoke/provider.cjs` and `tests/smoke/chat-flow.cjs`, save a picture of the number **42** as `.build/test-screen.png`.

| Command | What it checks |
| --- | --- |
| `node tests/smoke/codex.cjs` | Codex reads an image, continues the chat and stops a running answer. |
| `node tests/smoke/provider.cjs claude` | Check transfer of chat history, image input, continuation and cancellation. Replace `claude` with `codex` to test the other direction. |
| `node_modules/.bin/electron tests/smoke/gpt-live.cjs` | On macOS, verify switching between text and live audio, muting the microphone and saving captions. Uses your Codex account allowance and synthesized speech. |
| `node_modules/.bin/electron tests/smoke/attachment-drop.cjs` | On macOS, test file drops, pasted images and attachment removal offline. Add `--voice` to test sharing files in GPT Live using your Codex account. |
| `node tests/smoke/chat-flow.cjs` | Send images in stages, change modes and reconnect to the same chat. |
| `node tests/smoke/screen-context.cjs /absolute/path/to/invert-binary-tree.png` | Supply a screenshot of Invert Binary Tree. Check that the preceding voice question does not affect the solution. |
| `node tests/smoke/live-capture.cjs 'expected speech' Computer` | Start Listen in the installed app and play known speech. Replace the pattern with words you expect in the Computer channel. |
| `node tests/smoke/audio-idle.cjs /absolute/path/to/speech.wav` | Use a known mono 16 kHz WAV file. A short idle timeout exercises Parakeet unload and reload locally, without calling Codex. |

</details>

### Repository layout

- `src/main/` wires up Electron, IPC, window lifecycle, preferences and local history. `index.cjs` is the entry point, and `preload.cjs` exposes the renderer's bridge. Window menus, automatic chat actions, provider profiles, linked chats and model selection have separate modules.
- `src/renderer/` contains the floating panel and dashboard. Messages, quick settings, audio check, chat navigation, code block controls, history, materials and the mode editor each own their view state.
- `src/conversation/` builds model requests from prompts, modes and transcript context. `src/knowledge/` handles local document extraction and search.
- `src/providers/` contains the Codex, Claude Code, Antigravity and direct API adapters. `chat-routing.cjs` prepares chat handoffs independently of the connections and transports.
- `src/speech/` handles audio segmentation, transcription workers, echo suppression and speaker diarization. In `native/macos/`, the microphone and system-audio adapters own their capture resources and use the same segmentation logic. `native/windows/` contains the Windows capture helper. Linux audio capture runs in `src/speech/workers/capture-linux.cjs`.
- `src/shared/` holds branding and localization used across the app.
- `scripts/` contains build, signing and test commands and standalone tools. Build outputs and test reports go in `.build/`.
- `tests/*.test.cjs` are the offline JavaScript tests. Swift tests live in `tests/native/`, shared helpers in `tests/helpers/` and test doubles in `tests/fixtures/`. Run the checks in `tests/smoke/` separately.

### Interface translations

The locale registry and display strings are in [src/shared/locales.js](src/shared/locales.js). To add a language, register its BCP 47 code (for example, `zh-Hans`), native name, response-language name, and text direction. Add the message translations and the count forms returned by `Intl.PluralRules`. The two renderers, native menus and language picker share the registry. English source phrases are stable keys for existing messages. Across translations, keep the same `{placeholders}`. Pass keys and values separately when reporting errors so that open notices and saved answer failures can be displayed in the current language.

Built-in prompts live in [src/prompts](src/prompts). Edit the English Markdown file and run `npm run prompts:check` offline. For automatic translation, `npm run prompts:sync` and `npm run prompts:watch` send only built-in entries with missing or stale translations to your configured Codex model, which may run in the cloud. To import a translation offline, run `npm run prompts:apply -- ru modes/coding ./coding.ru.md`. Review the [Russian translations](src/prompts/locales/ru.json) before release. See the [catalog and profile guide](docs/prompts.md).

## Licensing

**Artem Vasilyev** is the author and copyright holder of the original Artёmio materials. **Artёmio** is licensed under the [GNU AGPL, version 3 only](LICENSE) (`AGPL-3.0-only`). See [copyright and scope](COPYRIGHT.md), [third-party notices](THIRD_PARTY_NOTICES.md) and [naming guidelines](TRADEMARK_POLICY.md).

You may fork and use Artёmio commercially under the AGPL without paying a licence fee to the copyright holder. The [licensing FAQ](LICENSE_FAQ.md) explains when to provide source code to recipients and remote users of modified versions.

To discuss other terms, such as distributing a closed-source derivative, contact Artem Vasilyev at [avslyv.io@gmail.com](mailto:avslyv.io@gmail.com).

Open **About Artёmio** to read the AGPL, access the [source code](./) for your version and review [third-party licenses](THIRD_PARTY_NOTICES.md). Packaged builds include an offline archive of the Artёmio sources.

Bug reports and feature requests are welcome in Issues. We are not accepting external patches at this time. See [Contributing](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Acknowledgements and third-party notices

Thank you to the teams behind [Electron](https://www.electronjs.org/) and [ONNX Runtime](https://github.com/microsoft/onnxruntime) for the desktop runtime and local model inference, and to the developers of [Codex App Server](https://learn.chatgpt.com/docs/app-server), [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) and [Antigravity CLI](https://antigravity.google/docs/cli/acp/) for the interfaces Artёmio uses.

Artёmio includes the Claude Agent SDK. You install Codex CLI, Claude Code and Antigravity CLI separately. The [integration notes](licenses/common/NOTICE.md#ai-tools-and-services) explain which tools and services each feature uses. Artёmio is an independent project. References to other products do not imply endorsement or partnership.

See the [component notices](licenses/common/NOTICE.md) for bundled software, separately downloaded model weights and their respective terms.

REA was a reference for interaction patterns. [REA repository](https://github.com/morluto/rea)

The MLX speech workers use [parakeet-mlx](https://github.com/senstella/parakeet-mlx) and [mlx-whisper](https://github.com/ml-explore/mlx-examples/tree/main/whisper).

Artёmio uses [Sherpa-ONNX speaker diarization](https://k2-fsa.github.io/sherpa/onnx/speaker-diarization/models.html), with pyannote segmentation and WeSpeaker voice embeddings.

The diagrams use Lucide and Feather icons. [Icon license](src/renderer/panel/diagram-icons.LICENSE.txt)
