const identity = require('./signing/identity.cjs');
const { CODESIGN, run, verifyBundle, withSigningKeychain } = require('./signing/macos-tools.cjs');

function signBundle(bundle) {
  const { keychain, password, fingerprint } = identity.loadSigningCredentials();
  const signingKey = ['--keychain', keychain, '--sign', fingerprint];
  withSigningKeychain(keychain, password, () => {
    run(CODESIGN, ['--force', '--deep', '--timestamp=none', ...signingKey, bundle]);
    verifyBundle(bundle);
  });
}

function setup() {
  try {
    identity.setupIdentity();
  } catch (error) {
    process.exitCode = 1;
    console.error(error.message);
    return;
  }
  console.log('Local signing is ready for future builds. System trust settings are unchanged.');
}

if (require.main === module && process.argv.includes('--setup')) setup();

module.exports = { signBundle, loadIdentity: identity.loadIdentity };
