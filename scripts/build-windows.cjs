const { bundledClaude, copyNotices } = require('./package-notices.cjs');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { APP_NAME, APP_ID, APP_VERSION, CAPTURE_BINARY, SOURCE_ARCHIVE } = require('../src/shared/branding.cjs');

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
  for (const name of [`${APP_ID}.exe`, `resources/${CAPTURE_BINARY}.exe`, `resources/app/${SOURCE_ARCHIVE}`]) {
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
    for (const entry of ['package.json', 'package-lock.json', 'src', 'assets']) {
      await fs.cp(path.join(project, entry), path.join(stage, entry), { recursive: true, filter: source => path.basename(source) !== '.DS_Store' });
    }
    const npm = process.env.npm_execpath;
    if (!npm) throw new Error('Run this build with npm run build:windows.');
    run(process.execPath, [npm, 'ci', '--omit=dev', '--os=win32', `--cpu=${arch}`], { cwd: stage });
    await fs.access(path.join(stage, 'node_modules', `sherpa-onnx-win-${arch}`, 'sherpa-onnx.node'));

    const [folder] = await packager({
      ignore: [bundledClaude], afterCopy: [copyNotices],
      dir: stage, name: APP_NAME, executableName: APP_ID, platform: 'win32', arch,
      electronVersion: require('electron/package.json').version, out: output, overwrite: true, asar: false, prune: false,
      icon: path.join(stage, 'assets', 'artemio.ico'), extraResource: [path.join(capture, `${CAPTURE_BINARY}.exe`)],
    });
    const publish = configureRelease(path.join(folder, 'resources'), 'win32', arch, installer ? 'setup' : 'zip');
    windowsSign(path.join(folder, 'resources', CAPTURE_BINARY + '.exe'));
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
