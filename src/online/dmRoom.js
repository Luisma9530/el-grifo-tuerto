// A room with a human DM (`room.mode === 'dm'`, see room.js): the host directs the
// game instead of Duncan and has no character of their own.
//
// The players may ask the DM for things; the DM accepts or refuses each one:
// to travel (`kind: 'travel'`, payload { nodeId }: the DM decides when and where the
// party moves) and to rest (`kind: 'rest'`, payload { kind: 'short' | 'long' }: the
// whole party rests and a long rest is paid from the common purse). Later phases add
// their own kinds to the same list.
//
//   room.requests: [{ id, kind, playerId, payload, label, at }]   one pending per player and kind
//   room.askedAt:  { ['kind:playerId']: time }                    the last request, for the cooldown
//
// Plain data on the host's room (everyone can see the pending requests); these
// pure functions are the only way to change it.
//
// A character whose player is away waits for them. The DM may play it meanwhile
// (`room.dmHeld: [characterId]`, holdCharacter) and let it go whenever they want;
// it goes back to its player by itself when they come back (room.js pruneHeld).

import { isDmRoom, isConnected, playerName, awayOwnerOf } from './room';

/** How long a player waits between two requests of the same kind (ms). */
export const REQUEST_COOLDOWN_MS = 30_000;
export const REQUEST_KINDS = ['travel', 'rest'];
export const MAX_REQUESTS = 12;

const askedKey = (kind, playerId) => `${kind}:${playerId}`;

let seq = 0;
const nextId = () => `r_${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Milliseconds a player still has to wait before asking again (0: may ask now). */
export function cooldownLeft(room, playerId, kind = 'travel', now = Date.now(), cooldownMs = REQUEST_COOLDOWN_MS) {
  const at = room?.askedAt?.[askedKey(kind, playerId)];
  return at ? Math.max(0, at + cooldownMs - now) : 0;
}

/** The pending request of a player for a kind, if any. */
export const pendingRequest = (room, playerId, kind = 'travel') => (room?.requests || []).find(r => r.playerId === playerId && r.kind === kind) || null;

/**
 * A player asks the DM for something (travel: payload { nodeId }).
 * @returns {{ ok: true, room, request } | { ok: false, error }}
 */
export function addRequest(room, playerId, { kind = 'travel', payload = {}, label = '' } = {}, now = Date.now(), cooldownMs = REQUEST_COOLDOWN_MS) {
  if (!isDmRoom(room)) return { ok: false, error: 'Esta sala no tiene DM humano.' };
  if (!REQUEST_KINDS.includes(kind)) return { ok: false, error: 'Mensaje no válido.' };
  if (playerId === room.hostId) return { ok: false, error: 'El DM no se pide nada a sí mismo.' };
  if (!isConnected(room, playerId)) return { ok: false, error: 'No estás conectado a la sala.' };
  if (pendingRequest(room, playerId, kind)) return { ok: false, error: 'Ya tienes una petición esperando al DM: espera su respuesta.' };
  const wait = cooldownLeft(room, playerId, kind, now, cooldownMs);
  if (wait > 0) return { ok: false, error: `Espera ${Math.ceil(wait / 1000)} s antes de volver a pedírselo al DM.` };
  const requests = room.requests || [];
  if (requests.length >= MAX_REQUESTS) return { ok: false, error: 'El DM tiene demasiadas peticiones pendientes: espera un poco.' };
  const request = { id: nextId(), kind, playerId, payload, label: String(label || '').slice(0, 120), at: now };
  return {
    ok: true,
    request,
    room: { ...room, requests: [...requests, request], askedAt: { ...(room.askedAt || {}), [askedKey(kind, playerId)]: now } }
  };
}

/** The DM answers a request (accepted or not, it leaves the list). @returns {{ room, request|null }} */
export function takeRequest(room, requestId) {
  const request = (room?.requests || []).find(r => r.id === requestId) || null;
  if (!request) return { room, request: null };
  return { room: { ...room, requests: room.requests.filter(r => r.id !== requestId) }, request };
}

/** A line for the DM's screen: "Ana quiere que el grupo viaje a Puerto Niebla". */
export function describeRequest(room, request) {
  const who = playerName(room, request.playerId);
  if (request.kind === 'travel') return `${who} quiere que el grupo viaje a ${request.label || 'otro lugar'}.`;
  if (request.kind === 'rest') return `${who} pide un descanso ${request.payload?.kind === 'long' ? 'largo para el grupo (una noche; se paga una habitación por miembro)' : 'corto para el grupo (una hora)'}.`;
  return `${who}: ${request.label}`;
}

// ---------------------------------------------------------------- characters of absent players

/** Whether the DM plays this character now (its player is away). */
export const dmHolds = (room, characterId) => isDmRoom(room) && (room.dmHeld || []).includes(characterId) && Boolean(awayOwnerOf(room, characterId));

/** The DM takes a character while its player is away. @returns {{ ok, room } | { ok: false, error }} */
export function holdCharacter(room, characterId) {
  if (!isDmRoom(room)) return { ok: false, error: 'Esta sala no tiene DM humano.' };
  if (!awayOwnerOf(room, characterId)) return { ok: false, error: 'Solo puedes llevar el personaje de un jugador desconectado.' };
  if ((room.dmHeld || []).includes(characterId)) return { ok: true, room };
  return { ok: true, room: { ...room, dmHeld: [...(room.dmHeld || []), characterId] } };
}

/** The DM lets it go (it waits for its player again). */
export const releaseHeld = (room, characterId) => ((room.dmHeld || []).includes(characterId)
  ? { ...room, dmHeld: room.dmHeld.filter(cid => cid !== characterId) }
  : room);
