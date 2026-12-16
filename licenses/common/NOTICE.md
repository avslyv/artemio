# Artёmio component notices

These notices supplement the license files shipped with individual components.

Artёmio is an independent project. Third-party names and marks identify the software, models and services used with Artёmio. Their owners retain their rights. No sponsorship, partnership or endorsement is implied. The Artёmio license does not grant access to external services or permission to redistribute third-party software or model weights under different terms.

See `THIRD_PARTY_NOTICES.md` in the project root or the packaged application's `resources/app` directory (`Contents/Resources/app` on macOS) for additional credits and license information.

## Included software

- Electron and Chromium ship with their own LICENSE and LICENSES.chromium.html in the distribution. JavaScript packages retain their license files under node_modules, including Geist (SIL OFL 1.1), highlight.js (BSD-3-Clause), DOMPurify (Apache-2.0 or MPL-2.0) and the [Claude Agent SDK](https://code.claude.com/docs/en/legal-and-compliance) (© Anthropic PBC, own terms).
- Lucide and Feather icons retain both notices in src/renderer/panel/diagram-icons.LICENSE.txt.
- [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) provides file icons. Its MIT license is included in node_modules/material-icon-theme/LICENSE.
- [ONNX Runtime](https://github.com/microsoft/onnxruntime) includes onnxruntime-node and onnxruntime-common. See ONNX-Runtime-LICENSE.txt.
- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), including its Node bindings and platform package, is distributed under Apache-2.0. See Apache-2.0.txt.
- [standardwebhooks 1.3.0](https://github.com/standard-webhooks/standard-webhooks/blob/daee8284cfe9d4e435ec16e3e68a8f30084d6aaf/libraries/javascript/package.json) declares MIT in its JavaScript package manifest. `Standard-Webhooks.txt` reproduces the [MIT notice added to the JavaScript library](https://github.com/standard-webhooks/standard-webhooks/blob/0c5d513874aba193a72f27f9c6a53c3872e524c4/libraries/javascript/LICENSE). The [repository root](https://github.com/standard-webhooks/standard-webhooks/blob/main/LICENSE) carries a separate Apache-2.0 license.
- Windows builds include NAudio.Core and NAudio.Wasapi 3.3.0 (NuGet metadata © Mark Heath 2026), .NET and System.Numerics.Tensors. See the NAudio and DotNet notices under `licenses/windows/` in the source tree or `licenses/` in the packaged app.
- macOS builds include CPython and Python packages for local processing. See the Python standard library's `LICENSE.txt`, individual package notices, `MLX-Examples-LICENSE.txt` and the audio library notices under `site-packages/licensing/` and `site-packages/_soundfile_data/`.
- The ONNX Runtime third-party notices for versions [1.30.0](ONNX-Runtime-1.30.0-ThirdPartyNotices.txt) and [1.28.2](ONNX-Runtime-1.28.2-ThirdPartyNotices.txt) accompany the [runtime license](ONNX-Runtime-LICENSE.txt). The components included depend on the platform and architecture.

## AI tools and services

### Bundled SDK and separately installed tools

- **Anthropic.** Artёmio includes the JavaScript package `@anthropic-ai/claude-agent-sdk` for model discovery, session history and some text requests. See `node_modules/@anthropic-ai/claude-agent-sdk/LICENSE.md`, the [Agent SDK documentation](https://code.claude.com/docs/en/agent-sdk/overview) and the [Anthropic Commercial Terms](https://www.anthropic.com/legal/commercial-terms). Artёmio uses the user's separately installed Claude Code executable. [Claude Code authentication and usage rules](https://code.claude.com/docs/en/legal-and-compliance) apply.
- **OpenAI.** Artёmio connects to the user's Codex installation through [Codex App Server](https://learn.chatgpt.com/docs/app-server). Experimental Codex dictation sends microphone and system audio segments to an undocumented ChatGPT endpoint. GPT Live sends microphone audio to OpenAI over WebRTC. See the [OpenAI Terms of Use](https://openai.com/policies/terms-of-use/).
- **Google.** Artёmio starts the user's Antigravity CLI through the [Agent Client Protocol](https://antigravity.google/docs/cli/acp/). See the [Google Antigravity terms](https://antigravity.google/terms/).
- **Local model servers.** Artёmio can connect to [Ollama](https://github.com/ollama/ollama/blob/main/LICENSE) and [LM Studio](https://lmstudio.ai/app-terms) running separately. Each model has its own license.

### Direct API connections

Artёmio can send requests to the provider selected by the user. Each provider sets its own access rules, fees, usage limits and data handling terms. See the [OpenAI Services Agreement](https://openai.com/policies/services-agreement/), [Anthropic Commercial Terms](https://www.anthropic.com/legal/commercial-terms), [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms) and [OpenRouter Terms](https://openrouter.ai/terms). For a custom endpoint, consult its operator's terms.

Requests can include transcripts, conversation history, screenshots and document excerpts. Automatic replies and notes can send requests without a separate confirmation. Google prohibits submitting sensitive, confidential or personal information to unpaid Gemini API services.

## Separately downloaded models

The following sources provide weights or conversions. Artёmio downloads the selected files separately and does not modify the downloaded weights. Terms for code, weights and hosted services are separate.

- NVIDIA, [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Converted by [mlx-community](https://huggingface.co/mlx-community/parakeet-tdt-0.6b-v3) and [csukuangfj](https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8) (quantized ONNX).
- WeSpeaker team, [VoxCeleb ResNet34 LM](https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [ONNX release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models) via sherpa-onnx.
- [GigaAM v4 ONNX](https://huggingface.co/ai-babai/gigaam-v4-onnx) by ai-babai. See the model card, MIT and Apache-2.0 texts and notices in that repository.
- OpenAI [Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo), [MLX](https://huggingface.co/mlx-community/whisper-large-v3-turbo) and [ONNX](https://huggingface.co/csukuangfj/sherpa-onnx-whisper-turbo) conversions.
- [pyannote segmentation 3.0](https://huggingface.co/pyannote/segmentation-3.0) and [ONNX conversion](https://huggingface.co/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0).
- [Multilingual E5 small](https://huggingface.co/intfloat/multilingual-e5-small) and [Xenova ONNX conversion](https://huggingface.co/Xenova/multilingual-e5-small).
