// The room code carries the host's fingerprint.
//
// Anyone who knows a room code can write on its channel (see transport.js), so a
// player must be able to tell the real host from someone else. The host signs
// everything it sends to the players (hostSign.js) with its signing key (kept with
// the room, see useOnlineRoom.js), and the room code IS a fingerprint of that key:
//
//   code = CODE_LENGTH characters of ROOM_ALPHABET taken from
//          PBKDF2-SHA-256(key, CODE_SALT, CODE_ITERATIONS)
//
// So whoever types the code by hand has the fingerprint too: a player trusts only
// messages signed by a key whose code is the one they typed. To pass for the host
// someone would need a key with the same code: about 31^10 ≈ 2^49 tries, each one
// costing CODE_ITERATIONS hashes (≈ 2^66 hashes in all), far too much for a table
// of friends' room. The code also stays unguessable (it comes from a random key).
//
// Changing the code means a new signing key (useOnlineRoom.js changeCode). Codes of
// an older version (6 random characters) are not fingerprints: the host makes a new
// code when such a room opens (useOnlineRoom.js open).
//
// The code is shown in two halves ("K7RM2-Q8XPA") to read it aloud; `normalizeCode`
// (room.js) drops the dash and spaces, and the alphabet has no look-alikes.

import { publicOnly } from './security';
import { normalizeCode, CODE_LENGTH } from './room';

export { CODE_LENGTH, formatCode, isOldCode } from './room';
export const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
export const CODE_ITERATIONS = 100_000;
const CODE_SALT = 'grifo-tuerto:codigo-de-sala:v2';

const subtle = () => globalThis.crypto?.subtle || null;
const cache = new Map(); // "x.y" -> code (the same key is checked many times)

/** The room code of a public signing key (CODE_LENGTH characters, '' for a bad key). */
export async function roomCodeOf(jwk) {
  const key = publicOnly(jwk);
  if (!key) return '';
  const id = `${key.x}.${key.y}`;
  if (cache.has(id)) return cache.get(id);
  const enc = new TextEncoder();
  const base = await subtle().importKey('raw', enc.encode(id), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(CODE_SALT), iterations: CODE_ITERATIONS }, base, 64);
  // 64 bits, read as a number in base 31 (31^10 < 2^50: the bias is negligible)
  let n = [...new Uint8Array(bits)].reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += ROOM_ALPHABET[Number(n % 31n)];
    n /= 31n;
  }
  if (cache.size > 50) cache.clear();
  cache.set(id, code);
  return code;
}

/** Whether `code` (as typed) is the code of that signing key. */
export async function isRoomCodeOf(code, jwk) {
  const clean = normalizeCode(code);
  return clean.length === CODE_LENGTH && clean === (await roomCodeOf(jwk));
}
