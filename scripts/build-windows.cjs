const { stageRuntime } = require('./package-runtime.cjs');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { APP_NAME, APP_ID, APP_VERSION, CAPTURE_BINARY, SOURCE_ARCHIVE } = require('../src/shared/branding.cjs');
const { compileTinyAsrWindows } = require('./compile-tinyasr.cjs');

const project = path.resolve(__dirname, '..');
const output = path.join(project, '.build', 'windows');
const arch = process.argv[2] || (process.platform === 'win32' ? process.arch : 'x64');
const { configureRelease, windowsSign, validateRelease } = require('./release.cjs');
const installer = process.argv.includes('--installer');
const run = (command, args, options) => execFileSync(command, args, { stdio: 'inherit', cwd: project, ...options });

function createWindowsZip(folder) {
  // Keep the packager's Unicode directory name out of shell and tar argument parsing.
  const root = path.basename(folder).normalize('NFC');
  const zip = new AdmZip();
  zip.addLocalFolder(folder, root);
  const bytes = zip.toBuffer();
  const archive = new AdmZip(bytes);
  for (const name of [`${APP_ID}.exe`, `resources/${CAPTURE_BINARY}.exe`, `resources/tinyasr-worker.exe`, `resources/app/${SOURCE_ARCHIVE}`]) {
    const entry = archive.getEntry(`${root}/${name}`);
    if (!entry?.header.size) throw new Error(`Missing or empty file in Windows ZIP: ${name}`);
  }
  return bytes;
}

async function main() {
  if (!['x64', 'arm64'].includes(arch)) throw new Error('Choose a Windows architecture: x64 or arm64.');
  if (installer && arch !== 'x64') throw new Error('The Windows installer targets x64.');
  validateRelease('win32');
  const { packager } = require('@electron/packager');
  await fs.mkdir(output, { recursive: true });
  const capture = path.join(output, `capture-${arch}`);
  run('dotnet', ['publish', 'native/windows/Capture.csproj', '-c', 'Release', '-r', `win-${arch}`, '--self-contained',
    '-p:PublishSingleFile=true', '-p:IncludeNativeLibrariesForSelfExtract=true', '-p:EnableCompressionInSingleFile=true',
    '--artifacts-path', path.join(output, `dotnet-${arch}`), '-o', capture]);

  const stage = await fs.mkdtemp(path.join(output, 'stage-'));
  try {
    const options = await stageRuntime(stage, 'win32', arch);
    const [folder] = await packager({
      ...options, name: APP_NAME, executableName: APP_ID,
      // Task Manager falls back to the running filename without .exe when
      // FileDescription is blank. Packager keeps Electron's value for ''.
      win32metadata: { FileDescription: ' ' },
      electronVersion: require('electron/package.json').version, out: output, overwrite: true, asar: false,
      icon: path.join(stage, 'assets', 'artemio.ico'), extraResource: [path.join(capture, `${CAPTURE_BINARY}.exe`), await compileTinyAsrWindows(arch, { required: process.platform === 'win32' })].filter(Boolean),
    });
    const publish = configureRelease(path.join(folder, 'resources'), 'win32', arch, installer ? 'setup' : 'zip');
    windowsSign(path.join(folder, 'resources', CAPTURE_BINARY + '.exe'));
    const tinyAsr = path.join(folder, 'resources', 'tinyasr-worker.exe');
    if (fsSync.existsSync(tinyAsr)) windowsSign(tinyAsr);
    windowsSign(path.join(folder, APP_ID + '.exe'));
    if (installer) {
      const setup = path.join(output, `${APP_ID}-${APP_VERSION}-windows-x64-setup.exe`);
      const temporarySetup = path.join(stage, path.basename(setup));
      run('makensis', ['-V2', `-DAPP_SOURCE=${folder}`, `-DSETUP_FILE=${temporarySetup}`,
        `-DAPP_NAME=${APP_NAME}`, `-DAPP_VERSION=${APP_VERSION}`, `-DFILE_VERSION=${APP_VERSION}.0`,
        `-DAPP_ICON=${path.join(project, 'assets', 'artemio.ico')}`, path.join(project, 'scripts', 'windows-installer.nsi')]);
      windowsSign(temporarySetup);
      await fs.rename(temporarySetup, setup);
      await publish?.(setup);
      console.log(`Built ${setup}`);
      return;
    }
    const archive = path.join(output, `${APP_ID}-${APP_VERSION}-windows-${arch}.zip`);
    const temporaryArchive = path.join(stage, path.basename(archive));
    await fs.writeFile(temporaryArchive, createWindowsZip(folder));
    await fs.rename(temporaryArchive, archive);
    await publish?.(archive);
    console.log(`Built ${archive}`);
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { createWindowsZip };
