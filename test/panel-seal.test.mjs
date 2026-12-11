// Issue #737: the panel writes the chat server key into a GitHub secret, which GitHub only takes sealed with libsodium's
// crypto_box_seal for the repository's public key. The panel does it with the vendored TweetNaCl and its own BLAKE2b.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { blake2b } from '../panel/blake2b.mjs';
import { sealSecret } from '../panel/seal.mjs';

const nacl = createRequire(import.meta.url)('../panel/vendor/nacl-fast.js');
const utf8 = (s) => new TextEncoder().encode(s);
const hex = (b) => Buffer.from(b).toString('hex');
const range = (from, to) => Uint8Array.from({ length: to - from + 1 }, (_, i) => from + i);

test("blake2b matches Python's hashlib", () => {
  assert.equal(hex(blake2b(utf8('abc'), 24)), '56a17e38cc371a46b12c32f18e0c61de2a84e9c2555b114e');
  assert.equal(hex(blake2b(new Uint8Array(0), 24)), 'ab3b5331a7135ed50d0f182d026e60abdb3646fd51bcf8a3');
  assert.equal(hex(blake2b(range(0, 63), 24)), 'aa054507b4916837a6d2b35b1ce7c525facdb7868ed55a8a');
  assert.equal(hex(blake2b(range(0, 199), 24)), 'e9183c766451ac26ddd03b280b4b6000802b4b7230c78bb3');
  assert.equal(hex(blake2b(utf8('abc'), 64)),
    'ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923');
});

test('sealSecret gives what libsodium opens', () => {
  // Made with PyNaCl: recipient secret key = bytes 1..32, ephemeral secret = bytes 101..132, opened by SealedBox.decrypt.
  const sealed = sealSecret(nacl, 'B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw=', '0123456789abcdef0123456789abcdef', range(101, 132));
  assert.equal(sealed, 'VxR2nRFr92Q2rnS8eT0sMK0ZA8WaxSc4BcfiaYtBDDbDjmyspOM21Y8kLSZkfksFEa8RUTcwqjEixVrRqhPblcZcyaCyprWbt6Vxs+TJvZk=');
});

test('sealSecret draws a new ephemeral key each time', () => {
  const pk = 'B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw=';
  const a = sealSecret(nacl, pk, '0123456789abcdef0123456789abcdef');
  const b = sealSecret(nacl, pk, '0123456789abcdef0123456789abcdef');
  assert.notEqual(a, b);
  assert.equal(Buffer.from(a, 'base64').length, 80);
  assert.equal(Buffer.from(b, 'base64').length, 80);
});
