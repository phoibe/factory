// Seals a value for a GitHub secret: libsodium's crypto_box_seal, which GitHub opens with the repository's secret key.
// Sealed = ephemeral public key ‖ box(text, nonce = BLAKE2b-24(ephemeral public key ‖ recipient key), recipient key,
// ephemeral secret key), in base64. `nacl` is the vendored TweetNaCl (window.nacl in the browser, require() in Node).
import { blake2b } from './blake2b.mjs';

const toBase64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};

const bytesOf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

// `ephemeralSecret` is only given by tests: otherwise a new ephemeral key pair is drawn for every seal.
export function sealSecret(nacl, publicKeyB64, text, ephemeralSecret) {
  const pk = bytesOf(publicKeyB64);
  if (pk.length !== nacl.box.publicKeyLength) throw new Error('sealSecret: the public key must be 32 bytes');
  const eph = ephemeralSecret ? nacl.box.keyPair.fromSecretKey(ephemeralSecret) : nacl.box.keyPair();
  const both = new Uint8Array(64);
  both.set(eph.publicKey);
  both.set(pk, 32);
  const nonce = blake2b(both, nacl.box.nonceLength);
  const boxed = nacl.box(new TextEncoder().encode(text), nonce, pk, eph.secretKey);
  const sealed = new Uint8Array(32 + boxed.length);
  sealed.set(eph.publicKey);
  sealed.set(boxed, 32);
  return toBase64(sealed);
}
