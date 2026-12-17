# Signed builds and updates for Artёmio

## Draft releases with GitHub Actions

The button appears once the [release workflow](../.github/workflows/release.yml) is on the default branch on GitHub.

1. Open **Actions → Create release → Run workflow**.
2. Select the branch to build, usually `main`.
3. Enter `0.1.0` or `v0.1.0`. The version must match both `package.json` and `package-lock.json` in the selected commit.
4. Leave all platforms checked for a full build. To retry a Windows packaging fix, for example, keep only **Build Windows** checked. Select at least one platform and click **Run workflow**.

For each unchecked platform, the workflow looks for the newest complete set of packages from a previous manual run on the same branch. A failed run can still supply packages for platforms that succeeded. Each platform's architectures must come from one run. Artifacts expire after three days. Check the run summary for the original runs and commits.

Reuse requires the same version and an ancestor commit with compatible build inputs. Changes to shared code, dependencies or version manifests require a full rebuild. If no compatible packages are available, the workflow stops before building and lists the platforms to check on the next run.

After the tests and file checks pass, GitHub tags the selected commit as `v0.1.0` and prepares a draft. The tag is visible immediately. A retry can reuse a tag only if it points to the same commit.

You can also trigger a build by pushing a new tag from your terminal. Use either method once per version.

```sh
git tag v0.1.0
git push origin v0.1.0
```

A tag push always builds every platform. Both methods run the JavaScript and Swift tests. The draft includes eight packages, a source ZIP from the selected commit and a fresh `SHA256SUMS` for all nine files. Each reused package retains its original embedded source ZIP.

| Platform | Assets |
| --- | --- |
| macOS | ZIP for Apple Silicon |
| Windows | x64 installer and portable ZIPs for x64 and ARM64 |
| Linux | DEB and tar.gz for x64 and ARM64 |

Both triggers fill in the [release notes template](release-notes.md). The workflow replaces `{{version}}` with the version number without the leading `v`, `{{repository}}` with the repository URL and `{{download}}` with the download URL prefix for that version. GitHub appends the generated changelog. You can edit the draft before publishing. The download links become public when you publish the release.

Review the ten attachments and the release notes in **Releases**. Click **Publish release** when ready. If an upload fails partway through, review and discard only the incomplete draft before rerunning the workflow. The workflow leaves existing releases untouched.

Each macOS build uses a fresh self-signed certificate without notarization. macOS may ask for permissions again after you replace the app. Windows builds are unsigned. The in-app update feed is disabled by default.

If the GitHub runner has no Metal device, the smoke test checks the MLX, Parakeet and Whisper files and logs a warning. Test speech recognition on an Apple Silicon Mac before publishing.

## How updates work

Once you complete the setup wizard, builds with an update feed check for updates at startup and every six hours after that. You can turn off automatic checks in **General settings** and still check manually. On macOS, [Electron’s auto-updater](https://www.electronjs.org/docs/latest/api/auto-updater) applies the downloaded update the next time you launch Artёmio. On Windows, installed builds with automatic updates enabled start the installer when you quit normally. This requires the session to have ended and your history to have been saved before you quit. The app window stays closed after installation. On both platforms, you can also restart the app using the button in settings.

Before restarting, the app checks that recording and reply generation have finished and saves your history.

| Platform | Action you confirm | Manifest |
| --- | --- | --- |
| macOS ARM64 | Restart and install the update using Electron’s built-in updater | `darwin-arm64-mac.json` |
| Windows x64, NSIS | Restart and install the update for the current user | `win32-x64-setup.json` |
| Debian | Open the downloaded package in the system installer | `linux-x64-deb.json` or `linux-arm64-deb.json` |
| Portable ZIP or tar.gz | Open the folder containing the verified archive so you can replace the app manually | `win32-<architecture>-zip.json` or `linux-<architecture>-tar.json` |

Artёmio skips network checks for updates when running from source, in test mode or in builds without `updates.json`. To switch to an update feed, manually install the first package configured for that feed. Artёmio stores your history and settings outside the app.

## Licensing and source code

For each platform and release channel, check both the package and the installed app against the [third-party license terms](../THIRD_PARTY_NOTICES.md). Verify that both include [LICENSE](../LICENSE), [COPYRIGHT.md](../COPYRIGHT.md), THIRD_PARTY_NOTICES.md, the `licenses` directory, the extension’s license and notices, the Electron and Chromium notices and the licenses for all dependencies. Check the separate distribution terms for the SDKs, libraries and models included in each build.

- For each target architecture, check the versions and notices for the native ONNX Runtime and Sherpa-ONNX libraries. On Windows, also check the DLLs, the installer contents and the dependencies bundled inside `ArtemioCapture.exe`.
- In the Debian package, check the `Maintainer` field and verify that `/usr/share/doc/artemio/copyright` is a regular file. On macOS, check the licenses for Python and the audio libraries. Prepare the corresponding source code and any materials needed for relinking where dependency licenses require them.
- Check [Anthropic’s terms](https://www.anthropic.com/legal/commercial-terms) to confirm that you can distribute the version of the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) you plan to ship. Verify that the package includes the SDK’s `LICENSE.md` and contains no Claude executables. Review the [authorization rules](https://code.claude.com/docs/en/legal-and-compliance) separately for SDK requests and for users signing in through an installed copy of Claude Code.

The app includes `artemio-<version>-source.zip`, an archive of the Artёmio source code, build scripts, manifests and dependency lockfiles. The list of input files is defined in [package-source.cjs](../scripts/package-source.cjs). Update that list when you add new types of source files. Verify that you can extract the archive and build the app from it. Check that the archive contains no keys or user data. It excludes third-party binary dependencies and model weights.

When distributing Artёmio under section 6(d) of the [AGPL](../LICENSE), provide access to the full Corresponding Source for the same version alongside each binary and update at no extra charge. Record the hashes and instructions, and retain the source code for required components and the build scripts. Verify that you can retrieve the source from the update feed and check the requirements for installing modified versions. The signing script does not publish the source code. If users interact with a modified version over a network, review the requirements of section 13. See the [licensing FAQ](../LICENSE_FAQ.md) for more on distribution and network access.

## Preparing a release

1. Install dependencies with `npm ci`. Set the new version in `X.Y.Z` format in both `package.json` and `package-lock.json`. Verify that `npm test` and `npm run prompts:check` pass.
2. In the build environment, set `ARTEMIO_UPDATE_URL` to the HTTPS URL of a directory. Omit query parameters, usernames and passwords. Manifests and archives must be available via direct links. The build stores the URL and channel in the app’s resources.
3. Keep your keys outside the project directory. Build each package format separately. The scripts write the artifacts to disk. Publishing them to the server is a separate step.

### macOS

Set `ARTEMIO_MAC_IDENTITY` to the name of the Developer ID Application certificate in your keychain and `ARTEMIO_NOTARY_PROFILE` to the name of your `notarytool` profile. The `npm run build -- --package-only` command compiles the capture module, signs the app with Hardened Runtime enabled, submits it to Apple for notarization, staples the notarization ticket and verifies the signature. You’ll find the ZIP and JSON files in `.build/package/Artёmio-darwin-arm64/`. Keep the same app identifier and maintain signing continuity across releases.

If you leave both variables and the update URL unset, the build uses the personal certificate created by `node scripts/signing.cjs --setup`. Personal builds are suitable for local use and do not go through notarization.

### Windows and Linux

To sign the manifest, generate an Ed25519 key once in a secure directory outside the repository. Set `ARTEMIO_RELEASE_KEY` to the path to the PEM file. Use the same key for future releases. On systems with OpenSSL 3, choose an unused filename and run the following commands.

```sh
umask 077
mkdir -p "$HOME/.artemio-release"
export ARTEMIO_RELEASE_KEY="$HOME/.artemio-release/manifest.pem"
test -e "$ARTEMIO_RELEASE_KEY" || openssl genpkey -algorithm Ed25519 -out "$ARTEMIO_RELEASE_KEY"
```

The app includes the public key. The manifest signature covers the artifact name, channel, version, size and SHA-256 hash. After the download, the client verifies the size and hash. It checks the hash again before installation. Never publish the private key, certificate files or passwords.

- On Windows, add `signtool` to PATH and set `ARTEMIO_WINDOWS_SHA1` to the thumbprint of the code signing certificate in the current user’s certificate store. The build signs the app executable, the capture executable and the installer using SHA-256 and a timestamp. The commands `npm run build:windows:installer` and `npm run build:windows -- x64` create separate channels in `.build/windows/`. A ZIP is available for ARM64.
- On Linux, run `npm run build:linux -- x64 --deb` or substitute `arm64` for x64. To build just the archive, omit `--deb`. You’ll find the files in `.build/linux/`. The app verifies the Ed25519 signature during updates. To support installation through APT, you’ll need your own signed repository.

## Publishing and testing a release

When you configure an update feed, the build places a copy of the source archive with the suffix `.source.zip` alongside each package. The manifest includes the archive URL in `source.url` and its checksum in `source.sha256`. Upload the package and its source archive to the same directory. Add a direct link to the archive on the download page, then verify that both files are accessible and their hashes match. Finally, replace the corresponding JSON manifest in the same directory.

On a test machine, install the previous version from the same channel, signed with the same key or certificate. Verify that the update downloads, that the app blocks installation during an active session and that you can restart the app and reopen the saved meeting. After updating, disconnect from the network and open **About Artёmio**. Check that you can read the AGPL, access the source archive and review the component licenses offline. To fix a faulty release, publish a new release with a higher version number.
