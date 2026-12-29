const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepareTinyAsrSource } = require('./tinyasr-source.cjs');

const root = path.resolve(__dirname, '..');
const worker = path.join(root, 'native', 'tinyasr');

async function buildWorker(target, name, required) {
  try {
    await prepareTinyAsrSource();
    // Run from the worker directory so rustup reads its rust-toolchain.toml.
    try { execFileSync('rustup', ['target', 'add', target], { cwd: worker, stdio: 'ignore' }); } catch {}
    const env = { ...process.env };
    if (target.endsWith('-windows-gnu')) {
      const prefix = target.split('-')[0] + '-w64-mingw32-';
      env.CC = prefix + 'gcc';
      env.CXX = prefix + 'g++';
      env.AR = prefix + 'ar';
    }
    if (process.platform !== 'win32') {
      // Keep local paths out of panic locations in the distributed binary.
      const flags = env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ?? (env.RUSTFLAGS || '').split(/\s+/).filter(Boolean);
      flags.push(`--remap-path-prefix=${os.homedir()}=/build-home`, `--remap-path-prefix=${root}=/build`);
      env.CARGO_ENCODED_RUSTFLAGS = flags.join('\x1f');
    }
    execFileSync('cargo', ['build', '--release', '--frozen', '--target', target], {
      cwd: worker, stdio: 'inherit', env,
    });
    const output = path.join(root, '.build', name);
    fs.copyFileSync(path.join(worker, 'target', target, 'release', name), output);
    fs.chmodSync(output, 0o755);
    return output;
  } catch (error) {
    if (required) throw error;
    console.warn(`${name} unavailable in this development build: ${error.message}`);
    return null;
  }
}

async function compileTinyAsr({ required = false } = {}) {
  if (process.platform !== 'darwin') return null;
  return buildWorker('aarch64-apple-darwin', 'tinyasr-worker', required);
}

async function compileTinyAsrWindows(arch = 'x64', { required = false } = {}) {
  const cpu = arch === 'arm64' ? 'aarch64' : 'x86_64';
  const abi = process.platform === 'win32' ? 'msvc' : 'gnu';
  return buildWorker(`${cpu}-pc-windows-${abi}`, 'tinyasr-worker.exe', required);
}

if (require.main === module) compileTinyAsr({ required: true }).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { compileTinyAsr, compileTinyAsrWindows };
