const fs = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { SOURCE_ARCHIVE } = require('../src/shared/branding.cjs');
const tinyAsr = require('./tinyasr-source.cjs');

// Build from project inputs only. Never archive the working directory wholesale:
// it can also contain signing material, recordings, local profiles and old builds.
const files = [
  'package.json', 'package-lock.json', 'requirements.lock', 'Makefile',
  '.github/workflows/test.yml', '.github/workflows/release.yml',
  '.gitattributes', '.gitignore', '.htmlvalidate.json', '.oxlintrc.json', '.stylelintrc.json',
  'ruff.toml', 'stryker.config.json', 'LICENSE', 'COPYRIGHT.md', 'LICENSE_FAQ.md',
  'TRADEMARK_POLICY.md', 'THIRD_PARTY_NOTICES.md', 'README.md', 'README.ru.md',
  'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md',
  'docs/media/meeting.mp4', 'docs/media/system-design.mp4',
  'docs/media/interview-en.mp4', 'docs/media/interview.mp4',
  'src/speech/echo-search.wasm',
];
const folders = ['src', 'native', 'assets', 'scripts', 'licenses', 'tests', 'docs'];
// Preserve the CLI and audio helpers' execute bits even when packaging on Windows.
const executableFiles = new Set(['src/cli/index.cjs', 'tests/fixtures/capture.cjs', 'tests/fixtures/asr.cjs']);
const sourceFile = /^(?:LICENSE|.+\.(?:[cm]?js|json|html|css|md|txt|svg|icns|ico|png|gif|webp|py|c|cc|cs|csproj|m|swift|nsi|rs|toml|lock))$/;

async function packageSource(destination, { includeTinyAsr = true } = {}) {
  const root = path.resolve(__dirname, '..');
  const zip = new AdmZip();
  function add(relative) {
    const file = path.join(root, relative);
    if (!fs.lstatSync(file).isFile()) throw new Error('Expected regular source file: ' + relative);
    zip.addFile(relative, fs.readFileSync(file), '', executableFiles.has(relative) ? 0o755 : 0o644);
  }
  function collect(relative) {
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      if (entry.name.startsWith('.') || ['bin', 'obj', 'target', 'node_modules', '__pycache__', 'runtime.json'].includes(entry.name)) continue;
      const name = relative + '/' + entry.name;
      if (entry.isDirectory()) collect(name);
      else if (entry.isFile() && sourceFile.test(entry.name)) add(name);
    }
  }
  files.forEach(add);
  folders.forEach(collect);
  if (includeTinyAsr) {
    // Include only the pinned inputs, never the build directory or model weights.
    for (const [file, data] of await tinyAsr.prepareTinyAsrSource()) zip.addFile(file, data, '', 0o644);
  }
  fs.writeFileSync(path.join(destination, SOURCE_ARCHIVE), zip.toBuffer());
}

if (require.main === module) packageSource(process.argv[2]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

module.exports = { packageSource };
