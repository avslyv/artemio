const { createPrivateKey, createPublicKey, sign } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { APP_VERSION, SOURCE_ARCHIVE } = require('../src/shared/branding.cjs');
const { verifyBundle } = require('./signing/macos-tools.cjs');
const { baseURL, digest } = require('../src/main/update-feed.cjs');

const run = (binary, args) => execFileSync(binary, args, { stdio: 'inherit' });

function windowsSign(file) {
  const fingerprint = process.env.ARTEMIO_WINDOWS_SHA1;
  if (!fingerprint) {
    if (process.env.ARTEMIO_UPDATE_URL) throw new Error('A Windows signing identity is required.');
    return;
  }
  if (!/^[a-f0-9]{40}$/i.test(fingerprint)) throw new Error('Invalid Windows certificate thumbprint.');
  run('signtool', ['sign', '/sha1', fingerprint, '/fd', 'SHA256', '/tr', 'http://timestamp.digicert.com', '/td', 'SHA256', file]);
  run('signtool', ['verify', '/pa', file]);
}

function validateRelease(platform, env = process.env) {
  if (platform === 'darwin' && env.ARTEMIO_NOTARY_PROFILE && !env.ARTEMIO_MAC_IDENTITY) {
    throw new Error('ARTEMIO_MAC_IDENTITY is required for notarization.');
  }
  if (platform === 'win32' && env.ARTEMIO_WINDOWS_SHA1 && !/^[a-f0-9]{40}$/i.test(env.ARTEMIO_WINDOWS_SHA1)) {
    throw new Error('Invalid Windows certificate thumbprint.');
  }
  if (!env.ARTEMIO_UPDATE_URL) return;
  baseURL(env.ARTEMIO_UPDATE_URL);
  const required = platform === 'darwin' ? ['ARTEMIO_MAC_IDENTITY', 'ARTEMIO_NOTARY_PROFILE']
    : platform === 'win32' ? ['ARTEMIO_WINDOWS_SHA1', 'ARTEMIO_RELEASE_KEY'] : ['ARTEMIO_RELEASE_KEY'];
  const missing = required.filter(name => !env[name]?.trim());
  if (missing.length) throw new Error('Missing release settings: ' + missing.join(', '));
  if (platform !== 'darwin') {
    const key = createPrivateKey(fs.readFileSync(env.ARTEMIO_RELEASE_KEY));
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected Ed25519 signing key.');
    return key;
  }
}

function configureRelease(resources, platform, arch, kind) {
  if (!process.env.ARTEMIO_UPDATE_URL) return;
  const url = baseURL(process.env.ARTEMIO_UPDATE_URL);
  const channel = [platform, arch, kind].join('-');
  const config = { url, channel, kind };
  const key = validateRelease(platform);
  // The Linux package step moves the app directory before writing the feed.
  const source = fs.readFileSync(path.join(resources, 'app', SOURCE_ARCHIVE));
  if (key) config.publicKey = createPublicKey(key).export({ type: 'spki', format: 'pem' });
  fs.writeFileSync(path.join(resources, 'updates.json'), JSON.stringify(config));
  return async artifact => {
    const file = path.basename(artifact);
    const version = APP_VERSION;
    const size = fs.statSync(artifact).size;
    const sha256 = await digest(artifact);
    const sourceFile = file + '.source.zip';
    const sourcePath = path.join(path.dirname(artifact), sourceFile);
    await fs.promises.writeFile(sourcePath, source);
    const sourceInfo = { url: new URL(sourceFile, url).href, sha256: await digest(sourcePath) };
    const payload = JSON.stringify({ channel, file, version, size, sha256, source: sourceInfo });
    const data = key ? { payload, signature: sign(null, Buffer.from(payload), key).toString('base64') }
      : { currentRelease: version, releases: [{ version, updateTo: { version, name: version, url: new URL(file, url).href,
        pub_date: new Date().toISOString(), size, sha256, source: sourceInfo } }] };
    fs.writeFileSync(path.join(path.dirname(artifact), channel + '.json'), JSON.stringify(data, null, 2));
  };
}

async function signMac(bundle) {
  const { sign: signApp } = await import('@electron/osx-sign');
  await signApp({ app: bundle, identity: process.env.ARTEMIO_MAC_IDENTITY, platform: 'darwin',
    preAutoEntitlements: false, optionsForFile: () => ({ hardenedRuntime: true }) });
  verifyBundle(bundle, run);
  if (process.env.ARTEMIO_NOTARY_PROFILE) {
    const { notarize } = await import('@electron/notarize');
    await notarize({ appPath: bundle, keychainProfile: process.env.ARTEMIO_NOTARY_PROFILE });
    run('/usr/bin/xcrun', ['stapler', 'validate', bundle]);
  }
}

module.exports = { validateRelease, configureRelease, signMac, windowsSign };
