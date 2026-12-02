// Whispers: private messages from a human DM to one player.
//
// The channel of a room is a broadcast that everyone with the code hears, so a
// whisper never travels in clear:
//  - Each player makes an ECDH key pair for the session (memory only, the private
//    half can't even be exported) and sends the public half to the host in a
//    signed intent (`whisperKey`), so nobody can pass for that player.
//  - The host encrypts each whisper for that key (an ephemeral ECDH pair +
//    AES-GCM, bound to the room and to the player) and signs the whole message
//    with its signing key, the same one the players already trust for key lending
//    (keyLending.js): nobody else in the channel can pass for the DM.
//  - The host keeps the whispers in clear in the campaign (they are the DM's own
//    words, see utils/dmTable.js) and sends a player all of theirs again whenever
//    that player sends a new key (they reloaded, or the host came back).
//
// Message on the channel: host → player { t: 'whispers', to, b, s }
//   b: JSON text { to, items: [{ id, at, sealed: { epk, iv, ct } }] }, s: signature of b

import { publicOnly, signText, verifyText } from './security';

const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const AES = { name: 'AES-GCM', length: 256 };
const subtle = () => globalThis.crypto?.subtle || null;

const toBase64 = buffer => {
  const bytes = new Uint8Array(buffer);
  let text = '';
  bytes.forEach(b => { text += String.fromCharCode(b); });
  return btoa(text);
};
const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Most whispers sent to a player at once (the last ones). */
export const MAX_WHISPERS_SENT = 30;
/** Largest whisper accepted (characters, in clear). */
export const MAX_WHISPER_TEXT = 500;
const MAX_CT = 2400;

const purpose = (code, playerId) => new TextEncoder().encode(`grifo-tuerto:susurro:${code}:${playerId}`);

/** A player's key pair for whispers: { privateKey (not extractable), publicJwk }. */
export async function createWhisperKeys() {
  const pair = await subtle().generateKey(ECDH, false, ['deriveKey']);
  return { privateKey: pair.privateKey, publicJwk: publicOnly(await subtle().exportKey('jwk', pair.publicKey)) };
}

/** Encrypt a whisper for one player. @returns {Promise<{ epk, iv, ct }>} */
export async function sealWhisper(playerKey, text, { code, playerId }) {
  const pub = await subtle().importKey('jwk', publicOnly(playerKey), ECDH, false, []);
  const eph = await subtle().generateKey(ECDH, true, ['deriveKey']);
  const aes = await subtle().deriveKey({ name: 'ECDH', public: pub }, eph.privateKey, AES, false, ['encrypt']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(String(text).slice(0, MAX_WHISPER_TEXT));
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: purpose(code, playerId) }, aes, plain);
  return { epk: publicOnly(await subtle().exportKey('jwk', eph.publicKey)), iv: toBase64(iv), ct: toBase64(ct) };
}

const cleanSealed = raw => {
  if (!raw || typeof raw !== 'object') return null;
  const epk = publicOnly(raw.epk);
  const { iv, ct } = raw;
  if (!epk || typeof iv !== 'string' || typeof ct !== 'string' || iv.length > 24 || ct.length > MAX_CT || !B64.test(iv) || !B64.test(ct)) return null;
  return { epk, iv, ct };
};

/** The player opens a whisper. Never throws: anything odd is null. */
export async function openWhisper(privateKey, sealed, { code, playerId }) {
  try {
    const clean = cleanSealed(sealed);
    if (!clean) return null;
    const epk = await subtle().importKey('jwk', clean.epk, ECDH, false, []);
    const aes = await subtle().deriveKey({ name: 'ECDH', public: epk }, privateKey, AES, false, ['decrypt']);
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(clean.iv), additionalData: purpose(code, playerId) }, aes, fromBase64(clean.ct));
    return new TextDecoder().decode(plain).slice(0, MAX_WHISPER_TEXT);
  } catch {
    return null;
  }
}

/**
 * The host's message with a player's whispers (the last MAX_WHISPERS_SENT), encrypted
 * for them and signed by the host.
 * @param whispers [{ id, at, text }] in clear (the DM's)
 * @param signer { privateJwk } the host's signing key
 */
export async function buildWhisperMessage(whispers, { playerKey, playerId, code, signer }) {
  const items = [];
  for (const w of whispers.slice(-MAX_WHISPERS_SENT)) {
    items.push({ id: String(w.id), at: Number(w.at) || 0, sealed: await sealWhisper(playerKey, w.text, { code, playerId }) });
  }
  const b = JSON.stringify({ to: playerId, items });
  return { t: 'whispers', to: playerId, b, s: await signText(signer.privateJwk, b) };
}

/**
 * A player reads a whispers message: signed by the host they trust, for them.
 * @param hostSignKey the host's signing key (pinned from the lending offer)
 * @returns {Promise<[{ id, at, text }] | null>} null when it is not for them or not the host's
 */
export async function readWhisperMessage(msg, { hostSignKey, privateKey, playerId, code }) {
  if (!hostSignKey || !msg || msg.to !== playerId || typeof msg.b !== 'string' || typeof msg.s !== 'string') return null;
  if (!(await verifyText(hostSignKey, msg.b, msg.s))) return null;
  let body;
  try { body = JSON.parse(msg.b); } catch { return null; }
  if (body?.to !== playerId || !Array.isArray(body.items)) return null;
  const out = [];
  for (const item of body.items.slice(-MAX_WHISPERS_SENT)) {
    const text = await openWhisper(privateKey, item?.sealed, { code, playerId });
    if (text) out.push({ id: String(item.id).slice(0, 40), at: Number(item.at) || 0, text });
  }
  return out;
}
