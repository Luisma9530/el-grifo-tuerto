// React hooks for the online room: the host's end (in TavernApp) and a player's
// end (GuestTable). The logic lives in session.js; these keep it in React state
// and in localStorage (so a reload, or coming back later, keeps the same room,
// the same seats and the same signing keys).
//
// The room code is the fingerprint of the host's signing key (roomCode.js): a
// saved room whose code is not (an older version's 6 characters) gets the code of
// its key when it opens, and «Cambiar código de sala» makes a new key (and so a new
// code) keeping the room, the seats and the players' identities.
//
// A player's signing identity is kept per room code and name; with a new code
// (the host changed it, or an older room got its new one) the browser uses the
// identity it last used with that name, so the host still knows them.

import { useEffect, useRef, useState, useCallback } from 'react';
import { connectTransport } from './transport';
import { createHostSession, createGuestSession } from './session';
import { createRoom, restoreRoom, roomToSave, normalizeCode, cleanName, setRoomMode, unbanPlayer } from './room';
import { roomCodeOf } from './roomCode';
import { createIdentity, randomId } from './security';
import { keyPrint } from './keyLending';
import { storedPlayerName } from './playerName';

const HOST_KEY = campaignId => `grifo_online_host:${campaignId}`;
const IDENTITY_PREFIX = 'grifo_online_identity:';
const nameKey = name => cleanName(name).toLocaleLowerCase('es');
const IDENTITY_KEY = (code, name) => `${IDENTITY_PREFIX}${normalizeCode(code)}:${nameKey(name)}`;
// The identity last used with a name, whatever the room code
const LAST_IDENTITY_KEY = name => `grifo_online_identity_last:${nameKey(name)}`;

const read = key => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage full: the room still works, it just won't be remembered */ }
};

// The name last used to play online (its own small module, re-exported here)
export { storedPlayerName, storePlayerName } from './playerName';

/** Whether this campaign was being played online when the page was left (to reopen it). */
export const wasOnline = campaignId => Boolean(campaignId && read(HOST_KEY(campaignId))?.active);

/**
 * The room the host opens, from what was saved for the campaign (or a new one), with
 * its signing key; the code is that key's fingerprint (roomCode.js). A saved room
 * whose code is not (an older version) gets its new code: `renewed`.
 * @returns {Promise<{ room, signer: { publicJwk, privateJwk }, print, renewed: boolean }>}
 */
export async function hostRoomFor(saved, { hostName = null, mode = null, defaultName = 'Anfitrión' } = {}) {
  const kept = saved?.signer?.publicJwk && saved.signer.privateJwk ? saved.signer : await createIdentity('s');
  const signer = { publicJwk: kept.publicJwk, privateJwk: kept.privateJwk };
  const [code, print] = await Promise.all([roomCodeOf(signer.publicJwk), keyPrint(signer.publicJwk)]);
  const restored = saved?.room ? restoreRoom(saved.room, { hostName }) : null;
  const renewed = Boolean(restored && restored.code !== code);
  const made = restored ? { ...restored, code } : createRoom({ code, hostId: randomId('h'), hostName: hostName || defaultName });
  return { room: mode ? setRoomMode(made, mode) : made, signer, print, renewed };
}

/**
 * The host's end of a room for one campaign.
 * @param getGame () => context for checking intents (see protocol.js applyIntent)
 * @param onCombat (characterId, action, playerId) => void
 * @param onDirect (direct, playerId) => void (see protocol.js applyIntent)
 * @param getWhispers (playerId) => [{ id, at, text }] | null: a human DM's whispers (see whispers.js)
 */
export function useHostRoom({ campaignId, kind, getGame, onCombat, onDirect = () => {}, getWhispers = () => null }) {
  // renewed: the room got a new code when it opened (an older room): the players need the new link
  const [state, setState] = useState({ status: 'off', room: null, error: null, lenders: [], lentCounts: {}, print: '', renewed: false });
  const sessionRef = useRef(null);
  // The host's signing key (to sign its offer to receive lent keys), kept with the room
  const signerRef = useRef(null);
  const callbacks = useRef({ getGame, onCombat, onDirect, getWhispers });
  const openingRef = useRef(false);
  callbacks.current = { getGame, onCombat, onDirect, getWhispers };

  const save = useCallback((room, identities, active = true) => {
    if (!campaignId) return;
    // (never the lent keys: those live only in the session's memory)
    write(HOST_KEY(campaignId), { room: roomToSave(room), identities, active, ...(signerRef.current ? { signer: signerRef.current } : {}) });
  }, [campaignId]);

  // hostName: the name typed when opening it (null when it reopens by itself: the saved one is kept)
  // mode: who narrates, 'duncan' or 'dm' (a human DM); null keeps the saved room's
  const open = useCallback(async (hostName, { mode = null } = {}) => {
    // (one opening at a time: two at once would leave two sessions answering every player)
    if (!kind || !campaignId || sessionRef.current || openingRef.current) return;
    openingRef.current = true;
    setState(s => ({ ...s, status: 'opening', error: null }));
    const saved = read(HOST_KEY(campaignId));
    try {
      const { room, signer, print, renewed } = await hostRoomFor(saved, { hostName, mode, defaultName: storedPlayerName() || 'Anfitrión' });
      signerRef.current = signer;
      const transport = await connectTransport({ kind, code: room.code, selfId: room.hostId, meta: { role: 'host' } });
      const session = createHostSession({
        transport,
        room,
        identities: saved?.identities || {},
        getGame: () => callbacks.current.getGame(),
        onCombat: (...args) => callbacks.current.onCombat(...args),
        onDirect: (...args) => callbacks.current.onDirect(...args),
        onChange: (next, identities) => {
          setState(s => ({ ...s, room: next }));
          save(next, identities);
        },
        signer: signerRef.current,
        getWhispers: playerId => callbacks.current.getWhispers(playerId),
        onLending: (lenders, lentCounts) => setState(s => ({ ...s, lenders, lentCounts }))
      });
      sessionRef.current = session;
      save(room, session.identities);
      setState({ status: 'open', room: session.room, error: null, lenders: [], lentCounts: {}, print, renewed });
    } catch (err) {
      console.error(err);
      setState({ status: 'error', room: null, error: err?.message || 'No se pudo abrir la sala.', lenders: [], lentCounts: {}, print: '', renewed: false });
    } finally {
      openingRef.current = false;
    }
  }, [kind, campaignId, save]);

  const close = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    save(session.room, session.identities, false);
    sessionRef.current = null;
    session.close();
    setState({ status: 'off', room: null, error: null, lenders: [], lentCounts: {}, print: '', renewed: false });
  }, [save]);

  /**
   * A new room code (a new signing key): whoever had the old one can no longer enter
   * nor listen. The room, its seats and the players' identities stay; the players
   * the host trusts get the new link. The ones still on the old code are told.
   */
  const changeCode = useCallback(async () => {
    const session = sessionRef.current;
    if (!session || openingRef.current) return;
    const { room, identities } = session;
    sessionRef.current = null;
    session.noticeAll('El anfitrión ha cambiado el código de la sala. Pídele el enlace nuevo.');
    await session.close();
    signerRef.current = null;
    write(HOST_KEY(campaignId), { room: roomToSave(room), identities, active: true });
    setState(s => ({ ...s, status: 'opening', room: null }));
    await open(null);
  }, [campaignId, open]);

  // Leaving the campaign closes the room (it can be reopened with the same code)
  useEffect(() => () => {
    const session = sessionRef.current;
    if (session) {
      sessionRef.current = null;
      session.close();
    }
  }, [campaignId]);

  return {
    ...state,
    open,
    close,
    publish: useCallback(sections => sessionRef.current?.publish(sections), []),
    submit: useCallback(intent => sessionRef.current?.submit(intent) || { ok: false, error: 'La sala está cerrada.' }, []),
    update: useCallback(fn => sessionRef.current?.update(fn), []),
    /** Expel a player: out of the room and never let in again (until unbanned). */
    expel: useCallback(playerId => sessionRef.current?.expel(playerId), []),
    /** Let an expelled player in again. */
    unban: useCallback(playerId => sessionRef.current?.update(r => unbanPlayer(r, playerId)), []),
    changeCode,
    notice: useCallback((to, text) => sessionRef.current?.notice(to, text), []),
    /** Send a player their whispers again (a human DM wrote a new one). */
    sendWhispers: useCallback(playerId => sessionRef.current?.sendWhispers(playerId), []),
    /** The keys the players lent for this session: { [playerId]: key } (memory only, read when calling Duncan). */
    lentKeys: useCallback(() => sessionRef.current?.lentKeys() || {}, [])
  };
}

const validIdentity = saved => (saved?.id && saved.publicJwk && saved.privateJwk ? saved : null);

/** An identity kept for this name with another room code (an older version kept them only by code). */
function identityByName(name) {
  const last = validIdentity(read(LAST_IDENTITY_KEY(name)));
  if (last) return last;
  try {
    const suffix = `:${nameKey(name)}`;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(IDENTITY_PREFIX) && key.endsWith(suffix)) {
        const found = validIdentity(read(key));
        if (found) return found;
      }
    }
  } catch { /* no storage: a new identity */ }
  return null;
}

/**
 * The identity of this browser for a room and a name (made the first time). A new
 * code of a room already played (the host changed it) keeps the identity of that name.
 */
export async function identityFor(code, name) {
  const identity = validIdentity(read(IDENTITY_KEY(code, name))) || identityByName(name) || await createIdentity();
  write(IDENTITY_KEY(code, name), identity);
  write(LAST_IDENTITY_KEY(name), identity);
  return identity;
}

/** A player's end: enter the room `code` as `name` (hostPrint: the host's fingerprint from the link). */
export function useGuestRoom({ code, name, kind, hostPrint = '' }) {
  const [state, setState] = useState({ status: 'connecting', error: null, hostId: null, hostOnline: false, view: {}, notices: [], whispers: null, lending: { ready: false, lent: 0, sending: false, mine: [] } });
  const [playerId, setPlayerId] = useState(null);
  const sessionRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    let session = null;
    (async () => {
      try {
        const identity = await identityFor(code, name);
        if (cancelled) return;
        setPlayerId(identity.id);
        const transport = await connectTransport({ kind, code: normalizeCode(code), selfId: identity.id, meta: { role: 'player', name } });
        if (cancelled) {
          transport.close();
          return;
        }
        session = createGuestSession({ transport, identity, name, code: normalizeCode(code), hostPrint, onChange: next => setState(next) });
        sessionRef.current = session;
        setState(session.state);
      } catch (err) {
        console.error(err);
        if (!cancelled) setState(s => ({ ...s, status: 'rejected', error: err?.message || 'No se pudo conectar con la sala.' }));
      }
    })();
    return () => {
      cancelled = true;
      sessionRef.current = null;
      session?.close();
    };
  }, [code, name, kind, hostPrint]);

  return {
    ...state,
    playerId,
    send: useCallback(intent => sessionRef.current?.send(intent), []),
    dismissNotice: useCallback(() => sessionRef.current?.dismissNotice(), []),
    lendKey: useCallback((key, label) => sessionRef.current?.lendKey(key, label) || Promise.resolve({ ok: false, error: 'No estás en la sala.' }), []),
    withdrawKey: useCallback(slot => sessionRef.current?.withdrawKey(slot), [])
  };
}
