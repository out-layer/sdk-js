// The CommonJS build loads with `require()` and signs: run after `npm run build`
// (`npm run check:cjs`). The ES-module-only libraries the package signs with
// are compiled into `dist/index.cjs`, so this holds on every supported Node.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const sdk = require('../dist/index.cjs');
const messages = require('./fixtures/custody/messages.json');
const requests = require('./fixtures/custody/agent_request.json');

const key = sdk.AgentKey.fromSeed(sdk.fromHex(messages.agent_seed, 32));
assert.equal(key.publicKey, requests.agent_public_key);
assert.equal(key.keyHash, messages.public_key.slice(0, 64));
assert.equal(
  createHash('sha256').update(Buffer.from(key.publicKey, 'base64')).digest('hex'),
  messages.agent_public_key_sha256,
);

const msg = messages.cases[0].message;
const half = key.signHalf(msg);
assert.equal(half.public_key, key.publicKey);
const signature = Buffer.from(half.signature, 'base64');
assert.equal(signature.length, sdk.SIGNATURE_LEN);

const setup = sdk.SetupKey.generate();
assert.equal(Buffer.from(setup.publicKey, 'base64').length, sdk.RECIPIENT_KEY_LEN);
assert.match(setup.hash, /^[0-9a-f]{64}$/);
assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(key))), ['publicKey', 'keyHash']);

// The half the bundle signed verifies under the vector's public key, by the
// library's own copy outside the bundle (an ES module: imported, not required).
import('@noble/post-quantum/ml-dsa.js')
  .then(({ ml_dsa65 }) => {
    const signed = Buffer.concat([
      Buffer.from('NEAR_WALLET_TWO_KEY_ML_DSA_65/V1/AGENT'),
      sdk.requestHash(msg),
    ]);
    const vectorKey = Buffer.from(requests.agent_public_key, 'base64');
    assert.equal(ml_dsa65.verify(signature, signed, vectorKey), true);
    signature[0] ^= 1;
    assert.equal(ml_dsa65.verify(signature, signed, vectorKey), false);
    console.log(
      `dist/index.cjs: loaded with require() on Node ${process.version}; its half verifies under the vector's key`,
    );
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
