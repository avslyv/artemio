const {
  createHmac, createPublicKey, generateKeyPairSync, randomBytes, sign, timingSafeEqual, verify,
} = require('node:crypto');

const nonce = () => randomBytes(32).toString('hex');
const valid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const transcript = (browser, challenge, response) =>
  Buffer.from(JSON.stringify(['artemio-microphone-v2', browser, challenge, response]));
const clientProof = (secret, data) => createHmac('sha256', secret).update(data).digest();

// Only the live application holds the signing key. Even a complete copy of a
// stale connection.json cannot sign a new challenge from the native host.
function serverIdentity() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const clientSecret = nonce();
  return {
    configuration: { clientSecret, publicKey: publicKey.export({ type: 'spki', format: 'pem' }) },
    authenticate(challenge, { browser, response, proof }) {
      if (!valid(response) || !valid(proof)) return null;
      const data = transcript(browser, challenge, response);
      if (!timingSafeEqual(clientProof(clientSecret, data), Buffer.from(proof, 'hex'))) return null;
      return sign(null, data, privateKey).toString('base64');
    },
  };
}

function clientIdentity({ publicKey, clientSecret }, browser) {
  if (!valid(clientSecret) || typeof publicKey !== 'string') return null;
  let key;
  try { key = createPublicKey(publicKey); } catch { return null; }
  if (key.asymmetricKeyType !== 'ed25519') return null;
  let data;
  return {
    hello(challenge) {
      if (data || !valid(challenge)) return null;
      const response = nonce();
      data = transcript(browser, challenge, response);
      return { type: 'hello', browser, response, proof: clientProof(clientSecret, data).toString('hex') };
    },
    accepts(signature) {
      if (!data || typeof signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return false;
      return verify(null, data, key, Buffer.from(signature, 'base64'));
    },
  };
}

module.exports = { serverIdentity, clientIdentity, nonce };
