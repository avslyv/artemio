<a name="readme-top"></a>

<p align="center">
  <a href="https://avslyv.github.io/getartemio/"><img src="docs/media/banner-en.png" width="100%" alt="Already paying for Codex or Claude Code? Get live AI help in meetings and interviews with no extra fee for Artёmio."></a>
  <!-- artemio:garland -->
  <br><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/garland.svg#still">
    <img src="docs/media/garland.svg" width="100%" alt="">
  </picture>
  <!-- /artemio:garland -->
</p>
<p align="center">
  <img src="assets/artemio.png" width="108" height="108" alt="Artёmio logo">
</p>
<h1 align="center">Artёmio</h1>
<!-- artemio:downloads -->
<p align="center">
  <a href="https://github.com/avslyv/artemio/releases/tag/v0.2.1"><img src="docs/media/version-en.svg" alt="Artёmio version v0.2.1"></a>
</p>
<p align="center">
  <a href="https://github.com/avslyv/artemio/releases/download/v0.2.1/artemio-0.2.1-darwin-arm64.dmg"><img src="docs/media/download-macos.svg" width="224" alt="Download Artёmio for macOS, Apple Silicon DMG"></a>
  <a href="https://github.com/avslyv/artemio/releases/download/v0.2.1/artemio-0.2.1-windows-x64-setup.exe"><img src="docs/media/download-windows.svg" width="224" alt="Download Artёmio for Windows, x64 EXE installer"></a>
  <a href="https://github.com/avslyv/artemio/releases/download/v0.2.1/artemio_0.2.1_amd64.deb"><img src="docs/media/download-linux.svg" width="224" alt="Download Artёmio for Linux, x64 DEB package"></a><br>
  <a href="https://github.com/avslyv/artemio/releases/tag/v0.2.1">All v0.2.1 downloads, including ZIP, tar.gz and ARM64</a>
</p>
<!-- /artemio:downloads -->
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
  <strong>Open-source AI assistant for meetings and interviews.</strong><br>
  Get real-time answers based on live transcripts, screenshots, and project files.
</p>
<p align="center">
  <img src="docs/icons/providers/codex.svg" width="89" alt="Codex">
  <img src="docs/icons/providers/claude.svg" width="138" alt="Claude Code">
  <img src="docs/icons/providers/gemini.svg" width="94" alt="Gemini">
  <img src="docs/icons/providers/ollama.svg" width="99" alt="Ollama">
  <img src="docs/icons/providers/lmstudio.svg" width="122" alt="LM Studio">
</p>
<p align="center">
  <strong><a href="https://avslyv.github.io/getartemio/">Website</a></strong> ·
  <strong><a href="https://github.com/avslyv/artemio/releases/latest">Download</a></strong> ·
  <strong><a href="https://avslyv.github.io/getartemio/guide/">Docs</a></strong> ·
  <strong><a href="https://avslyv.github.io/getartemio/#start">Guides</a></strong> ·
  <strong><a href="https://github.com/avslyv/artemio/releases">Changelog</a></strong> ·
  <strong><a href="https://github.com/avslyv/artemio/issues/new">Report a bug</a></strong><br>
  <strong><img src="docs/icons/flag-gb.svg" width="21" height="14" align="absmiddle" alt="">&nbsp;English</strong> ·
  <a href="README.ru.md" lang="ru"><img src="docs/icons/flag-ru.svg" width="21" height="14" align="absmiddle" alt="">&nbsp;Русский</a>
</p>

**“How does that work in our project?”** Ask out loud or type your question. Artёmio draws on the conversation, your project materials, and any screenshot you share. The answer appears right over your editor or meeting window.

<img src="docs/icons/chat.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;**Pick up where you left off.** Select the Codex or Claude Code account you already use in the CLI and continue an existing chat. Your plan’s usage limits still apply.

<img src="docs/icons/project.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;**Connect your project.** Add one or more project folders to a Codex chat and ask the AI to walk you through a module. Click **Live** to talk it over.

<img src="docs/icons/models.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;**Choose where your AI runs.** Run a model on your computer with **Ollama** or **LM Studio**, or [connect your own OpenAI-compatible API](#connect-models).

<img src="docs/icons/settings.svg" width="20" height="20" align="absmiddle" alt="">&nbsp;**Make Artёmio your own.** Create a code review mode, customize your standup notes, or build your own version from the [source code](src/).

<p align="center">
  <strong><a href="#quick-start">Quick start</a></strong> · <a href="#demos">Watch demos</a> · <a href="#connect-models">Connect a model</a> · <a href="#how-it-compares">Compare alternatives</a><br>
  <a href="#languages">Languages</a> · <a href="#controls">Shortcuts</a> · <a href="#limits">Limits</a> · <a href="#tech-stack">Tech stack</a> · <a href="#development-and-tests">Development</a> · <a href="#faq">FAQ</a>
</p>

## Where Artёmio can help

- **At standup.** “What does our notification module do if the email service times out?” Artёmio finds the retry logic in your code and explains how many attempts the module makes and how long it waits between them.
- **During an interview.** “How would you make 100 async requests in Python with at most five in flight at a time?” Artёmio shows you how to limit concurrency with `asyncio.Semaphore(5)` and explains when the sixth request can start.
- **In everyday life.** “Where did we leave off with the bot yesterday? I’ve got half an hour. What can we finish?” Open your existing Codex project chat in Artёmio and click **Live** to talk it through. The AI picks up the conversation from your recent messages and replies out loud.

## How Artёmio helps during a technical interview

The interviewer shares code on screen and explains the problem out loud. During a session, [one keyboard shortcut](#controls) sends both the screenshot and a transcript of the question to the chat.

[Watch the interview in English](docs/media/interview-en.mp4) · [На русском](docs/media/interview.mp4)

Find the fastest route in Python, then design a ride-hailing backend for up to a million trips a day. What if two drivers accept the same ride?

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

<p align="center">
  <a href="https://github.com/avslyv/artemio#top"><img src="docs/media/star.svg" width="520" alt="Star Artёmio on GitHub"></a><br>
  <strong>If you find Artёmio useful, consider <a href="https://github.com/avslyv/artemio#top">starring the repo</a>.</strong><br>
  It helps more people discover the project.
</p>

## Quick start

1. Install or build for [macOS](#macos-requirements), [Windows](#windows) or [Linux](#linux). On first launch, choose whether to allow microphone and screen access. Select **Next** to choose a provider or **Skip** to go straight to **Home**. After setup, the default speech model is **GigaAM v4** (about 242 MB).
2. In **Dashboard → Settings → Account**, [connect a model](#connect-models). For local answers, start Ollama or LM Studio on this computer and choose a downloaded chat model. For screenshots, choose a model with image support.
3. On **Home**, choose **New meeting** or **Continue project chat**. Select the materials profile next to the mode in the floating panel.
4. Choose **Quick settings → Check audio**. With everyone’s permission, click **Start session**. Try typing “How can I suggest a different deadline politely?” and press <kbd>Enter</kbd> or click the arrow next to the message field. Artёmio uses the latest exchange to suggest a reply. To save decisions afterward, select **Session → Generate notes**.

**Before sending to a cloud model**, check the selected profile and attachments. Even with local transcription, the provider receives the text and files included in the request. Switching providers can share previous turns. [What leaves the device](#data-and-account-usage)

### Project meetings

- In **Materials → Project dictionary**, select a profile and enter one mapping per line, such as `kube control = kubectl`. Changes save automatically. Use **Test dictionary** to check a phrase. Corrections apply locally to new speech. On Mac, local Whisper also gets a short spelling hint from the selected profile before transcription. Expand a correction to read the original recognition.
- Click the microphone and computer statuses next to **Start session** to test both inputs. They show the last test for the selected devices.
- Turn on **Quick settings → Speech autocomplete** and start a session. As you speak, a suggestion of up to two lines appears below the input, even with the chat collapsed. Words disappear as you say them. If you choose different words, Artёmio suggests a new continuation. Partial transcripts and suggestions stay out of chat history. When automatic replies are on, Artёmio waits for the suggestion and gives you at least six seconds to read it. If you resume speaking, both parts go out together. **Send** still works immediately.
- **Suggest corrections as I speak** is on by default within speech autocomplete. If you misspeak, try saying “I mean…” or “more precisely…” after a short pause. Artёmio offers just the missing detail and gives you six seconds to continue even if there is no suggestion. Common mix-ups about hash tables, stacks and queues are handled locally. When you repeat a statement you explicitly corrected in this chat in the last ten minutes, Artёmio can reuse that correction locally. Conflicting corrections are skipped. The autocomplete model handles other cases and can make mistakes. Suggestions never change the transcript or get sent on your behalf.
- **Forgot a term?** With corrections on, try “When a function calls itself, what’s that called?” Artёmio can suggest “Recursion” alone. Two matching definitions from your own speech allow a local lookup. Otherwise the model gets only the description. Vague clues may produce no suggestion.
- **Pauses and conclusions.** Slower speech, repeated words or “um” can prompt an earlier, shorter suggestion. After an explanation, try “To sum up…” for a one-sentence takeaway. With corrections on, Artёmio can also suggest a clarification if two recent statements directly contradict each other.
- **Reading along.** Artёmio recognizes a limited set of English and Russian paraphrases such as “for instance” for “for example”. It keeps signs, decimals and common units together, as in `−18 °C`. Context can help it recognize a misheard FIFO or LIFO in Russian. Recognition errors are still possible.
- **Use the other speaker’s question** is off by default. Turn it on to share the latest question from computer audio with the model (up to 240 characters from the last 45 seconds). For “What is recursion? Give an example.” Artёmio can suggest the missing example after your definition. It can also help with a missing reason or comparison.
- **Your vocabulary.** From the last 64 transcript entries within ten minutes in this chat, Artёmio picks up to five relevant terms or expressions you’ve used twice (120 characters total). It uses only microphone speech and saves no separate word list. If you’ve finished a phrase the same way twice, it can suggest that ending locally.
- **What the model receives.** A typical request includes your current phrase, up to four recent microphone utterances from this chat and the selected vocabulary. The profile dictionary is applied locally. Suggestions use extra requests. With Codex dictation, Codex also receives partial audio clips. For faster suggestions, use local transcription and a fast response model. Autocomplete is off by default and pauses while **Preview before sending** is on.
- Turn on **Preview before sending** under **Quick settings** to review the provider, text, history, instructions, images and project folders. Cancel to keep your draft. Screenshot transcription and the resulting question use separate confirmations. Automatic answers and notes also require confirmation. Search skips model-based query refinement. GPT Live and Codex dictation stream audio separately.
- Click the provider name under a reply, such as **Codex** or **Claude Code**, to see how long it took for the first words and the full answer to appear on screen. **Response time** starts at the end of the last recent utterance included in the request, if known, or at submission. Confirmation time is excluded. Expand **When Artёmio received the answer** to see when the text arrived from the model. These measurements appear directly if display time is unavailable. Measurements stay in local history.
- Click the token count below a reply to see how much of the request came from the prompt and context, how many tokens the model generated, and the API cost in US dollars. Cached input is already included. **≈** marks a local token estimate or an estimated cost. A dash means no price is available.
- **History → Tokens and cost** shows totals for today, the last 7 or 30 calendar days, or all time. Use the history filters to narrow the results. Each completed retry counts once, even when you switch back to another answer. Notes, transcript explanations and screenshot transcriptions also count. GPT Live, background tasks, stopped requests and old replies without usage data are excluded. Measurements stay in local chat history.
- Where available, Artёmio uses the provider’s figures. Otherwise it estimates tokens locally and uses [standard API rates](src/conversation/api-rates.cjs) for recognized models. If only some requests have prices, the panel shows how many are included. Subscription charges, special service tiers, and the price of tool calls can differ from these estimates.
- Open **History → Response time on screen** to see counts, medians and 95th percentiles by model for the filtered chats. Automatic replies start at the end of speech. Other replies start at submission. The app estimates display time using two successive animation frames and only counts replies with both first and final display measurements.
- Expand session notes and click a model-cited timestamp to reveal the transcript. Click **Back to note** to resume reading. A **Similar utterance** link indicates a local word match when a citation is missing.
- **History** searches all chats by default. If you have several profiles, choose one under **Context profile**. Select **Only chats with a transcript or notes** to hide text-only chats. Search terms can appear in different parts of the same chat. Select a result to open the utterance, notes or chat.
- History automatically shows text matches first, then chats labeled **Similar meaning**. Artёmio updates its local index in the background and reuses it from `history.sqlite` after a restart. Initial indexing may download multilingual E5-small (135 MB). Text search works even when the model is unavailable.

## FAQ

<details>
<summary><strong>Do I need a separate subscription or an API key?</strong></summary>

Artёmio is free. If you already signed in to Codex or Claude Code through the CLI, [select that account](#connect-models). Your plan’s limits still apply. If you use an API key, the provider’s rates apply.

</details>

<details>
<summary><strong>How do I work offline?</strong></summary>

Download a [speech model](#speech-model-downloads) and a chat model before going offline. Choose GigaAM, Whisper, or Parakeet for transcription and run the chat model on your computer with Ollama or LM Studio.

</details>

<details>
<summary><strong>Why does the transcript only show my side of the call?</strong></summary>

Open **Quick settings → Check audio** during the call. Watch the computer audio meter while someone else is speaking. On macOS, grant Artёmio [Screen & System Audio Recording permission](#permissions-and-signing) to capture computer audio.

</details>

<details>
<summary><strong>Can I get replies in a different language from the meeting?</strong></summary>

Yes. Choose the reply language under **Settings → General settings**. GigaAM v4 transcribes English and Russian. For other languages, [choose a speech model](#languages) that supports the language spoken in your meeting.

</details>

<details>
<summary><strong>What does a cloud model receive?</strong></summary>

Even with local transcription, a request can include transcript excerpts, screenshots, files, and chat history. Turn on **Quick settings → Preview before sending** to check the recipient and contents of each request. [More about data sharing](#data-and-account-usage)

</details>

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
| Interface and built-in prompts | English, Russian, Spanish, French, German, Italian and Brazilian Portuguese. [How to add a translation](#interface-translations) |
| Model replies | Auto, Same as interface, English, Russian, French, Spanish, German, Italian, Portuguese. Output quality depends on the model. |
| [GigaAM v4](https://huggingface.co/ai-babai/gigaam-v4-onnx) · default | Russian and English |
| [Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) | Multilingual detection. The model card lists 99 languages. You can also select any of the seven interface languages explicitly. |
| [NVIDIA Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) | Automatic detection across 25 European languages, including English and Russian |
| Document OCR | English and Russian |

### Speech model downloads

| Local model | macOS on Apple Silicon | Windows and Linux |
| --- | --- | --- |
| GigaAM v4 | 242 MB · CPU | 242 MB · CPU |
| tinyASR en-ru-uk | 39 MB · CPU | 39 MB · CPU, Windows only |
| Whisper large-v3-turbo | 1.6 GB · MLX | 1.04 GB · CPU |
| Parakeet TDT v3 | 2.51 GB · MLX | 670 MB · CPU |

Approximate sizes for a fresh download. Artёmio downloads the selected local model if missing, shows progress and offers a retry. tinyASR runs in a separate Rust worker. The other CPU models use sherpa-onnx. Pause recording and wait for pending speech before changing model or language. [Model files and versions](src/speech/speech-model.cjs)

**Codex dictation** is an experimental online option. It uses your Codex sign-in to send speech segments to ChatGPT’s undocumented `backend-api/transcribe` endpoint. If authentication or transcription fails, the rest of the recording uses local Parakeet, which may need to download first. The next recording tries Codex again.

## What it does

- **Personal suggestions.** Ask for an explanation, a short reply or a question about the terms on offer. Include your role, meeting goal and preferred tone in your instructions.
- **Meeting materials.** Ask about a slide or look up a detail in a document. After the call, generate notes with your own template and revisit the conversation in **History**.
- **Voice.** Use separate microphone and computer audio, echo suppression and optional speaker labels. On macOS, hear each sentence through the selected output as the answer arrives. With Codex voice access, use **GPT Live** for a two-way conversation.
- **Overlay.** Adjust opacity, text size, audio source and capture display. Privacy mode hides the Dock and menu bar icons on macOS and the taskbar button on Windows. Check [capture limits](#limits) before sharing your screen.
- **Files.** Attach text, PDFs, Office and OpenDocument files, EPUBs, scans or images. [Supported formats and limits](#limits)

Choose one of **19 built-in modes**, duplicate a preset or create your own instructions and notes template in **Dashboard → Modes**.

[Using quick actions, the meeting tracker and the local code runner](docs/meeting-tools.md)

### Built-in modes

| Use | Modes |
| --- | --- |
| General | General, Plain (nothing added) |
| Day-to-day work | Team meeting, Sales, Recruiting, Negotiations, Troubleshooting, Interpreter |
| Interviews | Interview, Behavioral interview, Coding interview, System design, Case interview, Recruiter screen |
| Study and assessments | Lecture, Online assessment, Exam, Exam practice, Project defense |

**Plain** skips mode instructions, user context and knowledge base search. Previously sent material stays in the conversation. If you selected project folders in Codex, their paths still go with the request.

<p align="center">
  <img src="docs/media/divider-download.svg" width="560" alt="">
</p>

## Windows

Run the x64 installer<!-- artemio:exe --> `artemio-0.2.1-windows-x64-setup.exe`<!-- /artemio:exe --> to install Artёmio for your Windows account and add it to the Start menu. Before reinstalling or removing Artёmio, quit it from the notification area. To run the portable build, extract the ZIP for x64 or ARM64 and open `artemio.exe` from the extracted folder. Signing depends on the [release configuration](docs/releases.md). Both formats include Electron, WASAPI capture, and the ONNX speech runtime.

- After initial setup with default settings, Artёmio downloads GigaAM v4 to `%APPDATA%\Artёmio\models`. The installer and uninstaller leave the cache and history in your user profile. [Other speech models](#speech-model-downloads)
- Windows 10 and 11 support the microphone and system playback from the default output. Windows 11 can also capture an individual application from **Dashboard → Settings → General settings → Audio**. If the microphone is blocked, enable access for desktop apps in Windows microphone privacy settings.
- [Connect a model](#connect-models) in settings, or install and sign in to [Codex CLI](https://developers.openai.com/codex/auth) or [Claude Code](https://code.claude.com/docs/en/quickstart). For the CLI options, Artёmio finds the native Windows executable. You can also set `ARTEMIO_CODEX` or `ARTEMIO_CLAUDE` to its full `.exe` path.
- Office, OpenDocument, EPUB, scan and PDF imports use Python 3 with the Windows launcher (`py.exe`). To import PDFs, install the PDF dependency with `py -3 -m pip install pypdf`.
- For local OCR, install Tesseract with English and Russian language data and make `tesseract` available on PATH. Scanned PDFs also require Poppler's `pdftoppm` on PATH.

To build the Windows app, install Node.js 22.16 or newer, npm, Rust 1.89.0 via rustup and the .NET 9 SDK, then run `npm ci`. For the installer, put NSIS `makensis` on your `PATH` and run `npm run build:windows:installer`. For portable ZIPs, use `npm run build:windows -- x64` or `npm run build:windows -- arm64`. The output is in `.build/windows`. These commands also support cross-building from macOS. To develop on Windows, build for the host architecture once to create the capture helper, then run `npm start`.

## Linux

On Debian, Ubuntu and Mint, install the downloaded x64 package<!-- artemio:deb --> with `sudo apt install ./artemio_0.2.1_amd64.deb`<!-- /artemio:deb -->. Use the `arm64` package for 64-bit ARM. Open **Artёmio** from the application menu. On other glibc-based Linux distributions, extract the `tar.gz` for your architecture and run `./artemio` from the extracted directory. The portable build requires the usual Electron desktop libraries and the PulseAudio tools `pactl` and `parec` from your distribution.

- The default GigaAM v4 download is cached in `${XDG_CONFIG_HOME:-$HOME/.config}/Artёmio/models`. [Other speech models](#speech-model-downloads)
- The app records the selected microphone and playback from the default output using PulseAudio or the PulseAudio service in PipeWire (`pipewire-pulse`). Start a new recording after changing the default output.
- Linux uses the Windows shortcut defaults. On Wayland, screenshot selection and global shortcuts depend on your desktop portals, and window placement is controlled by the compositor. The window can appear in screenshots and screen sharing. [Electron’s Wayland documentation](https://www.electronjs.org/blog/tech-talk-wayland)
- On KDE Plasma, **KWin blur** requests blur behind the floating panel on X11 and XWayland. Enable the Blur effect and install `python3-xlib`. For native Wayland, quit the app and run `artemio-wayland` or `./artemio-wayland` in the extracted archive. This optional Python 3 launcher creates a temporary Wayland endpoint for the Artёmio browser process and supplies the panel input region and KWin blur requests. Compositors without the blur protocol use a tint. Run `artemio --ozone-platform=wayland` to skip the launcher.
- In GNOME, install `python3-gi` and `gir1.2-adw-1` to follow Libadwaita’s appearance settings. Select **Same as system** in **Appearance**, then **Use system color** if available. The Debian package recommends these optional libraries.
- [Connect a model](#connect-models) in settings, or install and sign in to Codex CLI or Claude Code. Office, OpenDocument, EPUB, scan and PDF imports use `python3`. PDF import also needs `pypdf` available to that interpreter.
- For local OCR, install Tesseract with English and Russian language data and Poppler for scanned PDFs. On Debian and Ubuntu the packages are `tesseract-ocr`, `tesseract-ocr-eng`, `tesseract-ocr-rus` and `poppler-utils`.

To build the portable app, run `npm ci` with Node.js 22.16 or newer, then `npm run build:linux -- x64` or `npm run build:linux -- arm64`. Add `--deb` to also build the Debian package on a host with `dpkg-deb`. Output is in `.build/linux`. To develop on Linux, run `npm start` after installing the PulseAudio tools.

## macOS requirements

- A Mac running macOS 15 or later on Apple silicon.
- For building from source only, install Node.js 22.16 or newer, npm, Rust 1.89.0 via rustup, standalone CPython 3.12 and Xcode Command Line Tools (`xcode-select --install`).
- For Shortcuts and Spotlight actions, build the app with full Xcode selected, for example `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer make build`. Local builds with only Command Line Tools skip these actions.
- At least one answer provider. You can use [a local server or cloud API](#connect-models) or one of these CLI integrations.
  - [Codex](https://developers.openai.com/codex/auth), signed in on this Mac with the desktop app or a standalone Codex CLI.
  - [Claude Code](https://code.claude.com/docs/en/quickstart), with an available local sign-in or configured API provider.
  - [Antigravity CLI](https://antigravity.google/docs/cli/getting-started/), with a Google account signed in to the selected CLI profile.
- Internet access for cloud providers and the first download of a local speech model.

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

Click the connection status at the bottom of the dashboard or chat to see the active profile, account and model. For Codex and Claude Code subscriptions, the popover shows the remaining percentage and reset time for each limit the CLI reports. Select **Connection settings…** at the bottom to manage the connection.

Artёmio refreshes the model list when you open the picker and when Codex reports a quota change. If Codex switches your account to **Luna Reserve**, only that model appears. Once Codex confirms that regular access has returned, Artёmio restores your previous model if it is still available.

Open **Dashboard → Settings → Account** or choose **Connection settings…** from the provider menu. Choose from all ten providers there. API settings save automatically. Click **Connect** to apply them and choose a model. To use a model that an API server omits from its list, enter the exact model ID in the connection settings.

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

For a server on your local network, enter its private IP address, for example `http://192.168.1.20:11434/v1`. Click **Connect**, check the address in the warning and select **Allow HTTP** only if you trust the network. HTTP sends your API key, messages and images without encryption. Artёmio remembers your choice for that provider and address. Changing the IP, port or path requires a new confirmation.

Supported private ranges include IPv4 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) and IPv6 (`fc00::/7`). Hostnames other than `localhost` require HTTPS.

Artёmio stores API keys separately from chat history using operating-system encryption when available. Without protected storage, the key is held for the current run. Replace or remove it in connection settings. Changing an editable API address clears the old key unless you enter a new one.

**Existing Codex, Claude Code, and Antigravity chats.** In **Dashboard → Home**, select a provider and account profile, then expand **Continue in an existing chat**. The most recently updated chats appear first. Search by title and filter by date and project, or by date and source (Desktop or CLI) for Antigravity. You can also sort by title or put the oldest chats first. Select a chat and choose **Open in Artёmio**.

For Codex, Claude Code, and Antigravity CLI, you can also enter the full chat ID. Codex also accepts `codex://threads/…` links. The panel displays the messages sent through Artёmio.

### Antigravity profiles

1. Install the latest [Antigravity CLI](https://antigravity.google/docs/cli/getting-started/).
2. Select **Antigravity** in **Settings → Account**. **Automatic** uses the default CLI profile. Choose **Choose profile folder…** to add and select another Antigravity data folder.
3. Use **Open Antigravity app** to sign in on desktop or **Sign in to Antigravity in Terminal…** for CLI sign-in. Artёmio checks the selected profile when you return from the desktop app and reconnects after successful Terminal sign-in.
4. In **Dashboard → Home**, expand **Continue in an existing Antigravity chat**. Pick a Desktop or CLI chat from the connected profile and choose **Open in Artёmio**. You can also enter the full ID of a CLI chat.

Artёmio uses `agy acp` for replies and reopens its Antigravity chats from History with the profile that created them. `ARTEMIO_ANTIGRAVITY` sets the executable path. The default profile follows `ARTEMIO_ANTIGRAVITY_HOME`, then `AGY_HOME`, then `~/.gemini`. Google Gemini has its own API-key connection in the same settings.

Desktop chats appear with an **Antigravity Desktop** label when they are saved locally in the selected profile. Artёmio imports the chat on first open and continues from its context in a local copy under `artemio-imports/` in that profile. You can reopen that copy from History. The original conversation in Desktop is preserved.

<p align="center">
  <img src="docs/media/divider-terminal.svg" width="560" alt="">
</p>

## Terminal controls

**macOS DMG.** Open the disk image, run `Artёmio.pkg` and authorize the installation as an administrator. The installer places the app in Applications and creates `/usr/local/bin/artemio-cli`. You can run the command from any directory in the standard macOS terminal. No separate Node.js installation or shell configuration is required.

```sh
artemio-cli
artemio-cli launch
artemio-cli status --json
```

Run `artemio-cli launch` to open the desktop app with terminal controls enabled until it quits. If Artёmio is already running without `--enable-cli`, quit it first. Complete first-time setup in the app.

| Installation | Launch command |
| --- | --- |
| macOS, DMG installer | `artemio-cli launch` |
| macOS, ZIP in Applications | `/Applications/Artёmio.app/Contents/Resources/artemio-cli launch` |
| macOS, installed in your home folder | `~/Applications/Artёmio.app/Contents/Resources/artemio-cli launch` |
| Windows, PowerShell | `& "$env:LOCALAPPDATA\Programs\Artemio\app\artemio-cli.cmd" launch` |
| Linux, Debian package | `artemio-cli launch` |
| Portable build, from the app directory | `./artemio-cli launch` on Linux or `.\artemio-cli.cmd launch` on Windows |
| Source checkout, from the project root | `npm run --silent cli -- launch` |

Replace `launch` with the command you need. This example uses the DMG installation to record a meeting, ask about the transcript and save the chat.

```sh
artemio-cli status --json
artemio-cli new
artemio-cli mode meeting
artemio-cli record start
# When the meeting ends
artemio-cli record stop
artemio-cli ask "What did we agree on and who owns each action?"
artemio-cli export > meeting.txt
```

- Run `--help` for all commands. `chats`, `modes` and `models` list IDs for `chat ID`, `mode ID` and `model ID`. Use `export ID` to print another chat without switching.
- `open history` opens History. Use `show mini` for the small panel and `show full` to restore it. `hide` hides the windows and leaves recording running. Resume after `record pause` with `record start`.
- Use `artemio-cli ask - < question.txt` to keep the question out of shell history. Questions can contain up to 64 KiB of UTF-8 text. Sending uses the current chat context, new speech, queued attachments and screen settings. Confirm any preview in the app. The command waits for the answer. Run `cancel` in another terminal to interrupt it.
- Add `--json` for scripts. Results go to stdout and errors to stderr. Exit codes are 0 for success, 1 for connection or execution errors and 2 for invalid arguments. For a separate profile, set the same `ARTEMIO_DATA_DIR` for the app and CLI. You can also start the app from source with `npm start -- --enable-cli`.

The CLI uses a local socket or a Windows named pipe. While enabled, programs with access to `artemio-cli.json` in your profile folder can read chats and control recording. Keep that file private. Only `status` is available during an incognito chat. To turn off terminal control, run `quit` and reopen the app normally.

## Controls

**Auto Save.** Artёmio saves edits to modes, shared instructions, profiles, dictionaries, text entries, memories, themes, shortcuts and quick replies automatically. Check the status at the bottom of the sidebar. **Done** closes the editor. If a change fails to save, correct the highlighted field. Artёmio checks for pending edits before quitting.

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Keyboard navigation and current shortcuts | <kbd>F1</kbd> | <kbd>F1</kbd> |
| Next / previous area | <kbd>F6</kbd> / <kbd>Shift</kbd> <kbd>F6</kbd> | <kbd>F6</kbd> / <kbd>Shift</kbd> <kbd>F6</kbd> |
| Find in the current chat or Dashboard page | <kbd>⌘</kbd> <kbd>F</kbd> | <kbd>Ctrl</kbd> <kbd>F</kbd> |
| Command palette in Artёmio windows | <kbd>⌘</kbd> <kbd>K</kbd> | <kbd>Ctrl</kbd> <kbd>K</kbd> |
| Send message, queued attachments and new speech | <kbd>⌘</kbd> <kbd>Enter</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Enter</kbd> |
| Queue a screenshot | <kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>Enter</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>Enter</kbd> |
| Previous / next reply | <kbd>⌘</kbd> <kbd>←</kbd> / <kbd>⌘</kbd> <kbd>→</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>←</kbd> / <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>→</kbd> |
| Start / end recording session | <kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>S</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>S</kbd> |
| Hide / show all windows | <kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>H</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>H</kbd> |
| Capture screen and send (Quick Assist) | <kbd>Ctrl</kbd> <kbd>Option</kbd> <kbd>&#92;</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>&#92;</kbd> |
| Listen / Pause | <kbd>Ctrl</kbd> <kbd>Option</kbd> <kbd>L</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>L</kbd> |
| New chat | <kbd>Ctrl</kbd> <kbd>Option</kbd> <kbd>N</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>N</kbd> |
| Show / hide my notes | <kbd>Ctrl</kbd> <kbd>Option</kbd> <kbd>M</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>M</kbd> |
| Toggle screenshot transcription | <kbd>Ctrl</kbd> <kbd>Option</kbd> <kbd>T</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>T</kbd> |
| Show / hide panel | <kbd>Ctrl</kbd> <kbd>Option</kbd> <kbd>Space</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Space</kbd> |
| Focus question input | <kbd>Ctrl</kbd> <kbd>Option</kbd> <kbd>P</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>P</kbd> |
| Move panel (hold to keep moving) | <kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>arrow</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>arrow</kbd> |
| Scroll answers in Artёmio | <kbd>⌘</kbd> <kbd>↑</kbd> / <kbd>⌘</kbd> <kbd>↓</kbd> | <kbd>Ctrl</kbd> <kbd>↑</kbd> / <kbd>Ctrl</kbd> <kbd>↓</kbd> |
| Send a quick reply in Artёmio | <kbd>⌘</kbd> <kbd>1</kbd> through <kbd>⌘</kbd> <kbd>9</kbd> | <kbd>Ctrl</kbd> <kbd>1</kbd> through <kbd>Ctrl</kbd> <kbd>9</kbd> |
| Open Dashboard in Artёmio | <kbd>⌘</kbd> <kbd>,</kbd> | <kbd>Ctrl</kbd> <kbd>,</kbd> |
| Replay the latest reply | <kbd>Ctrl</kbd> <kbd>Option</kbd> <kbd>R</kbd> | — |

In **Dashboard → Settings**, press <kbd>⌘</kbd> + <kbd>F</kbd> on macOS or <kbd>Ctrl</kbd> + <kbd>F</kbd> on Windows and Linux to focus **Find a setting**. Type part of a label, choose a match with <kbd>↑</kbd> or <kbd>↓</kbd> and press <kbd>Enter</kbd> to jump to it. <kbd>Esc</kbd> clears the search. In **History**, the same shortcut focuses chat search. Use <kbd>↓</kbd> to move from the search field to the first result.

Under **Settings → General settings → On startup → What to open**, choose **Dashboard** (the default), **Last chat** or **New chat**. **Last chat** reopens the chat you had open when you quit, including your draft. **New chat** opens a blank chat and keeps the previous chat and draft in History. In mini mode, **Dashboard** opens your last chat in the widget. After a crash, Artёmio first tries to recover the interrupted chat.

The Artёmio widget stays above other windows. Choose **Widget** on Home or click the small window icon at the top right of the chat. Drag the widget by its title. Drag the lower-right corner to resize it. Double-click the corner to restore the default size. Artёmio remembers the position, width and separate heights for the collapsed and expanded widget. If the widget is visible when you quit Artёmio, it reopens in the same spot by default. This also applies when you start a new chat on launch. Incognito chats are excluded. To open the widget on every launch, turn on **Settings → General settings → On startup → Always open in mini mode**. The chat expands for replies. Press <kbd>Esc</kbd> or click the arrow to the left of the input to collapse it. Click the diagonal arrows to return to the full panel with the same chat and draft.

**Keyboard First** works in the chat and Dashboard. Press <kbd>F1</kbd> to see your current shortcuts. Use <kbd>F6</kbd> or <kbd>Shift</kbd> + <kbd>F6</kbd> to switch areas and <kbd>Tab</kbd> or <kbd>Shift</kbd> + <kbd>Tab</kbd> to move between controls. Use the arrow keys in toolbars and lists, <kbd>Home</kbd> or <kbd>End</kbd> to jump to either end, and <kbd>Enter</kbd> or <kbd>Space</kbd> to activate a button. Press <kbd>Esc</kbd> to close a dialog or go back.

- In the chat or transcript, use <kbd>↑</kbd> <kbd>↓</kbd> to select a message, <kbd>Enter</kbd> to reach its actions and <kbd>Esc</kbd> to return to the message.
- Among attachments, use <kbd>←</kbd> <kbd>→</kbd> to select a file and <kbd>Delete</kbd> to remove it. In the **@** file suggestions, press <kbd>Tab</kbd> to change the search folder and <kbd>Shift</kbd> + <kbd>Tab</kbd> to return to the draft.
- In the screen region picker, use the arrows to move, <kbd>Shift</kbd> with arrows to resize and <kbd>Option</kbd> or <kbd>Alt</kbd> for one-pixel steps. Press <kbd>Tab</kbd> to switch monitors and <kbd>Enter</kbd> to confirm.
- When the teleprompter follows your voice, focus the text and use <kbd>Option</kbd> + <kbd>←</kbd> / <kbd>Option</kbd> + <kbd>→</kbd> on macOS or <kbd>Ctrl</kbd> + <kbd>←</kbd> / <kbd>Ctrl</kbd> + <kbd>→</kbd> on Windows and Linux to move by one word.

**Command palette.** Press <kbd>⌘</kbd> + <kbd>K</kbd> on macOS or <kbd>Ctrl</kbd> + <kbd>K</kbd> on Windows and Linux in the chat or Dashboard. Type part of a command, select it with <kbd>↑</kbd> <kbd>↓</kbd> or <kbd>Page Up</kbd> / <kbd>Page Down</kbd> and press <kbd>Enter</kbd>. You can also use **More** in the chat or the command search button in the Dashboard.

**Window size.** Resize the panel down to 360 pixels. Below 590 pixels the transcript appears above the chat in split view. On Windows 11, hover over Maximize to choose a Snap Layout.

**Floating toolbar and layouts.** In chat, select **More → Floating toolbar**. Drag the dots on the left. The window button hides or shows the chat while recording, screenshot and privacy controls remain available. Open **Workspaces** in the command palette to save a named layout. Click **Apply** to restore the windows and tabs for the current chat. On Wayland the window manager controls placement.

**Background tasks.** Open **Background tasks** in the command palette. Describe the task, optionally attach up to six UTF-8 text files totaling 64 KB, then click **Start task**. The model receives the task, selected files and intermediate work. Chat history and project directories stay private by default. Return to this dialog to review requests when previews are on, cancel the task or copy the result. Up to three agents can work in parallel. Standard tasks expire on quit after up to four requests. Select **Long task** for up to 24 requests and local storage of progress, files and results in `tasks.json`. After a restart choose **Resume task**. Reopen the original chat for tasks using MCP.

If MCP is enabled, select the operations to allow for each task. The model can propose up to three calls. Check the server and arguments before approving each one. Switching chats or changing permissions stops agents using MCP. Previously completed actions still take effect.

**MCP for one question.** MCP is off by default. Open **Settings → MCP**, turn it on and click **Add server**. Artёmio supports both [standard MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

- For **Streamable HTTP**, enter an HTTPS endpoint without query parameters and an optional bearer token. Local servers can use HTTP on `localhost`, `127.0.0.1` or `[::1]`.
- For **stdio**, enter an executable path and one argument per line. Supply environment variables as a JSON object such as `{"API_KEY":"…"}`. Only add programs you trust. They run with your user permissions when you refresh the list or use MCP.

Review the address or command, approve the connection and select the tools, resources and prompts you want to allow. Initially none are selected. Click **MCP** in chat and enter a question. Choose an operation and enter JSON arguments, or leave them blank for the model to fill in. If you also let the model choose operations, it can propose up to four calls. [Review each call](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) and check the destination and arguments before clicking **Allow once**. Cancelling stops further steps. Earlier actions still take effect.

For selection, the model receives the question, descriptions and schemas of permitted operations and previous step results. This step excludes transcripts, chat history and attachments. The final request includes the usual chat context plus text or structured MCP results, up to 16,000 characters per call. Enable request previews to inspect what goes to the model. MCP is unavailable in incognito, Live and automatic replies. Artёmio does not import CLI server settings. When a reply uses MCP data, Codex asks you to review file changes even if the project allows automatic edits.

Settings stay in a local `mcp.json` file outside chat exports. The address, command and arguments are plain text. Use the separate field for tokens and environment variables. Artёmio uses OS encryption when available and keeps these credentials in memory until you quit otherwise. Refresh the list and review permissions after a connection or tool schema changes.

**[n8n and outgoing webhooks](docs/n8n.md).** Choose from 20 templates in **Settings → MCP → n8n workflows**. Save notes to Google Docs, Google Drive, Notion or Confluence. Send summaries to Telegram, Microsoft Teams, Discord or Airtable and tasks to GitHub, Jira, Linear, Trello, Asana, ClickUp or Todoist. Save replies as Gmail or Outlook drafts, post them to Slack or log session end times in Google Sheets. Click **Connect n8n** to use Google Calendar, Gmail, Outlook and Slack tools from chat. Webhooks work independently of MCP. You approve each delivery separately. Webhooks are off in incognito and Live.

**KDE Plasma.** With the .deb package and python3-gi installed, enable **Search chats in KRunner** in the Dashboard **⋯** menu. Try `artemio project` in KRunner. Search works while the app is running and pauses in privacy mode and incognito chats. Other apps with session D-Bus access can also search saved chats and see matching titles.

**Chat and transcript.** Click the two-column button next to **Chat**. Widen the panel to read the transcript alongside replies. Each side scrolls independently. Notes remain under **Session**. **Focus mode** keeps recording controls within reach. Click it again or press <kbd>Esc</kbd> to exit.

**Separate windows.** In the full panel, select **Chat** or **Session** and click ↗ beside the two-column button. You can move and resize each window independently. Both update live. Ask questions and start or pause recording in either window. <kbd>Enter</kbd> submits, <kbd>Shift</kbd> + <kbd>Enter</kbd> inserts a line break. Send or remove pending attachments in the main panel first. Click **Return to panel** or select the tab in the panel to dock it. Switching chats closes both windows.

**Desktop actions.** In Shortcuts on Mac, choose Artёmio and select **New chat**, **Start recording**, **Choose mode**, **Open History**, **Open Modes** or **Open Settings**. On macOS 26 or later these actions also appear in Spotlight. On Windows and Linux, use the app shortcut menu. Recording requires confirmation. Chat content stays out of the system index. The [launcher](src/main/desktop-actions.cjs) also accepts one of `--artemio-page=new-chat`, `--artemio-page=start-recording`, `--artemio-page=choose-mode`, `--artemio-page=history`, `--artemio-page=modes` or `--artemio-page=settings`.

Click **Hide Artёmio** (the crossed-out eye) at the top right of the floating panel or Dashboard to hide all windows. Use the **Hide / show all windows** shortcut to bring them back. Hover over the button to see your shortcut.

Customize shortcuts and quick reply prompts in **Dashboard → Settings → Keyboard shortcuts**. You can attach images or documents to each quick reply. Updates replace old defaults only when the new keys are free. **Restore defaults** applies the keys above.

By default, quick replies require focus. On macOS, the scroll shortcuts work while the floating panel is visible. On Windows and Linux, focus the panel first. Quick Assist uses the physical backslash key (**à** on Canadian–CSA).

**Appearance.** Open **Dashboard → Settings → Appearance** to browse 82 palettes and the three standard modes. Choose **Christmas** for falling snow in the chat background and a string of lights below the question field. The lights twinkle faster when the field has focus. Search by name or filter by light or dark. Click the current theme name above the search box to jump to its preview. Choose an accent from the swatches, use the color picker or enter a six-digit hex code. Your choice carries over when you switch themes. If Artёmio adjusts the shade for contrast, it shows the adjusted code. Select **Use theme color** to reset the accent. You can also adjust the floating panel’s text size and opacity here.

**Custom themes.** Choose **Create theme** to copy a built-in or saved theme. Give the copy a name and preview changes to the background, panel, text and accent using the color pickers or hex codes. The first edit automatically saves and applies the copy, resetting any separate accent override. The original stays unchanged. On a saved theme’s card, click the pencil to rename it or change its colors. To delete it, click the trash icon and confirm. Both actions work without switching to that theme. Custom themes travel with profile settings.

**Share themes.** In **Settings → Appearance**, choose **Export themes**, select one or more custom themes and save the JSON file. It contains only theme names, base palettes and the four colors. To add themes from someone else, choose **Import themes**, open the file, review the colors and select the themes you want. They appear under **My themes**. Artёmio skips exact matches and numbers new versions with the same name. Importing leaves your active theme and accent unchanged.

In **Appearance**, select **Use system color** if available to follow changes to your desktop accent. On supported Windows versions, choose Mica, Mica Alt or Acrylic under **Dashboard background**.

On macOS, open **Materials** and click the eye next to a linked file to preview the original in Quick Look. This action is unavailable when content protection is on.

**My notes.** Click **Notes** beside **Teleprompter** to type in a separate window during a meeting. Use **+** or <kbd>Cmd</kbd> + <kbd>N</kbd> for a new tab. Edit the filename at the top of the window. Artёmio saves your edits locally with this chat. Generating session notes leaves your files untouched and does not send their contents to the model.

Press <kbd>Ctrl</kbd> + <kbd>Option</kbd> + <kbd>M</kbd> on Mac or <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>M</kbd> on Windows and Linux to show or hide your notes from any app. The main panel can stay hidden. Show the editor again in the same chat to resume typing in the same tab with your cursor, selection and scroll position preserved.

Press <kbd>Esc</kbd> in the editor to hide your notes and return to the previous window. If the search bar, a menu or a confirmation dialog is open, the first press dismisses it. On Windows and Linux, the window manager controls which external window regains focus.

**Canvases.** Click the pencil next to **+** or press <kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>N</kbd> (<kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>N</kbd> on Windows and Linux). Each canvas opens in its own tab. Draw with the pen or highlighter, or add shapes, lines, arrows and labels. Hold <kbd>Shift</kbd> for squares, circles and horizontal or vertical lines.

Copy a screenshot and press <kbd>Cmd</kbd> + <kbd>V</kbd> on the canvas (<kbd>Ctrl</kbd> + <kbd>V</kbd> on Windows and Linux). On Mac, <kbd>Control</kbd> + <kbd>Shift</kbd> + <kbd>Cmd</kbd> + <kbd>4</kbd> copies a selected screen area directly to the clipboard. Circle a detail, highlight text or point to it with an arrow. The eraser removes only annotations. Use **Select and move** to drag or delete a screenshot. Drag a corner to resize it proportionally.

To paste an annotated screenshot into chat, press <kbd>Cmd</kbd> + <kbd>C</kbd> (<kbd>Ctrl</kbd> + <kbd>C</kbd> on Windows and Linux) on the canvas or click **Copy as image**. This copies the entire drawing without the grid or selection handles. Press <kbd>Cmd</kbd> + <kbd>V</kbd> (<kbd>Ctrl</kbd> + <kbd>V</kbd>) in the message field to attach the image to your draft without saving a file. While editing a label or title, <kbd>Cmd</kbd> + <kbd>C</kbd> copies the selected text.

PNG and SVG exports include the screenshot and its annotations. When importing a chat from JSON, include files to restore screenshots. By default, device sync transfers only the annotations. To sync screenshots too, select **Sent images, document text and canvas images** on both devices. This includes screenshots already saved on your canvases.

Use **Select and move** to drag objects, change colors and stroke widths, or resize shapes by their corners. Double-click a label to edit it. The eraser removes a whole stroke or object. Use the hand tool or hold <kbd>Option</kbd> while dragging to pan. Click **Fit drawing** by the zoom controls to bring the whole diagram into view.

The download arrow saves the entire drawing as a PNG. Choose **More → Export as SVG** for a vector file. Canvases stay editable in History and in chats transferred via JSON. History search matches names and labels.

Your first note starts as **TXT**. Select some text and change its font, size or color to switch to **RTF**. This format also supports alignment, lists and interactive checkboxes. The editor asks before removing formatting when you switch back to plain text. In **Markdown**, the toolbar inserts markup and the eye button opens a preview.

Drop files into the window or press <kbd>Cmd</kbd> + <kbd>O</kbd>. The editor opens copies of TXT and Markdown files. On macOS it also imports RTF with basic formatting. Images and complex RTF layouts are omitted. Use <kbd>Cmd</kbd> + <kbd>F</kbd> to find text and <kbd>Cmd</kbd> + <kbd>Option</kbd> + <kbd>F</kbd> to find and replace. On Windows and Linux, use <kbd>Ctrl</kbd> for <kbd>Cmd</kbd> and <kbd>Alt</kbd> for <kbd>Option</kbd>.

In **History**, choose **My notes** next to a chat or search by filename or text. Click the download arrow or press <kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> to export the selected file. The chat’s TXT export includes the text of every note. JSON also preserves formatting. Incognito notes stay in memory until you leave the chat and cannot be exported.

Artёmio hides this window for its own screenshots and always requests capture exclusion on macOS and Windows. Other apps may still capture it. Share a specific window if you need to keep notes private.

**Teleprompter.** Open **Chat → Teleprompter**. Paste your outline and click **Done**, or drop a TXT, DOCX, or PDF file into the left pane. The conversation stays visible on the right. Artёmio saves the script locally with this chat and keeps it out of AI requests.

**Write a speech from files.** Choose **Write with AI** in the teleprompter editor. Add one or more files, such as a PPTX or ODP presentation and supporting notes in DOCX, Markdown, or TXT. Legacy PPT, DOC, XLS, and RTF files require LibreOffice. Check **Slides** to get one passage per visible slide or PDF page in order. Uncheck it to use the file as background material. If you only add documents, AI organizes the speech into sections by topic.

**Include visuals** is on by default for models that accept images. When you click **Generate speech**, the model receives the extracted text, your preferences and full images of the pages marked **Slides**. It can use photos, chart labels and trends, and connections in diagrams. You can also add a PNG or JPEG as a slide. Clear **Include visuals** to send only text. Supporting documents contribute text only. Your chat history and current script stay out of the request.

Artёmio renders slides locally. PowerPoint and ODP require LibreOffice for visual analysis. Rendering PDFs uses the built-in tools on macOS and Poppler on Windows and Linux. Each file can be up to 20 MB, with up to 100,000 characters across all files and up to 64 MB of files marked **Slides** for visual analysis. Artёmio sends up to eight slide images per request. If request preview is on, you can review each group before sending.

Optionally specify the audience, duration and points to emphasize before generating. Review and edit the draft, then click **Use script** or **Replace script**. Your current script stays intact until you do.

Click ▶ to start auto-scrolling. Use the slider to change the speed and **A−** or **A+** to adjust the text size. Scrolling manually pauses playback. Click the pencil to edit your script or append text from another file. Click **Teleprompter** again to hide the pane.

Click the microphone **Follow my voice** to scroll as you read. When you pause, the last matched word stays in place. Click a word to continue from it. The marker button toggles highlighting. Hiding the teleprompter releases its microphone. Speech is recognized locally with GigaAM v4 using the system default microphone. The first use may download the model. Following a script does not start a recording session or add speech to the transcript.

Use the page button to switch between the document layout and enlarged text. PDF pages require Poppler (pdftotext and pdftoppm). Word, PowerPoint, Excel, RTF and OpenDocument also require LibreOffice. Page copies are stored locally as PDFs. Fonts and line breaks may change during conversion. For scans without a text layer, switch to OCR text for voice tracking. Notes can be added before or after a document. Editing its contents in the script removes the page layout. Pasting retains available text styles including colors and highlights. Import the file itself for complex formulas and tables.

<details>
<summary><strong>Recording, speaker labels and session notes</strong></summary>

- **Start session** begins recording. <kbd>Enter</kbd> sends your message, attachments and new speech. The Send shortcut also works outside Artёmio. **End session** stops capture. Use **Generate notes** or **Update notes** in **Session**. To automate this, enable **Settings → General settings → Answers → Generate notes when ending a session**. It is off by default. When enabled, the provider receives new transcript fragments and any existing notes.
- Before saving notes, Artёmio checks Cyrillic words for stray letters from other scripts. It allows Latin letters in names and technical terms. If the transcript cannot resolve a suspected typo, Artёmio may send the affected words and short excerpts to the same provider in one extra request. Request preview applies to this step too. If the check fails, your previous notes stay intact.
- Starting a recording session opens **Session**, with the live transcript and notes side by side. You can select and copy text from the transcript. Press **?** next to an utterance to open an explanation in a dialog over the session. The reply stays below the utterance. Press **?** again to read the saved explanation, or choose **Regenerate** in the dialog to get a new one.
- **Automatic replies** are off by default. Enable them in **Quick settings** or **Dashboard → Settings → General settings → Answers**. Artёmio waits for transcription and a pause of about two seconds, adapting to the conversation. It can skip filler words and unfinished remarks. If someone starts speaking again, it waits.
- **Dashboard → Settings → General settings → Audio → Echo suppression** is on by default. Artёmio reduces computer playback picked up by the microphone before transcription. After transcription, it compares overlapping speech from both inputs. When the microphone duplicates a participant’s sentence, Artёmio keeps the computer audio transcript and its speaker label. Short responses and later repetitions stay in the transcript. Pause Listen to change this setting.
- **Dashboard → Settings → General settings → Audio → Speaker diarization** adds numbered labels to computer audio. Enable it before Listen. Choose **Pyannote Community-1** (default, 34 MB), **Sherpa-ONNX** (33 MB) or **FluidAudio / Core ML** (Apple silicon Macs, 14 MB). Models download on first use and run locally. Speech can appear without labels during setup. Artёmio matches voices using speech without overlaps and keeps the numbers across pauses. GigaAM uses word timing when available. Other recognizers receive each speaker’s audio separately.
- **Refine speakers after the meeting** is optional with any of these models. Community-1 reviews longer blocks of computer audio in memory. When you select **End session**, Artёmio reconciles speaker numbers across blocks before generating notes. It keeps the text and microphone entries unchanged. Pausing keeps the review pending. Switching chats, disabling the feature or quitting discards the pending review. There is no additional recording file. A later meeting may assign different numbers.
- **General settings → Audio → Hardware acceleration** is on by default. Echo suppression uses SIMD instructions to check several playback delays at once. Community-1 can use a local accelerator to compare voices during a meeting and when refining speaker labels. Once the live model loads, its settings show the selected provider. If acceleration fails, Artёmio retries on the CPU. Restart Artёmio after changing this setting. Semantic search and reranking share this switch. On macOS, the E5 search model always runs on the CPU. Speech recognition and interface rendering have separate settings.
- On macOS, turn on **Speak answers** and choose an **Audio output** in **Quick settings** or **General settings → Answers**. Artёmio reads completed replies using a local macOS voice. Click the speaker button below a reply to hear it again, or press <kbd>Ctrl</kbd> + <kbd>Option</kbd> + <kbd>R</kbd> for the latest reply in the current chat. Playback stops when the output disconnects or the other speaker resumes.

</details>

<details>
<summary><strong>GPT Live and voice settings</strong></summary>

- **Talk to GPT Live.** Select Codex and click **Live** next to the message field. Speak when the status reads “Microphone on”. GPT replies aloud and both sides of the conversation appear in the chat. Click the microphone to mute or unmute. Click **End Live** or send a text message to continue typing in the same thread. Hiding the panel ends the call.
- Choose **Quick settings → GPT Live voice** before a call. If the picker says this also changes your ChatGPT voice, the choice is saved to the connected ChatGPT account. Older Codex versions save the choice in Artёmio only. End an active call before changing voices.
- **Files during Live.** Attach a screenshot or files, leave the message field empty and press <kbd>Enter</kbd> to share them without ending the call. Codex reads images and summarizes large document batches in a separate request. Live receives text. Sending a typed message with the files ends Live and switches to text chat.
- Live pauses session recording and stops local speech playback. Click **Resume recording** or **Start session** to switch back to the overlay assistant. Your automatic reply and playback settings stay in place.
- Live requires voice access through Codex. It uses your system default microphone and audio output, sending microphone audio to OpenAI over WebRTC. Artёmio starts the call with the mode instructions, enabled user context and recent chat messages within the Codex limit. This may include text from previously sent documents. Live does not automatically share system audio, screenshots, drafts, queued attachments or unsent transcript entries. Artёmio saves Live captions without recording the call audio.

</details>

<details>
<summary><strong>Screen context during conversations</strong></summary>

In **Quick settings → Always use screen context**, select one or more monitors, one screen region or one application window. This setting is independent of **Screenshot source** and starts off. Hover over a monitor name to identify it. The counter next to Screenshot shows how many sources are supplying frames. Monitor and region selections persist across restarts. For a window, capture pauses until you select it again.

- For a selected window, **Include selected text** and **Include the full active document** start off. For manual questions, Artёmio reads the requested text through system accessibility services and always shows it for review, including for text-only models. Each field is limited to 100,000 characters. The preview explains when text is unavailable.
- Grant Accessibility access on macOS. If the editor supplies only a document path, choose that same file in the system dialog. Artёmio then rereads the saved file for each question. Unsaved edits may be missing. Windows uses UI Automation. Linux on X11 uses AT-SPI for the active window. Availability depends on the editor. Window text is unavailable on Wayland.
- Artёmio keeps window text out of stored prompts, retries, automatic replies, incognito chats, Plain mode and screenshot transcription. The provider may retain the submitted text and the answer may quote it.

- Set **Screen history** to 5–180 seconds for all selected sources. The default is 30 seconds. The setting persists across restarts. Shortening it immediately drops older frames. The compressed frames share a 64 MiB limit. With active video, earlier samples can be farther apart and the available history shorter.
- While the app runs, Artёmio keeps frames and recognized text in memory, even with the microphone off or the window hidden. It uses the same local semantic model as the knowledge base. First use may download 135 MB. When the model is unavailable, keyword and diagnostic matching still work.
- If the presenter already switched windows, ask “Why did the code crash?” Artёmio searches recognized text from the selected sources up to the question time. A confident match adds one earlier frame labeled with the source and time. Only frames processed so far are searchable. Small text and fast changes can lead to missed matches. macOS uses Vision. Windows and Linux require Tesseract with eng and rus language data. Frame selection by time still works without OCR.
- Ask any question. Artёmio uses the submission time for text and the utterance time for speech. If the presenter says “here” and switches windows, it looks for the last frame before “here”. Speech engines without word timestamps use the position in the utterance to estimate the time. “On the left” helps narrow the area and “previous” looks for the view before a change.
- Temporary thumbnails under the transcript and next to the answer show sources and times. A yellow ring indicates a possible visible pointer and a dash marks a likely selection. Click to enlarge. Hidden pointers or small code can make the match uncertain.
- Questions and automatic replies can send a frame or crop from each available source you selected and an earlier view for comparison to an image-capable model. Enable **Preview before sending** to review them. Your provider may retain the submitted data. Artёmio keeps the buffer out of saved chat history and retries. Manual images take priority. Screenshot transcription, GPT Live and notes do not receive buffered frames.
- Click the counter and choose **Stop screen context** to stop capture and clear the buffers. Changing chats or displays, locking the computer and quitting also clear them. macOS requires screen recording permission. On Linux, continuous capture is available on X11.

</details>

<details>
<summary><strong>Screenshots, file search and attachments</strong></summary>

- Open **Quick settings** in the floating window to choose the microphone and screenshot source, change window opacity and text size, toggle **User context** or **Knowledge base**, and open **Manage context…**. Turn off **Queue multiple screenshots** to keep only the latest captured screenshot alongside attached files.
- In **Quick settings → Screenshot source**, choose a monitor, **Select a region…** or **Choose a window…**. Drag across one monitor to mark a rectangle, or click a window thumbnail. <kbd>Esc</kbd> keeps your previous selection. Use **Screenshot** or its shortcut to attach a fresh image each time. The panel temporarily disappears for monitor and region captures.
- As soon as you select a region, Artёmio suggests a name. Keep it or type your own and click **Save**. Click **Skip** to use the region without adding it to the list. You can still choose **Save region…** later.
- Hover over a saved name in **Screenshot source** or **Screen context source** to see a blue outline around the region on its monitor. Move the pointer away to hide the outline. Click the name to switch regions. The two lists share saved regions and keep independent selections.
- Select a saved region and reopen the same list to choose **Edit region…**. Drag inside the outline to move it, or drag an edge or corner to resize it. Click **Save** or press <kbd>Enter</kbd> to apply the change everywhere this region is selected. Click **Cancel** or press <kbd>Esc</kbd> to keep the original bounds.
- The same list offers **Rename region…** and **Delete region**. Deleting from **Screenshot source** restores the previous monitor setting. Deleting from **Screen context source** stops continuous capture. If both use the same region, the other source keeps the crop without its name. Screenshots you’ve already attached stay in the chat.
- A region stays fixed on its monitor. If you change the resolution or rotate the monitor, select the region again. A window capture follows that window as you move it. Select the window again after closing it or restarting Artёmio. On Wayland, the system picker handles screen sharing.
- Drag files onto the panel or paste a screenshot into the message field. The paperclip accepts multiple documents and images.
- If a local file changes after attachment, a manual send in the same session offers to go back, send the attached copy or load the new version. You review the new version before sending. After a restart, the attached copy remains available.
- Type `@` in the message field to find and attach files. Artёmio shows matches from the chat's current folder first, then searches the computer once you type two characters. Use **Change folder…** to set the starting folder for the chat. Wrap names with spaces in quotes, as in `@"Project notes"`. Select a suggestion with the arrow keys and <kbd>Enter</kbd> or click it. The selected file is queued for your next message, including in API chats.
- To send the current screen and recent speech together, use **… → Quick Assist · send screen and speech** or its keyboard shortcut. To add a screenshot automatically to typed questions without attachments, enable **Include screen with typed questions** in **General settings → Answers**. It is off by default. With a text-only model, Artёmio sends the question without taking a screenshot.
- To check what was included, enable **General settings → Answers → Show request details under questions**.

</details>

<details>
<summary><strong>Switching models, brief replies and retries</strong></summary>

- Suggested follow-up questions use the language of the conversation. If the chat starts with just numbers, such as `2+2` and `4`, the questions use the interface language.
- Once the response is complete, you can switch providers by clicking the name next to **Model**. The provider name stays with each finished response.
- Open **Model** or **Dashboard → Settings → Account** to choose a model, reasoning effort and answer speed. Claude Code supplies the model list and the options for each model. Hover over the provider label on a Claude Code answer to see the model ID reported by the CLI. Fast mode can use additional credits. Artёmio reports when Claude Code confirms that a Fast request used standard speed.
- Click **Stop answer** to interrupt generation. Click **Pause** to pause recording without ending the session. Use the arrows beneath the answer to browse earlier replies.
- Click **⚡** beside the privacy icon in the bottom toolbar and choose **Always answer briefly** or **Auto**. Brief answers are off by default. Your choice applies across chats. **Auto** looks for quick follow-ups, changes of speaker, a long wait for the first words, or a request for brevity. A pause or a request for more detail restores normal reasoning.
- While waiting for the first words, choose **⚡ → Stop and retry with a brief answer** to resend just this question. The icon gets an outline after ten seconds. A retry can use additional credits and keeps your preference for future messages.
- For brief answers, Artёmio asks the model to lead with the answer and lowers reasoning effort for that turn when supported. The instruction stays out of the conversation. Linked chats only use lower reasoning when available. The provider's Fast setting stays unchanged. Brief answers use keyword search for the knowledge base. Notes, recaps, email drafts and fact checks keep their usual settings.
- Click a screenshot thumbnail to open a larger preview. Under any finished response, use the copy button or choose **Retry request** from the **···** menu. Repeating an earlier request sends it at the end of the chat. Repeating the latest request adds an answer version.
- **Conversation branches.** Click **Branch from here** to the left of a question or below a finished answer. A separate chat opens with the conversation up to and including that message. If an answer has several versions, the branch keeps the one on screen. Ask a new question to continue. The original chat stays unchanged.
- Switch branches in the list above the conversation or click the parent chat’s title at the branch point. Each branch appears in **History**. It includes only messages available in Artёmio and the attachments sent with them. Drafts, notes, session transcripts and project folder access stay with the original chat. Branching is unavailable in incognito chats.
- To delete a branch, click the trash icon next to its name in the list and confirm. Its child branches move up one level and keep their messages. If you delete the open branch, Artёmio returns to its parent chat.

</details>

<details>
<summary><strong>Modes, profiles and document search</strong></summary>

- Open **Mode** to select a mode or toggle **Transcribe screenshots**. In **Dashboard → Modes**, edit a mode and its notes template, duplicate the current draft, or create a mode from scratch. Use **Restore defaults** to restore the selected built-in mode's original name, instructions, and notes template. Use **Make active** to try a copy in chat. The preview shows the instructions assembled for an Artёmio chat. Under **Shared prompts**, edit the assistant instructions, screenshot transcription instructions, or the prompt for **Fulfill request anyway**. Use **Restore defaults** beside a field to restore just that prompt, then click **Save instructions**.
- Open **Dashboard → Context** to manage user context and the knowledge base for each profile. Existing documents and new chats use **Global** by default. Create a profile for a project or task, then choose it next to the mode in the chat toolbar. Each chat remembers its profile.
- Under **User context**, choose **Add files to user context…** or **Paste text…** to add your résumé or a project overview. When user context is on, Artёmio includes the full text of the selected files and notes in the chat instructions. Both sections accept the same file formats as chat attachments.
- Under **Profile memory**, save a fact or decision of up to 1,200 characters. In chat, select part of a reply and click the bookmark below it. The bookmark automatically adds the selection to the current profile’s memory. With no selection, it uses the entire reply. If it exceeds 1,200 characters, shorten it in the editor. Edits save automatically. You can edit an entry, uncheck it to pause it or remove it.
- Optionally turn on **Save memories automatically** for a profile. With the knowledge base enabled, after a successful reply Artёmio uses local rules to collect up to three short statements from your typed message, such as “I prefer short answers.” Rules skip questions, quotations and some sensitive data. They can miss details. Review entries marked **Saved automatically**. This feature ignores attachments, window text, transcripts and model replies.
- Incognito chats skip profile memory lookup and collection. Deleting, disabling or changing an entry invalidates a pending preview that uses it. To prevent automatic relearning, Artёmio keeps a local fingerprint of a deleted or corrected statement. You can still add it manually. Deleting a memory leaves the original chat messages in place.
- Choose **Add files to the knowledge base…** to select manuals or reference guides. Keyword and semantic search run on your device. When you add your first file or memory, Artёmio builds a local index using [multilingual E5-small](https://huggingface.co/intfloat/multilingual-e5-small), with a one-time 135 MB download. Keyword search stays available during setup. The first semantic document search downloads [mMARCO MiniLM](https://huggingface.co/cross-encoder/mmarco-mMiniLMv2-L12-H384-v1) (119 MB) in the background and verifies its checksum. Keyword search and E5 continue working if the second model is unavailable. The Context page shows the status of both models. If MiniLM fails, Artёmio retries on the next search after a delay of 30 seconds to 5 minutes. You can retry indexing if some documents failed.
- Choose **Add folder…** to import supported files from the folder and its subfolders. Expand the tree to review files. Uncheck a file or a whole folder to exclude it from search. Artёmio skips hidden names, symbolic links and macOS app bundles. Only folders with imported files appear.
- Artёmio checks linked files at startup and in the background. It picks up edits, new files, renames and moves within the selected tree. It can also follow a renamed root or standalone file in the same parent folder. If an original is unavailable, the last saved copy remains searchable until you uncheck or remove it.
- Older imports need a one-time link. Choose the original folder again with **Add folder…**, or use **Link original…** next to a standalone file. Links stay on this device. Exported profiles contain copies and relative paths.
- **Obsidian.** Under **Context → Knowledge base**, click **Connect Obsidian…** and choose a local vault or a single subfolder. No plugin is required. Artёmio reads only `.md` files, including their properties and tags, and keeps the local index up to date. It skips attachments, hidden folders (including `.obsidian` and `.trash`) and symbolic links. Uncheck private notes or entire folders to exclude them from search.
- With **Knowledge base** on, ask a question as usual or name a note in your message, for example “When is the release according to [[Plan]]?” For duplicate titles, specify a path such as `[[Projects/Plan]]`. Artёmio selects one passage per referenced, checked note, up to five per request. It does not follow links inside notes. The model receives excerpts and their paths relative to the selected folder.
- Incognito chats skip Obsidian. Deleted and unavailable notes are excluded from search after a refresh. You can remove the cached copies from the knowledge base. Remove the root folder from the list to disconnect a vault. The original files stay on disk. Profile exports omit the Obsidian index and note contents. Earlier excerpts may remain in conversations.
- **Save meeting notes and tasks to Obsidian** is off by default. Choose a connected vault for this profile, even an empty one. By default, Artёmio saves newly generated session notes and tasks from **Team meeting → Tasks** in one Markdown file per chat under `Artemio/Meetings/`. Repeated saves keep manual edits and checked tasks. Tasks with the same wording appear once. Search settings are separate. Choose **Disabled** to stop future writes and keep existing files.
- Use **Choose folder** next to **Meeting notes folder** and **Task folder** to pick locations within the selected vault. For example, choose `Work/Meetings` for notes and `Work/Tasks` for checklists. Artёmio creates a separate checklist for a chat when it has tasks. Choose **With meeting notes** to keep tasks in the same file again. Changing folders affects future saves and leaves existing files in place. If you move a folder, select it again.
- Turn on **Save each task as a separate note** to create one Markdown file per task in the task folder, even when both folders are the same. Each note contains a checkbox and a link to the meeting note. If you use **Tasks** first, Artёmio creates the meeting note and fills it in when you generate notes. The same task in another chat gets its own file. This setting applies to future saves and leaves earlier checklists in place.
- For hands-free note taking, turn on **Generate notes at the end of each session in all profiles**. This sends new transcript fragments and previous notes to the selected provider when the session ends. With this setting off, you can still generate notes manually. Saving them to Obsidian requires no extra model request. If your vault syncs, its normal sync settings apply.
- Search checks the text and code in every selected branch. A folder name helps narrow results when the content matches. A stronger match elsewhere can still appear. Ask to search “only in Module 2” for a strict limit. Sources include paths such as `Calculus/Module 2/Lectures/Limits.pdf`, starting at the selected folder. Ask “Which files are in the Calculus folder?” to get a listing of searchable files, subject to the excerpt limit. Removing a folder from Artёmio leaves the originals on disk. If the specified folder is unchecked, search skips similarly named folders. Moving a file into an excluded folder also excludes the file.
- With **Knowledge base** on, Artёmio searches the selected profile’s documents and enabled memories using your typed question. If the question is blank, it uses the last utterance in the request, then screenshot text if no speech is available. The provider receives up to five excerpts. Automatic and brief replies use keyword search only.
- For short questions, including a single meaningful word, MiniLM checks nearby document passages. Search considers meaning, names and the requested fact. For example, a price needs to refer to the requested plan. This check can return one document excerpt or none. Artёmio evaluates profile memories separately.
- Artёmio indexes long passages in smaller token windows. On PDF import, it also runs OCR on scanned pages whose only selectable text is a page number. Reimport older scans if their text is missing.
- **Knowledge base sources** labels saved entries as **profile memory**. Turning off the knowledge base or choosing **Plain** stops retrieval from documents and memories. Previously sent excerpts may remain in linked chat history even after you remove a memory. Each answer version keeps its own source list. Artёmio rechecks access to selected materials before sending a request.
- **Refine search queries with the selected model** is off by default. If you enable it, the selected provider receives an excerpt of the query and suggests alternative search phrases when both local keyword and semantic search find few matches. Artёmio skips refinement when request preview is on. A refined phrase with several matching terms can retrieve a manual note if a file in the same profile supports it. An automatic memory must match the original question.

</details>

<details>
<summary><strong>Code, diagrams and chat history</strong></summary>

- Code blocks get syntax highlighting automatically. After a response finishes, click the language label on a code block to open **Code language**. **Remember for this chat** sets the preferred programming language for future code in that chat. **Regenerate** sends the block to the selected provider for translation into another language, adds the result to **Code history**, and remembers that language for the chat. The original remains available in **Code history**.
- Artёmio asks the model to identify distinct paths automatically. When the model marks multiple paths in an architecture diagram, select a scenario above the diagram to highlight its components and connections. You can zoom and drag the diagram. Database schemas show tables, keys and references.
- Open **Find in chat** from the **···** menu or use its shortcut while Artёmio has focus. Press <kbd>Enter</kbd> or <kbd>Shift</kbd> + <kbd>Enter</kbd> to move between highlighted matches and <kbd>Esc</kbd> to close the search.
- In **Dashboard → History**, search chats, notes, and transcripts. **Current chat · TXT** saves a readable copy. **Export JSON…** lets you select chats to transfer. **Import JSON…** adds independent copies of selected chats from a chat or profile export. Use **Edit** to export or delete selected chats. Linked sessions can open in the corresponding Codex or Claude Code client.
- To quit, choose **··· → Quit Artёmio** in the top right of the Dashboard or the bottom left of the floating panel.
- **…** contains Quick Assist, Transcript, Notes, New chat and Dashboard. On macOS, the menu-bar icon also opens the Dashboard when Privacy mode is off. Use the eye icon to turn Privacy mode on or off. The panel stays open.
- Choose **Home → Incognito** or **… → New incognito chat** for a chat without local history. Ending a recording leaves the chat open so you can review the transcript and generate notes. Closing the chat, switching chats or quitting Artёmio discards the conversation, draft, attachments, transcript and notes.
  - Incognito chats stay out of search, statistics, exports, profile memory and crash recovery. The teleprompter imports documents as text. Privacy mode for screen sharing works independently.
  - Providers may retain data you send. A crash can leave temporary files from audio processing, document conversion or Antigravity.
- In a regular chat, **New chat** (also <kbd>⌘</kbd> + <kbd>N</kbd> on macOS and <kbd>Ctrl</kbd> + <kbd>N</kbd> on Windows and Linux) leaves an already fresh chat in place, preserving its draft and queued images.

</details>

<p align="center">
  <img src="docs/media/divider-limits.svg" width="560" alt="">
</p>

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

**Long conversations.** Artёmio estimates the input size and reserves room for a reply. When the provider gives no limit, it plans for 8,192 tokens for text or 16,384 for requests with images. The actual model limit may differ.

When space runs low, Artёmio keeps recent exchanges together and quotes excerpts from earlier messages or skips them. If needed, it reduces search results and removes older whole utterances. Preview and request details show these changes. The full local conversation stays intact. For an Artёmio chat, the app may start a new provider thread with a shorter history. Linked external chats stay on their original thread.

The app keeps the current question, explicit selection and attachments intact. If the request still looks too large, choose **Go back** or **Send anyway**. Automatic replies stop before sending that request. A rejected request leaves speech and attachments available for the next question. [Context sizing](src/conversation/fit-context.cjs) · [Transcript selection](src/conversation/transcript-window.cjs) · [Request limits](src/conversation/session-request.cjs) · [Claude Code input](src/providers/claude/print-request.cjs)

**Files and OCR.** Import UTF-8 text or UTF-16 with a byte-order mark, including files with no extension. Supported documents include PDF, DOCX, XLSX, PPTX, Office templates and macro-enabled variants, OpenDocument and EPUB. For PDFs, Artёmio reads the text layer first and runs OCR only on pages with no text. It can miss words inside images on a page that already contains text.

OCR accepts PNG, JPEG, BMP, GIF, TIFF and WebP, plus HEIC and HEIF on macOS. macOS uses PDFKit and Vision. Windows and Linux use pypdf, Tesseract with English and Russian data, and Poppler for scans. PNG and JPEG can also go directly to a vision model. **Transcribe screenshots** sends images to the selected provider in a separate request. [File formats](src/knowledge/file-formats.cjs)

**Audio.** Transcripts arrive in segments. Short or overlapping turns can be unlabeled or assigned to the wrong speaker. Echo suppression uses the selected playback source as a reference. Audio leaking into the microphone from another source can remain in the transcript.

**Stealth mode on startup.** Select **Settings → General settings → On startup → Always start in stealth mode** to enable content protection and keep focus in other apps on every launch. With this switch off, Artёmio remembers both settings as you left them. Turning off the startup switch leaves current protection unchanged. You can choose mini mode independently.

**Screen sharing.** Privacy mode asks macOS and Windows to exclude the overlay from capture. Some capture tools, including apps using ScreenCaptureKit on macOS, can still show it. Linux has no capture exclusion here. The process remains visible in system tools. Test with your sharing app before a call. [Electron’s capture limitations](https://www.electronjs.org/docs/latest/api/browser-window#winsetcontentprotectionenable-macos-windows)

**Process name and window title.** In **Settings → General settings → Privacy**, select **Default** for the standard names, **Custom** for your own window title, or **Random** for a new main process name and matching window title on each launch, such as `c5e790a6b432`. Quit Artёmio completely and reopen it to apply changes. Opening another chat or window keeps the current name.

On macOS, check the process title with `ps -p PID -o args=`. On Linux, check the command name with `ps -p PID -o comm=`. The executable path and helper names can still identify the app. In packaged Windows builds, Artёmio starts through a hard link to `artemio.exe` in the same folder. Task Manager shows the same name on both tabs, for example `c5e790a6b432` under **Processes** and `c5e790a6b432.exe` under **Details**. Artёmio checks for old links on the next launch. If the folder is read-only or hard links are unavailable, only the window title changes and Privacy shows a warning.

**Storage and updates.** Artёmio keeps its own history locally. [Encrypted history sync](docs/sync.md) is off by default. When connecting a device you can include sent images and document text, canvas images, appearance and language settings, materials and saved workspaces. Confirm incoming materials before applying them. Calendar integration is unavailable. Standard builds check GitHub Releases on startup and every five minutes. Open **Settings → General settings** to disable automatic checks, review version history or accept an update. Mac and installed Windows builds can restart to update. DEB packages open in the system installer. Portable builds reveal the archive. See [release configuration](docs/releases.md) for details. See [macOS signing](#permissions-and-signing) and [Windows packages](#windows).

## Data and account usage

**Encrypted sync.** Run the [single-user server](scripts/sync-server.cjs) with `npm run sync:server`. Set `ARTEMIO_SYNC_TOKEN` to a separate random secret of at least 24 characters. The server stores one encrypted snapshot in `~/.artemio-sync/history.enc` or `ARTEMIO_SYNC_FILE`. For remote devices put an HTTPS reverse proxy in front of `http://127.0.0.1:8790/sync` and preserve Authorization, ETag and conditional request headers. Allow PUT requests up to 64 MiB.

Open **Settings → General settings → Encrypted sync**. Enter the endpoint and token, generate a key on the first device, copy it to a password manager and confirm. Use the same endpoint, token and key on every device. The server cannot recover the key. Credentials use OS secure storage when available and otherwise last until you quit.

Chat text, transcripts, notes and deletions sync when idle, approximately every minute or on demand. Conflicting edits keep both versions. Switch away from the open chat to apply incoming changes. Incognito chats, unsent files, drafts, project permissions and credentials stay local. Keep separate backups. Disabling sync leaves existing data on the server and other devices.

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
2. **With confirmation** is the default for typed and microphone requests. Review the proposed changes, then choose **Apply changes** or **Decline**. Closing the window or pressing <kbd>Esc</kbd> declines them. For additional access, review the command or permissions before choosing **Run once** or **Allow for this reply**.
3. **Without confirmation** lets Codex edit files and run commands in the selected folders for both typed and microphone requests. Adding a folder turns this option off. Each chat remembers its own folders and setting across restarts. If a folder is replaced or becomes unavailable, select it again.

With automatic replies on, speech picked up by the microphone can trigger an edit request. **Me** identifies the audio source and cannot verify who spoke. Computer audio alone cannot authorize an edit.

</details>

<details>
<summary><strong>Profiles and linked chats</strong></summary>

Choose a **Codex profile** or **Claude Code profile** on **Home** or in **Settings → Account**. **Automatic** uses the available local sign-in. Codex checks the active running Switcher profile first, then the running default profile and other running profiles. When nothing is running it starts with the default. For Claude Code, Artёmio uses the default profile or a detected running profile. **Choose profile folder…** adds a profile manually. Set `ARTEMIO_CODEX_HOME` to choose a fixed Codex default or `ARTEMIO_CLAUDE` to specify a Claude Code executable.

**Settings → Account** shows the connected email when the provider supplies it. Open Codex or Claude from Account, or use the provider’s Terminal sign-in button. Artёmio checks the selected profile when you return from the desktop app and reconnects that profile after successful Terminal sign-in. On macOS, Artёmio can also use the Claude Code executable installed by Claude Desktop when a standalone CLI is unavailable.

In an Artёmio chat, switching profiles starts a new provider session and carries over earlier messages and images with the next request. Changing the profile or provider of an existing linked chat opens a new Artёmio chat. The linked chat stays in History with its original profile.

An existing Codex chat must be accessible to the configured Codex CLI's local history. The model picker can use that chat's settings or select a model for the chat. The model uses the existing context. The same file review settings apply as in a new Artёmio chat. Artёmio sends your message, queued screenshots, extracted attachment text and new speech. Its local view contains the turns sent from Artёmio. Use the chat from one client at a time. Chat history at chatgpt.com is outside the Codex App Server's scope.

If another Codex client has the chat open for writing, close the chat there and choose **Retry in original chat**. To keep it open, choose **Continue in a copy**. Artёmio sends the current question and future messages to a separate chat with the saved history and keeps your selected mode and materials profile. Automatic replies never create copies. If several Codex profiles share a history folder, avoid sending messages to the same chat from different profiles at the same time.

Existing Codex chats default to **General** mode and the **Global** materials profile. Change either setting on the bottom toolbar. Artёmio remembers both choices for each chat. Switch to **Plain** to skip profile materials. Expand a sent message’s request details to check which project paths were included.

Under **Dashboard → Home**, load recent Claude Code chats or enter a local session ID. Choose **Use Claude Code chat settings** to let Claude Code resolve the session model, or select a model for that chat in Artёmio. The existing session receives your message, screenshots and new speech. Use one client at a time for a linked chat.

Artёmio streams Claude Code replies using `claude -p` and supplies mode instructions in the system prompt for its own chats. The **Web research and higher reasoning** setting enables WebSearch and WebFetch for those chats. For linked chats, Artёmio sends the new inputs in Plain mode with tools disabled. The Claude Code transport excludes configured MCP servers and restricts tools to the options above. The 10 MiB input limit includes text and encoded images.

</details>

<details>
<summary><strong>Local storage and migration</strong></summary>

Application data lives in `~/Library/Application Support/Artёmio/` on macOS, `%APPDATA%\Artёmio\` on Windows, and `${XDG_CONFIG_HOME:-$HOME/.config}/Artёmio/` on Linux.

In **Settings → General settings → Transfer profile**, select **Export profile**. On the other device, select **Import profile**, open the JSON file and check the groups and chats you want. Clear **Include attachments** to skip attachments. To import settings alone, click **Deselect all**, then check **App settings**.

Each import adds new copies of chats, custom modes and materials. Artёmio skips duplicate memories within the same profile. Chats include the teleprompter script as plain text even when you skip attachments. Selected settings, shortcuts, built-in modes and instructions, quick replies and the global dictionary replace current values. Images are copied into the new profile. The export preserves the search selection for each knowledge base file and note. Documents transfer as saved text and context files become independent text entries. Original documents, prepared model requests, links to external sessions, API keys, sign-ins, project permissions, device settings and downloaded models stay on the original device.

**The JSON file is unencrypted.** Messages, instructions and attachments can contain private information. Store it securely and only import files you trust. Each file is limited to 128 MB. Transfer large histories in batches through **History**. Import accepts JSON files created by Artёmio export.

For a one-time automatic import, set `ARTEMIO_IMPORT_FROM` to a directory containing `history.sqlite` or a legacy `history.json` before the first launch. Artёmio copies history, settings, images, diagnostics and workspace files only if the default folder has no history. It leaves the original files in place. Setting `ARTEMIO_DATA_DIR` uses a separate data folder and disables this import. Import omits knowledge base files, saved API connections and Codex project permissions.

On the first launch after upgrading, Artёmio checks the existing `history.json` and imports it into SQLite in one transaction. Once the import succeeds, only SQLite receives updates. The original JSON stays on disk as a backup and can still contain chats you delete later. If loading fails, saving is disabled to protect the existing history.

The first time Artёmio opens the knowledge base after upgrading, it imports extracted text, memories and linked sources from `knowledge/` into a separate `knowledge.sqlite` database. It reuses compatible `.bin` vectors and recalculates the rest locally. Unreadable documents are retried on the next launch. The original JSON and `.bin` files remain as backups and can retain material you delete later.

Semantic search runs `sqlite-vec` in a worker thread. E5 generates embeddings. Search respects the selected profile, folder scope and enabled documents. Artёmio combines semantic results with BM25 keyword matches and reranks them with MiniLM when available. If the extension is unavailable, including on Windows ARM64, the worker compares the same vectors in JavaScript.

**Local history and the knowledge base are unencrypted.** SQLite uses a write-ahead log (WAL) and an FTS5 index for searching messages, transcripts and notes. Autosave updates changed records in a background thread. The index takes extra disk space. For a full backup, quit Artёmio and copy the data folder. While the app is running, recent changes may still be in `history.sqlite-wal` and `knowledge.sqlite-wal`.

- `history.sqlite` holds messages, transcripts, notes, settings, modes, user context, image previews, and Codex, Claude Code, or Antigravity session IDs.
- `api-connections.json` holds connection settings and encrypted API keys when protected storage is available.
- `images/` stores attached image files.
- `knowledge.sqlite` holds extracted document text, memories, metadata, linked source paths and passage vectors.
- `knowledge/semantic/` holds local search models.
- `models/` caches downloaded speech models.
- `audio-temp/` holds temporary WAV segments, which are normally removed after transcription.
- `running-session` holds a session identifier and the recording or Live state. Artёmio removes it on normal exit.
- `workspace/` contains a working directory for each CLI that Artёmio launches, including Codex, Claude Code and Antigravity.

History does not expire automatically. Provider CLIs can keep separate copies. A crash can leave temporary WAV files on disk.

### Crash Recovery

Artёmio reloads a crashed window and tries to restart if the main process exits unexpectedly. On the next launch, it restores the window layout, active chat, tab and teleprompter reading position. The chat retains saved drafts, attachments, notes and transcripts. If the app crashes again within a minute, reopen it manually.

Recording and GPT Live resume automatically only if active before the crash. Live reconnects in the same chat and profile when the panel is visible. A muted microphone stays muted. A paused session stays paused. If the audio capture or local speech recognition process crashes separately, Artёmio tries to resume recording once per minute. Normal exits disable automatic audio resumption. Incognito chats are excluded from recovery.

Artёmio transcribes saved WAV segments from the pending queue locally and adds the text to the original chat. The most recent edits and audio still in memory can be lost. To avoid duplicate charges or file edits, Artёmio leaves interrupted AI requests for you to retry with **··· → Retry request** under the reply.

</details>

<p align="center">
  <img src="docs/media/divider-code.svg" width="560" alt="">
</p>

## Tech stack

<p align="center">
  <img alt="Electron" src="docs/badges/electron.svg">
  <img alt="JavaScript" src="docs/badges/javascript.svg">
  <img alt="Node.js" src="docs/badges/nodejs.svg">
  <img alt="SQLite" src="docs/badges/sqlite.svg">
  <img alt="HTML5" src="docs/badges/html5.svg">
  <img alt="CSS" src="docs/badges/css.svg">
  <img alt="Quill" src="docs/badges/quill.svg">
  <img alt="WebRTC" src="docs/badges/webrtc.svg">
  <img alt="MCP" src="docs/badges/mcp.svg">
  <img alt="n8n" src="docs/badges/n8n.svg">
</p>
<p align="center">
  <img alt="Swift" src="docs/badges/swift.svg">
  <img alt="Objective-C" src="docs/badges/objective-c.svg">
  <img alt="C" src="docs/badges/c.svg">
  <img alt="C++" src="docs/badges/cpp.svg">
  <img alt="Python" src="docs/badges/python.svg">
  <img alt="NumPy" src="docs/badges/numpy.svg">
  <img alt=".NET" src="docs/badges/dotnet.svg">
  <img alt="C#" src="docs/badges/csharp.svg">
  <img alt="WebAssembly" src="docs/badges/webassembly.svg">
  <img alt="Docker" src="docs/badges/docker.svg">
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
| Desktop | Electron, Chromium, Node.js, JavaScript, HTML, CSS, Geist, Electron IPC, `worker_threads`, `safeStorage` |
| macOS | Swift, Objective-C (Node-API), C++, AppKit, App Intents, ScreenCaptureKit, Accessibility API, Core Audio, AVFoundation |
| Windows | C#, .NET 9, NAudio, WASAPI, UI Automation |
| Linux | PulseAudio or PipeWire via `pipewire-pulse`, Wayland, X11 with AT-SPI, PyGObject, Libadwaita, KWin, KRunner over D-Bus |
| Local storage | SQLite via `node:sqlite` for chat history and the knowledge base, FTS5 for full-text search, `sqlite-vec` for vector search |
| Optional sync | Client-side AES-256-GCM via `node:crypto`, [self-hosted Node.js server](scripts/sync-server.cjs) |
| Speech recognition | GigaAM v4, OpenAI Whisper large-v3-turbo, NVIDIA Parakeet TDT 0.6B v3 via sherpa-onnx · Python 3.12, NumPy and MLX (`mlx-whisper`, `parakeet-mlx`) on Apple silicon |
| Speaker diarization | Pyannote Community-1 via `diarization-js`, sherpa-onnx with pyannote segmentation and WeSpeaker, FluidAudio with Core ML on Apple silicon |
| Voice and echo control | GPT Live over WebRTC, online Codex dictation, macOS speech synthesis, [echo detection](native/echo-search.c) in C compiled to WebAssembly with SIMD |
| Browser extension | Chromium Manifest V3, Web Audio API, AudioWorklet, Native Messaging |
| CLI and agents | `artemio-cli` (Unix domain sockets or Windows named pipes), Codex App Server, Claude Code CLI and Claude Agent SDK, Antigravity CLI over ACP |
| Model APIs | OpenAI-compatible Chat Completions (OpenAI, Gemini, OpenRouter, Ollama, LM Studio), Anthropic Messages, Server-Sent Events, `gpt-tokenizer` |
| Integrations | Model Context Protocol (MCP) via `@modelcontextprotocol/sdk` (stdio and Streamable HTTP), [n8n webhooks](docs/n8n.md), Obsidian vaults |
| Search | BM25, multilingual E5-small, reciprocal rank fusion (RRF), mMARCO mMiniLMv2, Hugging Face Tokenizers |
| Local inference | ONNX Runtime on CPU or with [hardware acceleration](src/shared/onnx-device.cjs) via Core ML, DirectML, CUDA or WebGPU when supported by the build and device |
| Documents and OCR | PDFKit and Vision on macOS, pypdf and Tesseract on Windows and Linux, Poppler for PDF rendering, optional LibreOffice for converting Office files to PDF |
| Notes and diagrams | Quill, Canvas 2D, OffscreenCanvas, Dagre, SVG, Lucide, Feather |
| Answers and code | Marked, DOMPurify, KaTeX, Prism Code Editor, highlight.js, Material Icon Theme. [Running code blocks](src/main/code-runner.cjs) requires Docker and local images. |
| Build and packaging | npm, Make, Electron Packager, Swift Package Manager, Clang, `pkgbuild`, `hdiutil`, `adm-zip`, NSIS, `dpkg-deb` |
| Releases and updates | GitHub Releases, `@electron/osx-sign`, `@electron/notarize`, Electron `autoUpdater` on macOS |
| Tests and checks | Node.js test runner, LinkeDOM, Swift tests, Stryker (TAP), Oxlint, Stylelint, HTML Validate, Ruff, .NET analyzers, GitHub Actions |

[JavaScript dependencies](package.json) · [Locked npm versions](package-lock.json) · [Python environment](requirements.lock) · [macOS diarization](native/diarize/Package.swift) · [Windows capture](native/windows/Capture.csproj)

## Development and tests

> [!IMPORTANT]
> **Do not commit model weights, model archives or full copies of third-party library source code.**
> Download models to a local cache on first use, as [GigaAM](src/speech/speech-model.cjs) does.
> If a build needs library sources, fetch them into `.build/`, as the [FluidAudio](scripts/compile-diarize.cjs) and [tinyASR](scripts/tinyasr-source.cjs) build scripts do.
> Pin the version or commit hash in the repository and verify the SHA-256 digest of each downloaded file.

| Command | Scope |
| --- | --- |
| `npm test` | Offline JavaScript tests. The macOS signing test requires the identity created during setup. |
| `npm run test:native` | macOS only. Tests Swift audio capture with synthetic PCM buffers. |
| `node --test tests/smoke/knowledge-relevance.cjs` | Checks retrieval and abstention on synthetic documents using E5 and MiniLM. Downloads models into `.build/test-models`. Set `ARTEMIO_TEST_MODEL_CACHE` to reuse local weights. You can also run [Semantic search model tests](.github/workflows/semantic-search.yml) manually in GitHub Actions. |
| `node --test tests/smoke/hardware-acceleration.cjs` | Compares voice vectors and times echo suppression and Community-1 on synthetic audio. Set `ARTEMIO_TEST_SPEECH_CACHE` to an existing models directory or let the test download Community-1 into `.build/test-models`. |

Offline tests cover chat and provider routing, local profiles, history migration and persistence, knowledge retrieval, code blocks and diagrams, audio processing, and model download and reload behavior. Provider tests use local fixtures. CI runs the JavaScript suite on Linux. On macOS, it checks the Swift capture code and runs native audio tests. The signing test runs locally on macOS with the signing identity from setup. [CI workflow](.github/workflows/test.yml)

Run `npm run test:antigravity:live` with a signed-in Antigravity CLI. It checks that a saved CLI chat and a disposable chat staged in Desktop format both retain context across reconnects. Set `ARTEMIO_ANTIGRAVITY_HOME` to use a test profile.

<details>
<summary><strong>Linters, mutation testing and optional live checks</strong></summary>

After `npm ci`, use `npm run lint` for JavaScript, CSS and HTML. `make lint` also runs Ruff on Python sources and tests, plus Swift type checking on macOS. Ruff uses a separate environment and defaults to Python 3.12. On macOS, `make check` includes the offline tests. Use `make lint-windows` with the .NET 9 SDK for the Windows capture helper. CI runs all these lint checks.

Run mutation tests manually through Make. CI, `make check` and `npm test` skip them. For a quick check, specify both the source and its test file.

```sh
make mutation MUTATE=src/main/windows/privacy.cjs TEST_FILES=tests/privacy.test.cjs
make mutation-dry-run   # Verify the sandbox and baseline tests without running mutants
make mutation           # Run the full configured suite, which can take hours
```

Stryker mutates conversation logic, history, the knowledge library, window helpers and audio processing in a temporary copy under `.build`. Without `TEST_FILES`, it uses the offline tests listed in [stryker.config.json](stryker.config.json). Each mutation run replaces the HTML report at `.build/mutation/index.html` and the JSON report at `.build/mutation/mutation.json`. The score is informational.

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
| `node tests/smoke/crash-recovery.cjs` | Force a renderer crash and kill the test Electron process. Verify automatic restart, session recovery and clean exit with a temporary profile, simulated recording, no microphone and no accounts. |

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

Each language has one JSON file in [src/shared/locales](src/shared/locales). The dashboard, floating panel, About window, native menus and language pickers share this catalog. Regional settings such as `es-MX` and `pt-PT` use the matching base language when a regional translation is unavailable.

1. Run `npm run locales:add -- nl` to create a Dutch template. Replace `nl` with the BCP 47 code you need. The command keeps existing files intact.
2. Check the native name, English reply language and text direction. Fill in `messages` and `counts` using [en.json](src/shared/locales/en.json) as a reference. Keep the keys and `{placeholders}` intact. Set `whisper` to `true` only for a language code supported by both Whisper backends.
3. Run `npm start` to preview the language. Empty entries fall back to English. The app builds `locales.browser.js` from the JSON files on start and before packaging.
4. [Translate the built-in prompts](docs/prompts.md) and run `npm run locales:check` and `npm run prompts:check` before release.

The microphone extension’s setup page uses the browser language and the `extension.*` entries. Run `npm run locales:build` to refresh both the app and extension translations when launching Electron directly. The Windows installer has a separate language list in [windows-installer.nsi](scripts/windows-installer.nsi).

Add new interface keys to the English file first, then translate them in each catalog. For errors, pass keys and values separately so saved failures and open notices follow the current language.

Built-in prompts live in [src/prompts](src/prompts). Edit the English Markdown file and run `npm run prompts:check` offline. For automatic translation, `npm run prompts:sync` and `npm run prompts:watch` send only built-in entries with missing or stale translations to your configured Codex model, which may run in the cloud. To import a translation offline, run `npm run prompts:apply -- ru modes/coding ./coding.ru.md`. Review the [translations](src/prompts/locales) before release. See the [catalog and profile guide](docs/prompts.md).

## Licensing

**Artem Vasilyev** is the author and copyright holder of the original Artёmio materials. **Artёmio** is licensed under the [GNU AGPL, version 3 only](LICENSE) (`AGPL-3.0-only`). See [copyright and scope](NOTICE.md), [third-party notices](THIRD_PARTY_NOTICES.md) and [naming guidelines](TRADEMARK_POLICY.md).

You may fork and use Artёmio commercially under the AGPL without paying a licence fee to the copyright holder. The [licensing FAQ](LICENSING_FAQ.md) explains when to provide source code to recipients and remote users of modified versions.

To discuss other terms, such as distributing a closed-source derivative, contact Artem Vasilyev at [avslyv.io@gmail.com](mailto:avslyv.io@gmail.com).

Open **About Artёmio** to read the AGPL, access the [source code](./) for your version and review [third-party licenses](THIRD_PARTY_NOTICES.md). Packaged builds include an offline archive of the Artёmio sources.

During initial setup or in **About Artёmio**, select **Star on GitHub** to open the [repository](https://github.com/avslyv/artemio) in your browser.

Bug reports and feature requests are welcome in Issues. We are not accepting external patches at this time. See [Contributing](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Acknowledgements and third-party notices

Thank you to the teams behind [Electron](https://www.electronjs.org/) and [ONNX Runtime](https://github.com/microsoft/onnxruntime) for the desktop runtime and local model inference, and to the developers of [Codex App Server](https://learn.chatgpt.com/docs/app-server), [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) and [Antigravity CLI](https://antigravity.google/docs/cli/acp/) for the interfaces Artёmio uses.

Artёmio includes the Claude Agent SDK. You install Codex CLI, Claude Code and Antigravity CLI separately. The [integration notes](licenses/common/NOTICE.md#ai-tools-and-services) explain which tools and services each feature uses. Artёmio is an independent project. References to other products do not imply endorsement or partnership.

See the [component notices](licenses/common/NOTICE.md) for bundled software, separately downloaded model weights and their respective terms.

REA was a reference for interaction patterns. [REA repository](https://github.com/morluto/rea)

The MLX speech workers use [parakeet-mlx](https://github.com/senstella/parakeet-mlx) and [mlx-whisper](https://github.com/ml-explore/mlx-examples/tree/main/whisper).

Artёmio runs [Pyannote Community-1](https://huggingface.co/pyannote/speaker-diarization-community-1) through the [diarization-js ONNX port](https://huggingface.co/briox/diarization-js-community-1) with PLDA and VBx. Alternative engines include [Sherpa-ONNX](https://k2-fsa.github.io/sherpa/onnx/speaker-diarization/models.html) and [FluidAudio](https://github.com/FluidInference/FluidAudio) on Apple silicon. The first macOS native build fetches the pinned FluidAudio source archive and checks its SHA-256 digest.

The first macOS or Windows build downloads [tinyASR](https://github.com/dkaraush/tinyasr) source files to `.build/tinyasr` and verifies each file against the [pinned sizes and SHA-256 digests](native/tinyasr/source.json). The release source ZIP includes these files in `third-party/tinyasr`. Models download separately the first time you select tinyASR.

The diagrams use Lucide and Feather icons. [Icon license](src/renderer/panel/diagram-icons.LICENSE.txt)

Provider logos in the header come from [Lobe Icons](https://github.com/lobehub/lobe-icons). [MIT license](docs/icons/providers/LICENSE.txt)

<p align="center">
  <img src="docs/media/signature.svg" width="560" alt="Artёmio"><br>
  <a href="https://github.com/avslyv/artemio/releases/latest">Download</a> ·
  <a href="https://avslyv.github.io/getartemio/guide/">Docs</a> ·
  <a href="#readme-top">↑&nbsp;Back&nbsp;to&nbsp;top</a>
</p>
