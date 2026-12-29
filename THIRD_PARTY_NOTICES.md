# Artёmio third-party notices

The [Artёmio licence](LICENSE) covers the original materials described in [COPYRIGHT.md](COPYRIGHT.md). Third-party works retain their own licences. Preserve the notices for the components you distribute, including any notices embedded in the files.

## Finding the texts

The source repository contains component notices and licences under `licenses/common/`, `licenses/windows/` and `licenses/macos/`. The model sources and component links are in `licenses/common/NOTICE.md` in the repository and `licenses/NOTICE.md` in the app. Packaged applications collect the relevant texts in `resources/app/licenses/` on Windows and Linux or `Contents/Resources/app/licenses/` on macOS. Installed packages also contain their own notices.

## Source and assets

- [Lucide](https://github.com/lucide-icons/lucide/blob/0.577.0/LICENSE) and Feather diagram paths retain ISC and MIT notices in [diagram-icons.LICENSE.txt](src/renderer/panel/diagram-icons.LICENSE.txt). The generated file associations and installed SVGs use [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme), with `Material-Icon-Theme-LICENSE.txt` (MIT). Brand rights in individual marks remain separate.
- Geist variable fonts retain the Geist Project Authors' OFL-1.1 at `node_modules/@fontsource-variable/geist/LICENSE`. KaTeX code is MIT. Its font records credit Design Science and Khan Academy under OFL-1.1 with reserved font names. See `KaTeX-Fonts-OFL.txt`. The font files also include their licence metadata.
- The documentation uses third-party names and logos to identify compatible platforms, tools and services. Their owners retain their rights. These references imply no sponsorship or endorsement.

## Runtime and packages

- The notes editor includes [Quill 2.0.3](https://quilljs.com/) under BSD-3-Clause. See `node_modules/quill/LICENSE` and `node_modules/quill/dist/quill.js.LICENSE.txt` for the licence and credits.
- Electron ships under MIT. Its LICENSE and LICENSES.chromium.html include Chromium, Node.js, FFmpeg and other notices. On macOS their internal copies are named `Electron-LICENSE.txt` and `LICENSES.chromium.html`. Some runtime components have additional source and relinking requirements under the LGPL.
- [sqlite-vec 0.1.9](https://github.com/asg017/sqlite-vec/blob/v0.1.9/LICENSE-MIT) © 2024 Alex Garcia. The MIT notice for the vector search extension and JavaScript loader is in `sqlite-vec-LICENSE.txt`.
- The packages under `node_modules` provide notices for `@modelcontextprotocol/sdk` (MIT), Dagre and Graphlib (MIT), highlight.js (BSD-3-Clause), Prism Code Editor and Prism (MIT), Marked (MIT), KaTeX (MIT), gpt-tokenizer (MIT for code), Hugging Face tokenizers (Apache-2.0), DOMPurify (Apache-2.0 or MPL-2.0) and chroma-js (BSD-3-Clause plus Apache-2.0 for ColorBrewer). Where present, `@anthropic-ai/sdk` includes both Apache and historical MIT notices. For standardwebhooks, see `Standard-Webhooks.txt` and the JavaScript package links in the component notices.
- © Anthropic PBC. The [Claude Agent SDK](https://code.claude.com/docs/en/legal-and-compliance) is subject to the [Anthropic Commercial Terms](https://www.anthropic.com/legal/commercial-terms), except for components with their own licences. Artёmio uses the SDK with the user-installed Claude Code CLI. Packaging excludes the optional Claude executables and retains the SDK and its `LICENSE.md`. The project licence grants no right to redistribute the SDK or use an Anthropic account.
- ONNX Runtime uses `ONNX-Runtime-LICENSE.txt` (MIT). Additional upstream notices are preserved for [1.30.0](https://github.com/microsoft/onnxruntime/blob/v1.30.0/ThirdPartyNotices.txt) and [1.28.2](https://github.com/microsoft/onnxruntime/blob/v1.28.2/ThirdPartyNotices.txt) in the two versioned `ThirdPartyNotices.txt` files. Lists of possible components do not establish inclusion. [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/tree/v2.0.3) bindings and platform code declare Apache-2.0.
- Windows packages use .NET, System.Numerics.Tensors and [NAudio 3.3.0](https://github.com/naudio/NAudio/blob/4f8889e2bd34c3978a25652c6c172fa1502ccba3/LICENSE) (NuGet package metadata © Mark Heath 2026). Their notices are in `DotNet-LICENSE.txt`, `DotNet-THIRD-PARTY-NOTICES.txt` and `NAudio-LICENSE.txt`.
- macOS bundles CPython and the locked Python distributions. The bundle includes the stdlib LICENSE.txt, wheel notices, `MLX-Examples-LICENSE.txt` from [MLX Examples](https://github.com/ml-explore/mlx-examples/blob/main/LICENSE), and audio codec notices under `site-packages/licensing/` and `_soundfile_data/`. Additional terms apply to MPL-covered certifi and tqdm, LGPL-covered soxr, libsndfile and codec components, SciPy's libquadmath and GCC runtime exceptions. Some of these licences require corresponding source or relinking materials.

## Downloads and services

The component notices link to the original models and conversions. NVIDIA Parakeet TDT 0.6B v3 (MLX conversion by mlx-community, quantized ONNX by csukuangfj), Pyannote Community-1 (ONNX port via diarization-js) and the WeSpeaker team's VoxCeleb ResNet34 LM (ONNX release via sherpa-onnx) identify [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Keep attribution, source and licence links, supplied notices, modification and conversion history. No endorsement is implied.

- [tinyasr](https://github.com/dkaraush/tinyasr) (pinned rev `8bdecc4d2bdd3eb53f3c7961372f8b102ea86dd0`), used by the optional `tinyasr-worker` speech engine, is distributed under GPL-3.0-or-later. Source ZIPs for builds with this worker include the verified library files in `third-party/tinyasr/`. See `licenses/common/tinyasr-LICENSE.txt` and `tinyasr-LICENSE-EXCEPTION.md` (app-store distribution permission). The `en-ru-uk` model files and Silero VAD are also downloaded at runtime under their upstream terms (GPL-3.0-or-later for the model, MIT for Silero VAD).

See `GigaAM-LICENSE.txt`, `GigaAM-NOTICE.txt` and `Apache-2.0.txt` for GigaAM v4 CTC, `Pyannote-ONNX-LICENSE.txt` for the segmentation conversion and `Whisper-LICENSE.txt` for [OpenAI Whisper](https://github.com/openai/whisper/blob/main/LICENSE). Model conversions and tokenizers, including those for Whisper, multilingual E5 and the optional [mMARCO MiniLM](https://huggingface.co/cross-encoder/mmarco-mMiniLMv2-L12-H384-v1) cross-encoder, may have separate access and distribution terms. Follow the terms for the specific files you download or redistribute.

Codex, Claude Code, Antigravity, Ollama, LM Studio, OpenAI, Gemini, OpenRouter, Anthropic, custom services and end-user models have independent terms. The project grants no account, inference, model, dataset or brand rights.
