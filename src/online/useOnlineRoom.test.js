import { describe, it, expect, afterEach } from 'vitest';
import { hostRoomFor, identityFor } from './useOnlineRoom';
import { createRoom, roomToSave, banPlayer, joinPlayer, CODE_LENGTH } from './room';
import { roomCodeOf } from './roomCode';
import { createIdentity } from './security';

describe('the room the host opens', () => {
  it('a new room: its code is the fingerprint of a new signing key', async () => {
    const { room, signer, print, renewed } = await hostRoomFor(null, { hostName: 'Luisma' });
    expect(room.code).toHaveLength(CODE_LENGTH);
    expect(room.code).toBe(await roomCodeOf(signer.publicJwk));
    expect(room.players[room.hostId].name).toBe('Luisma');
    expect(print).toBeTruthy();
    expect(renewed).toBe(false);
  });

  it('a room saved by an older version (6 random characters): same room, seats and key, new code', async () => {
    const signer = await createIdentity('s');
    let old = createRoom({ code: 'K7RM2Q', hostId: 'h_1', hostName: 'Luisma' });
    old = joinPlayer(old, { id: 'p_ana', name: 'Ana' }).room;
    old = { ...old, claims: { brena: 'p_ana' } };
    const saved = JSON.parse(JSON.stringify({ room: roomToSave(old), identities: { p_ana: { key: {}, seq: 3 } }, signer }));
    const { room, renewed, signer: kept } = await hostRoomFor(saved, { mode: 'dm' });
    expect(renewed).toBe(true);
    expect(room.code).toBe(await roomCodeOf(signer.publicJwk));
    expect(kept.publicJwk).toEqual(signer.publicJwk);
    expect(room.hostId).toBe('h_1');
    expect(room.claims).toEqual({ brena: 'p_ana' });
    expect(room.players.p_ana.name).toBe('Ana');
    expect(room.mode).toBe('dm');
    // Opened again: the code is already right
    const again = await hostRoomFor({ ...saved, room: roomToSave(room) });
    expect(again.renewed).toBe(false);
    expect(again.room.code).toBe(room.code);
  });

  it('a saved room without its key (older still): a new key and its code; the expelled stay out', async () => {
    const old = banPlayer(joinPlayer(createRoom({ code: 'ABC123', hostId: 'h_1', hostName: 'L' }), { id: 'p_eve', name: 'Eve' }).room, 'p_eve');
    const { room, signer, renewed } = await hostRoomFor({ room: roomToSave(old) });
    expect(renewed).toBe(true);
    expect(room.code).toBe(await roomCodeOf(signer.publicJwk));
    expect(room.banned).toEqual([{ id: 'p_eve', name: 'Eve' }]);
  });
});

describe('a player\'s identity in this browser', () => {
  afterEach(() => localStorage.clear());

  it('the same name keeps its identity when the room changes code', async () => {
    const first = await identityFor('AAAAABBBBB', 'Ana');
    expect(await identityFor('AAAAA-BBBBB', 'ana')).toEqual(first);
    // The host changed the code: the same identity, so the host still knows Ana
    expect(await identityFor('CCCCCDDDDD', 'Ana')).toEqual(first);
    // Another name: another identity
    expect((await identityFor('CCCCCDDDDD', 'Bea')).id).not.toBe(first.id);
  });

  it('an identity of an older version (kept only by code and name) is found by its name', async () => {
    const old = await createIdentity();
    localStorage.setItem('grifo_online_identity:K7RM2Q:ana', JSON.stringify(old));
    expect(await identityFor('NEWCODE234', 'Ana')).toEqual(old);
  });
});
