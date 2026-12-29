const { runtimeOptions } = require('./package-runtime.cjs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { installApplication, verifyUpdate } = require('./macos-install.cjs');
const { compileCapture } = require('./compile-capture.cjs');
const { compileDiarize } = require('./compile-diarize.cjs');
const { compileWindowFocus } = require('./compile-window-focus.cjs');
const { compileTinyAsr } = require('./compile-tinyasr.cjs');
const { installIntents } = require('./compile-intents.cjs');
const { configureRelease, signMac, validateRelease } = require('./release.cjs');
const { APP_NAME, APP_ID, APP_VERSION, BUNDLE_ID, CAPTURE_BINARY } = require('../src/shared/branding.cjs');
const { interfaceLocales, translator } = require('../src/shared/i18n.js');

const permissionDescriptions = {
  NSMicrophoneUsageDescription: 'Use your microphone to check audio, transcribe speech or talk to GPT Live through Codex.',
  NSScreenCaptureUsageDescription: 'Artёmio captures screenshots on request and keeps a short screen buffer when you enable screen context.',
  NSAudioCaptureUsageDescription: 'Check the computer audio signal and transcribe it when you start listening.',
};

function localizePermissionDescriptions(resources) {
  for (const { id } of interfaceLocales) {
    if (id === 'en') continue;
    const t = translator(id);
    const folder = path.join(resources, `${id}.lproj`);
    const lines = Object.entries(permissionDescriptions).map(([key, text]) => `"${key}" = ${JSON.stringify(t(text))};`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'InfoPlist.strings'), lines.join('\n') + '\n');
  }
}

function buildCapture() {
  const capture = path.join('.build', CAPTURE_BINARY);
  compileCapture('native/macos/Entry.swift', capture);
  return capture;
}

function runPython(script, ...args) {
  execFileSync(path.resolve('.venv/bin/python'), ['-EsB', script, ...args], { stdio: 'inherit' });
}

async function packageOptions(project, capture) {
  return {
    dir: project, ...runtimeOptions('darwin', 'arm64'),
    name: APP_NAME, executableName: APP_ID, appBundleId: BUNDLE_ID,
    overwrite: true, asar: false,
    icon: path.join(project, 'assets', 'artemio.icns'),
    extraResource: [capture, compileDiarize(), compileWindowFocus(), await compileTinyAsr({ required: true })].filter(Boolean),
    extendInfo: { CFBundleIconFile: 'artemio.icns', ...permissionDescriptions, LSMinimumSystemVersion: '15.0' }
  };
}

async function finalizeBundle(packaged, python, signBundle) {
  const contents = path.join(packaged, 'Contents');
  const displayName = ['-replace', 'CFBundleDisplayName', '-string', APP_NAME];
  execFileSync('/usr/bin/plutil', [...displayName, path.join(contents, 'Info.plist')]);
  const resources = path.join(contents, 'Resources');
  localizePermissionDescriptions(resources);
  installIntents(contents);
  const runtime = path.join(resources, 'python');
  fs.renameSync(python, runtime);
  const publish = configureRelease(resources, 'darwin', 'arm64', 'mac');
  runPython('scripts/check-bundle-paths.py', packaged);
  if (process.env.ARTEMIO_MAC_IDENTITY) {
    await signMac(packaged);
    return publish;
  }
  signBundle(path.join(runtime, 'bin', 'python3.12'));
  signBundle(path.join(resources, CAPTURE_BINARY));
  signBundle(path.join(resources, 'ArtemioDiarize'));
  signBundle(path.join(resources, 'ArtemioWindowFocus.node'));
  if (fs.existsSync(path.join(resources, 'tinyasr-worker'))) signBundle(path.join(resources, 'tinyasr-worker'));
  signBundle(packaged);
}

async function buildMac(project, flags) {
  process.chdir(project);
  if (flags.has('--native-only')) {
    compileWindowFocus();
    compileDiarize();
    await compileTinyAsr();
    return buildCapture();
  }
  validateRelease('darwin');
  const { signBundle, loadIdentity } = require('./signing.cjs');
  if (!process.env.ARTEMIO_MAC_IDENTITY) loadIdentity(); // Check availability before mutating the package directory.
  const { packager } = require('@electron/packager');
  const options = await packageOptions(project, buildCapture());
  const stage = fs.mkdtempSync(path.resolve('.build/mac-'));
  try {
    const runtime = path.join(stage, 'python');
    runPython('scripts/bundle-python.py', runtime);
    const [output] = await packager({ ...options, out: stage });
    const application = path.join(output, APP_NAME + '.app');
    const publish = await finalizeBundle(application, runtime, signBundle);
    // A distribution package may intentionally use a separate Developer ID.
    if (!process.env.ARTEMIO_MAC_IDENTITY || !flags.has('--package-only')) verifyUpdate(application);
    execFileSync(process.execPath, ['tests/smoke/mac-bundle.cjs', application], { stdio: 'inherit' });
    if (publish) {
      const archive = path.join(output, APP_ID + '-' + APP_VERSION + '-darwin-arm64.zip');
      execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', application, archive]);
      await publish(archive);
    }
    const destination = path.join('.build', 'package', path.basename(output));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.rmSync(destination, { force: true, recursive: true });
    fs.renameSync(output, destination);
    const bundle = path.join(destination, path.basename(application));
    return flags.has('--package-only') ? bundle : installApplication(bundle);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

buildMac(path.resolve(__dirname, '..'), new Set(process.argv)).then(
  destination => console.log('Built ' + destination),
  failure => {
    console.error(failure.message);
    process.exitCode = 1;
  },
);
