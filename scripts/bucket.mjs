function cborTextString(text) {
  const bytes = Buffer.from(text, "utf8");
  const n = bytes.length;
  let header;
  if (n < 24) header = [0x60 + n];
  else if (n < 2 ** 8) header = [0x78, n];
  else if (n < 2 ** 16) header = [0x79, n >>> 8, n & 0xff];
  else header = [0x7a, n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  return [...header, ...bytes];
}

export function bucketingInput(flagKey, targetingKey) {
  return Uint8Array.from([0x82, ...cborTextString(flagKey), ...cborTextString(targetingKey)]);
}

const rotl32 = (x, r) => (x << r) | (x >>> (32 - r));

function scrambleBlock(k) {
  return Math.imul(rotl32(Math.imul(k, 0xcc9e2d51), 15), 0x1b873593);
}

export function murmurHash3x86_32(bytes, seed = 0) {
  let h = seed;
  const tail = bytes.length - (bytes.length % 4);
  for (let i = 0; i < tail; i += 4) {
    h ^= scrambleBlock(bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24));
    h = (Math.imul(rotl32(h, 13), 5) + 0xe6546b64) | 0;
  }
  let k = 0;
  for (let i = bytes.length - 1; i >= tail; i--) k = (k << 8) | bytes[i];
  if (bytes.length > tail) h ^= scrambleBlock(k);
  h ^= bytes.length;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export const bucketOfHash = (hash) => Number((BigInt(hash) * 100n) >> 32n);

export const bucket = (flagKey, targetingKey) => bucketOfHash(murmurHash3x86_32(bucketingInput(flagKey, targetingKey)));

export const rolloutVariant = (flagKey, targetingKey, share) => (bucket(flagKey, targetingKey) < share ? "on" : "off");
