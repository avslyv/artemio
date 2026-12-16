const { homedir } = require('node:os');
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { run, SECURITY, CODESIGN } = require('./macos-tools.cjs');
const { applicationPath } = require('../macos-install.cjs');
const { APP_NAME } = require('../../src/shared/branding.cjs');
const { randomBytes } = require('node:crypto');

const existingDirectory = process.env.ARTEMIO_SIGNING_DIR;
const directory = existingDirectory
  ? resolve(existingDirectory)
  : join(homedir(), 'Library', 'Application Support', `${APP_NAME} Signing`);
const keychain = join(directory, 'signing.keychain-db');
const configPath = join(directory, 'identity.json');
const passwordPath = join(directory, 'password');
const privateFile = { mode: 0o600 };
const OPENSSL = '/usr/bin/openssl';

const certificateConfiguration = [
  '[req]',
  'distinguished_name=dn',
  'x509_extensions=extensions',
  'prompt=no',
  '[dn]',
  `CN=${APP_NAME} Personal Signing`,
  '[extensions]',
  'basicConstraints=critical,CA:FALSE',
  'keyUsage=critical,digitalSignature',
  'extendedKeyUsage=critical,codeSigning',
  'subjectKeyIdentifier=hash',
  '',
].join('\n');

function checkMissingIdentity() {
  if (fs.existsSync(applicationPath())) {
    throw new Error(`${APP_NAME} is already installed. Restore the original signing directory or set ARTEMIO_SIGNING_DIR to preserve macOS permissions.`);
  }
}

function loadIdentity() {
  if (!fs.existsSync(configPath)) {
    if (existingDirectory) throw new Error('ARTEMIO_SIGNING_DIR must point to an existing signing identity.');
    checkMissingIdentity();
    throw new Error('Set up local signing for this and future builds with node scripts/signing.cjs --setup.');
  }
  const record = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const valid = /^[A-F0-9]{40}$/.test(record.fingerprint) && record.keychain === keychain;
  if (valid && fs.existsSync(keychain)) return record;
  throw new Error('The saved signing identity is unavailable. Restore the original keychain and identity files before signing. Avoid ad-hoc signing.');
}

function loadSigningCredentials() {
  return { ...loadIdentity(), password: fs.readFileSync(passwordPath, 'utf8') };
}

function createCertificate(folder, password) {
  const config = join(folder, 'openssl.cnf');
  const certificate = join(folder, 'cert.pem');
  const secret = join(folder, 'key.pem');
  const archive = join(folder, 'identity.p12');
  fs.writeFileSync(config, certificateConfiguration);
  const keyOptions = ['-newkey', 'rsa:3072', '-nodes'];
  const validity = ['-days', '3650'];
  run(OPENSSL, [
    'req', '-utf8', '-new', '-x509', ...keyOptions, ...validity,
    '-config', config, '-keyout', secret, '-out', certificate,
  ]);
  const env = { ...process.env, ARTEMIO_SIGNING_PASSWORD: password };
  const pkcs12 = ['pkcs12', '-export', '-inkey', secret, '-in', certificate];
  run(OPENSSL, [...pkcs12, '-out', archive, '-passout', 'env:ARTEMIO_SIGNING_PASSWORD'], { env });
  return { certificate, archive };
}

function importCertificate(archive, password) {
  const commands = [
    ['create-keychain', '-p', password, keychain],
    ['set-keychain-settings', '-lut', '300', keychain],
    ['unlock-keychain', '-p', password, keychain],
    ['import', archive, '-k', keychain, '-P', password, '-T', CODESIGN],
  ];
  for (const args of commands) run(SECURITY, args);
}

function saveIdentity(certificate) {
  const output = run(OPENSSL, ['x509', '-in', certificate, '-noout', '-fingerprint', '-sha1']);
  const fingerprint = output.trim().split('=').at(-1).replaceAll(':', '');
  fs.copyFileSync(certificate, join(directory, 'certificate.pem'));
  const record = { fingerprint, keychain };
  fs.writeFileSync(configPath, JSON.stringify(record, null, 2) + '\n', privateFile);
  return record;
}

function createPassword() {
  const password = randomBytes(32).toString('hex');
  fs.writeFileSync(passwordPath, password, { ...privateFile, flag: 'wx' });
  return password;
}

function setupIdentity() {
  if (existingDirectory || fs.existsSync(configPath)) return loadIdentity();
  if (fs.existsSync(directory)) {
    throw new Error('The signing directory is incomplete. Repair the saved identity and keep its existing keychain.');
  }
  checkMissingIdentity();
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const password = createPassword();
  const folder = fs.mkdtempSync(join(directory, 'setup-'));
  try {
    const { certificate, archive } = createCertificate(folder, password);
    importCertificate(archive, password);
    return saveIdentity(certificate);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
    if (fs.existsSync(keychain)) run(SECURITY, ['lock-keychain', keychain]);
  }
}

module.exports = { loadIdentity, loadSigningCredentials, setupIdentity };
