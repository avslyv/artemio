const fs = require('node:fs');
const path = require('node:path');
const { homedir } = require('node:os');
const { APP_NAME, CAPTURE_BINARY } = require('../src/shared/branding.cjs');
const { CODESIGN, run, verifyBundle } = require('./signing/macos-tools.cjs');

const appName = APP_NAME + '.app';

function applicationPath(user = path.join(homedir(), 'Applications', appName), system = path.join('/Applications', appName)) {
  const paths = [user, system].filter(file => fs.lstatSync(file, { throwIfNoEntry: false }));
  if (!paths.length) return user;
  // Only replace an actual bundle in an Applications folder. Keep links to it intact.
  const copies = paths.filter(file => fs.lstatSync(file).isDirectory());
  if (copies.length > 1) throw new Error(`Found two copies of ${appName}. Keep the one with your macOS permissions before updating.`);
  const [target] = copies;
  if (!target || paths.some(file => !fs.existsSync(file) || fs.realpathSync(file) !== fs.realpathSync(target))) {
    throw new Error(`Unexpected or broken link to ${appName}. Check /Applications and ~/Applications.`);
  }
  return target;
}

function verifyUpdate(incoming, installed = applicationPath()) {
  if (!fs.existsSync(installed)) return;
  for (const component of ['', path.join('Contents', 'Resources', CAPTURE_BINARY)]) {
    const previous = path.join(installed, component);
    const next = path.join(incoming, component);
    try {
      // Check the actual signed code against the old requirement, not just its certificate name.
      const output = run(CODESIGN, ['-d', '-r-', previous]);
      const requirement = output.match(/^#?\s*designated =>\s*(.+)$/m)?.[1];
      if (!requirement) throw new Error('Missing designated requirement.');
      run(CODESIGN, ['--verify', '--strict', '-R', '=' + requirement, next]);
    } catch (error) {
      throw new Error(`Cannot confirm the signing identity of ${previous}. Restore the original certificate and bundle ID to preserve macOS permissions. ${error.message}`, { cause: error });
    }
  }
}

function installApplication(bundle, target = applicationPath()) {
  const applications = path.dirname(target);
  fs.mkdirSync(applications, { recursive: true });
  const stage = fs.mkdtempSync(path.join(applications, '.artemio-install-'));
  const incoming = path.join(stage, path.basename(bundle));
  const previous = path.join(stage, 'previous.app');
  try {
    run('/bin/cp', ['-cR', bundle, incoming]);
    verifyBundle(incoming);
    verifyUpdate(incoming, target);
    if (fs.existsSync(target)) fs.renameSync(target, previous);
    try {
      fs.renameSync(incoming, target);
    } catch (error) {
      if (fs.existsSync(previous)) fs.renameSync(previous, target);
      throw error;
    }
    fs.rmSync(previous, { recursive: true, force: true });
    return target;
  } finally {
    // Preserve the last working copy if restoring it also failed.
    if (!fs.existsSync(previous)) fs.rmSync(stage, { recursive: true, force: true });
  }
}

if (require.main === module && process.argv.includes('--run')) run('/usr/bin/open', [applicationPath()]);

module.exports = { applicationPath, verifyUpdate, installApplication };
