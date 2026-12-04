// What the host sends to the players goes signed.
//
// The channel of a room is open to whoever knows its code (transport.js), and a
// broadcast does not say who sent it. So every message of the host to the players
// (`welcome`, `state`, `notice`) carries the host's public signing key and a
// signature, and a player accepts only those signed by the key whose fingerprint
// is the room code (roomCode.js), or the one in the link (`&h=`, keyLending.js
// keyPrint) when there is one too:
//
//   { t, ...fields, k: hostPublicKey, n: counter, sig }
//   sig = ECDSA over JSON.stringify(the message without `sig`)
//
// The text that travels is that same JSON (transport.js), so the player gets the
// fields in the same order and checks exactly what was signed.
//
// Replays: `n` only goes up (a time, or one more than the last). A `welcome`
// answers one `hello` (it carries its `re`, a random value of that hello) and sets
// where the counter starts; afterwards a player takes only messages with a higher
// `n`. An old message of the host sent again by someone else is ignored.

import { publicOnly, sameKey, verifyText } from './security';
import { isRoomCodeOf } from './roomCode';
import { keyPrint } from './keyLending';

const ALGO = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };

const toBase64 = buffer => {
  const bytes = new Uint8Array(buffer);
  let text = '';
  bytes.forEach(b => { text += String.fromCharCode(b); });
  return btoa(text);
};

/** The text a signature covers: the message without `sig`. */
const signedText = message => {
  const { sig: _sig, ...rest } = message;
  return JSON.stringify(rest);
};

/**
 * The host's side: signs messages one after the other (in the order given).
 * @param signer { publicJwk, privateJwk } (security.js createIdentity)
 * @returns {{ sign(message) => Promise<object> }} the message with k, n and sig
 */
export function createHostSigner(signer, now = () => Date.now()) {
  const k = publicOnly(signer?.publicJwk);
  if (!k || !signer?.privateJwk) throw new Error('Falta la clave de firma del anfitrión.');
  const keyPromise = globalThis.crypto.subtle.importKey('jwk', signer.privateJwk, ALGO, false, ['sign']);
  let last = 0;
  return {
    key: k,
    async sign(message) {
      last = Math.max(now(), last + 1);
      const body = { ...message, k, n: last };
      const sig = await globalThis.crypto.subtle.sign(SIGN, await keyPromise, new TextEncoder().encode(JSON.stringify(body)));
      return { ...body, sig: toBase64(sig) };
    }
  };
}

/**
 * A player's side: which host to trust and whether a message comes from it.
 * @param code the room code (as typed or from the link)
 * @param hostPrint the fingerprint from the link (`&h=`), if any
 */
export function createHostVerifier({ code, hostPrint = '' }) {
  let pinned = null;
  return {
    /** The host's signing key, once a message of it was checked (null before). */
    get pinned() { return pinned; },
    /**
     * Is this message signed by the room's host? (never throws)
     * @returns {Promise<boolean>}
     */
    async check(message) {
      try {
        if (!message || typeof message !== 'object' || typeof message.sig !== 'string') return false;
        const k = publicOnly(message.k);
        if (!k || !Number.isFinite(message.n)) return false;
        if (pinned) {
          if (!sameKey(pinned, k)) return false;
        } else {
          if (!(await isRoomCodeOf(code, k))) return false;
          if (hostPrint && (await keyPrint(k)) !== hostPrint) return false;
        }
        if (!(await verifyText(k, signedText(message), message.sig))) return false;
        if (!pinned) pinned = k;
        return true;
      } catch {
        return false;
      }
    }
  };
}
