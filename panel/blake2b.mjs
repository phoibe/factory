// BLAKE2b (RFC 7693), unkeyed, digest of 1 to 64 bytes. Needed by seal.mjs: libsodium's sealed box takes its nonce
// from BLAKE2b, which TweetNaCl does not have. Each 64-bit word is a pair of 32-bit ints (low at 2i, high at 2i+1),
// so it runs on every browser the panel supports, without BigInt.

const IV = new Uint32Array([
  0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85, 0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
  0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c, 0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19,
]);

const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

// v[a] += v[b] (64-bit, a and b are indexes of the low halves).
function add(v, a, b) {
  const lo = v[a] + v[b];
  v[a + 1] = v[a + 1] + v[b + 1] + (lo >= 0x100000000 ? 1 : 0);
  v[a] = lo;
}

// v[a] += the 64-bit word (lo, hi).
function addWord(v, a, lo, hi) {
  const sum = v[a] + lo;
  v[a + 1] = v[a + 1] + hi + (sum >= 0x100000000 ? 1 : 0);
  v[a] = sum;
}

// v[d] = (v[d] ^ v[a]) rotated right by n bits (n is 16, 24, 32 or 63).
function xorRotate(v, d, a, n) {
  const lo = v[d] ^ v[a];
  const hi = v[d + 1] ^ v[a + 1];
  if (n === 32) {
    v[d] = hi;
    v[d + 1] = lo;
  } else if (n < 32) {
    v[d] = (lo >>> n) | (hi << (32 - n));
    v[d + 1] = (hi >>> n) | (lo << (32 - n));
  } else {
    const m = n - 32;
    v[d] = (hi >>> m) | (lo << (32 - m));
    v[d + 1] = (lo >>> m) | (hi << (32 - m));
  }
}

function mix(v, m, a, b, c, d, x, y) {
  add(v, a, b);
  addWord(v, a, m[x], m[x + 1]);
  xorRotate(v, d, a, 32);
  add(v, c, d);
  xorRotate(v, b, c, 24);
  add(v, a, b);
  addWord(v, a, m[y], m[y + 1]);
  xorRotate(v, d, a, 16);
  add(v, c, d);
  xorRotate(v, b, c, 63);
}

function compress(h, block, total, last) {
  const v = new Uint32Array(32);
  const m = new Uint32Array(32);
  for (let i = 0; i < 16; i++) {
    v[i] = h[i];
    v[i + 16] = IV[i];
  }
  // The byte counter fits in 53 bits: its low and high 32-bit halves.
  v[24] ^= total >>> 0;
  v[25] ^= Math.floor(total / 0x100000000);
  if (last) {
    v[28] = ~v[28];
    v[29] = ~v[29];
  }
  for (let i = 0; i < 32; i++) {
    m[i] = block[4 * i] | (block[4 * i + 1] << 8) | (block[4 * i + 2] << 16) | (block[4 * i + 3] << 24);
  }
  for (let r = 0; r < 12; r++) {
    const s = SIGMA[r % 10];
    mix(v, m, 0, 8, 16, 24, s[0] * 2, s[1] * 2);
    mix(v, m, 2, 10, 18, 26, s[2] * 2, s[3] * 2);
    mix(v, m, 4, 12, 20, 28, s[4] * 2, s[5] * 2);
    mix(v, m, 6, 14, 22, 30, s[6] * 2, s[7] * 2);
    mix(v, m, 0, 10, 20, 30, s[8] * 2, s[9] * 2);
    mix(v, m, 2, 12, 22, 24, s[10] * 2, s[11] * 2);
    mix(v, m, 4, 14, 16, 26, s[12] * 2, s[13] * 2);
    mix(v, m, 6, 8, 18, 28, s[14] * 2, s[15] * 2);
  }
  for (let i = 0; i < 16; i++) h[i] ^= v[i] ^ v[i + 16];
}

export function blake2b(input, outlen) {
  if (!Number.isInteger(outlen) || outlen < 1 || outlen > 64) throw new RangeError('blake2b: outlen must be 1 to 64');
  const h = new Uint32Array(IV);
  h[0] ^= 0x01010000 ^ outlen; // parameter block: digest length, no key, fanout 1, depth 1
  const block = new Uint8Array(128);
  let offset = 0;
  // Every full block except the last one; the last (possibly partial, possibly empty) block is padded with zeros.
  while (input.length - offset > 128) {
    block.set(input.subarray(offset, offset + 128));
    offset += 128;
    compress(h, block, offset, false);
  }
  block.fill(0);
  block.set(input.subarray(offset));
  compress(h, block, input.length, true);
  const out = new Uint8Array(outlen);
  for (let i = 0; i < outlen; i++) out[i] = h[i >> 2] >>> (8 * (i & 3));
  return out;
}
