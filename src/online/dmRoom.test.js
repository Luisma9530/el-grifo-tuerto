import { describe, it, expect } from 'vitest';
import {
  createRoom, joinPlayer, setPresence, restoreRoom, roomToSave, setRoomMode, castVote, tallyAll, controllerOf, isDmRoom, seatLimit,
  claimCharacter, removePlayer, MAX_PLAYERS
} from './room';
import { addRequest, takeRequest, cooldownLeft, pendingRequest, describeRequest, REQUEST_COOLDOWN_MS } from './dmRoom';
import { sanitizeIntent, applyIntent } from './protocol';
import { publicRoom } from './snapshot';

const CHARS = ['brena', 'tobias'];
const join = (room, id, name) => joinPlayer(room, { id, name }).room;

/** A room with a human DM (Luisma) and two players. */
function dmRoom() {
  let room = createRoom({ code: 'ABC123', hostId: 'h', hostName: 'Luisma', mode: 'dm' });
  room = join(room, 'ana', 'Ana');
  room = join(room, 'bea', 'Bea');
  return setPresence(room, ['ana', 'bea'], CHARS);
}

const game = (extra = {}) => ({
  characterIds: CHARS, names: { brena: 'Brena', tobias: 'Tobías' }, inCombat: false,
  nodeIds: ['tavern', 'port'], labelFor: (kind, payload) => (payload.nodeId === 'port' ? 'Puerto Niebla' : 'La taberna'),
  now: () => 1_000_000, ...extra
});

describe('a room with a human DM', () => {
  it('remembers who narrates, also when it is saved and restored', () => {
    const room = dmRoom();
    expect(isDmRoom(room)).toBe(true);
    expect(isDmRoom(createRoom({ code: 'X', hostId: 'h', hostName: 'L' }))).toBe(false);
    const back = restoreRoom(roomToSave(room), { hostName: 'Luisma' });
    expect(back.mode).toBe('dm');
    expect(publicRoom(room).mode).toBe('dm');
  });

  it('has a seat more: the DM does not take a player\'s', () => {
    let room = createRoom({ code: 'X', hostId: 'h', hostName: 'DM', mode: 'dm' });
    expect(seatLimit(room)).toBe(MAX_PLAYERS + 1);
    ['a', 'b', 'c', 'd'].forEach(id => { room = join(room, id, `J${id}`); });
    expect(Object.keys(room.players)).toHaveLength(5);
    expect(joinPlayer(room, { id: 'e', name: 'Eva' }).ok).toBe(false);
    // With Duncan the host is one of the four
    let duncan = createRoom({ code: 'X', hostId: 'h', hostName: 'Host' });
    ['a', 'b', 'c'].forEach(id => { duncan = join(duncan, id, `J${id}`); });
    expect(joinPlayer(duncan, { id: 'd', name: 'Dani' }).ok).toBe(false);
  });

  it('has no votes: a leftover character waits for a player (nobody plays it meanwhile)', () => {
    const room = dmRoom();
    expect(castVote(room, 'ana', 'brena', 'bea', CHARS).ok).toBe(false);
    const tallied = tallyAll({ ...room, votes: { brena: { ana: 'bea', bea: 'bea' } } }, CHARS);
    expect(tallied.voted).toEqual({});
    expect(controllerOf(tallied, 'brena')).toBe('h');
    expect(claimCharacter(room, 'ana', 'brena', CHARS).ok).toBe(true);
  });

  it('can be chosen when the room opens (votes go)', () => {
    const room = { ...createRoom({ code: 'X', hostId: 'h', hostName: 'L' }), voted: { brena: 'ana' }, votes: { brena: { ana: 'ana' } } };
    const dm = setRoomMode(room, 'dm');
    expect(dm.mode).toBe('dm');
    expect(dm.voted).toEqual({});
    expect(setRoomMode(dm, 'nope')).toBe(dm);
    expect(setRoomMode(dm, 'duncan').mode).toBe('duncan');
  });
});

describe('requests to the DM (travel)', () => {
  it('a player asks once; a second one waits for the answer and then for the cooldown', () => {
    let room = dmRoom();
    const first = addRequest(room, 'ana', { kind: 'travel', payload: { nodeId: 'port' }, label: 'Puerto Niebla' }, 1000);
    expect(first.ok).toBe(true);
    room = first.room;
    expect(pendingRequest(room, 'ana')).toMatchObject({ payload: { nodeId: 'port' }, label: 'Puerto Niebla' });
    expect(describeRequest(room, first.request)).toBe('Ana quiere que el grupo viaje a Puerto Niebla.');
    expect(addRequest(room, 'ana', { payload: { nodeId: 'tavern' } }, 2000).error).toMatch(/esperando/);
    // Another player is not affected
    expect(addRequest(room, 'bea', { payload: { nodeId: 'tavern' } }, 2000).ok).toBe(true);

    const taken = takeRequest(room, first.request.id);
    expect(taken.request.id).toBe(first.request.id);
    room = taken.room;
    expect(pendingRequest(room, 'ana')).toBeNull();
    expect(cooldownLeft(room, 'ana', 'travel', 11_000)).toBe(REQUEST_COOLDOWN_MS - 10_000);
    expect(addRequest(room, 'ana', { payload: { nodeId: 'tavern' } }, 11_000).error).toMatch(/Espera 20 s/);
    expect(addRequest(room, 'ana', { payload: { nodeId: 'tavern' } }, 1000 + REQUEST_COOLDOWN_MS).ok).toBe(true);
  });

  it('only in a room with a human DM, never from the DM, and an unknown request is ignored', () => {
    const duncan = setPresence(join(createRoom({ code: 'X', hostId: 'h', hostName: 'L' }), 'ana', 'Ana'), ['ana']);
    expect(addRequest(duncan, 'ana', { payload: { nodeId: 'port' } }).ok).toBe(false);
    expect(addRequest(dmRoom(), 'h', { payload: { nodeId: 'port' } }).ok).toBe(false);
    const room = dmRoom();
    expect(takeRequest(room, 'nope')).toEqual({ room, request: null });
  });

  it('a removed player takes their requests with them; a restored room forgets them', () => {
    const { room } = addRequest(dmRoom(), 'ana', { payload: { nodeId: 'port' } }, 1000);
    expect(removePlayer(setPresence(room, ['bea']), 'ana').requests).toEqual([]);
    expect(restoreRoom(roomToSave(room), {}).requests).toEqual([]);
    expect(publicRoom(room).requests).toHaveLength(1);
  });
});

describe('the protocol with a human DM', () => {
  it('cleans a travel request and a whisper key', () => {
    expect(sanitizeIntent({ type: 'travelRequest', nodeId: 'port', extra: 1 })).toEqual({ ok: true, intent: { type: 'travelRequest', nodeId: 'port' } });
    expect(sanitizeIntent({ type: 'travelRequest', nodeId: '<script>' }).ok).toBe(false);
    const key = { kty: 'EC', crv: 'P-256', x: 'abc', y: 'def', d: 'SECRET' };
    expect(sanitizeIntent({ type: 'whisperKey', key }).intent.key).toEqual({ kty: 'EC', crv: 'P-256', x: 'abc', y: 'def' });
    expect(sanitizeIntent({ type: 'whisperKey', key: 'nope' }).ok).toBe(false);
  });

  it('a player asks to travel: the request reaches the room with the place\'s name', () => {
    const res = applyIntent(dmRoom(), game(), 'ana', { type: 'travelRequest', nodeId: 'port' });
    expect(res.ok).toBe(true);
    expect(res.request).toMatchObject({ playerId: 'ana', label: 'Puerto Niebla', at: 1_000_000 });
    expect(res.room.requests).toHaveLength(1);
    expect(applyIntent(dmRoom(), game(), 'ana', { type: 'travelRequest', nodeId: 'moon' }).ok).toBe(false);
    expect(applyIntent(dmRoom(), game({ inCombat: true }), 'ana', { type: 'travelRequest', nodeId: 'port' }).ok).toBe(false);
  });

  it('with Duncan the travels are still the host\'s', () => {
    const room = setPresence(join(createRoom({ code: 'X', hostId: 'h', hostName: 'L' }), 'ana', 'Ana'), ['ana'], CHARS);
    expect(applyIntent(room, game(), 'ana', { type: 'travelRequest', nodeId: 'port' }).error).toMatch(/anfitrión/);
  });

  it('the DM never plays a character', () => {
    const room = dmRoom();
    expect(applyIntent(room, game(), 'h', { type: 'claim', characterId: 'brena' }).ok).toBe(false);
    expect(applyIntent(room, game(), 'h', { type: 'act', characterId: 'brena', kind: 'text', payload: { text: 'Hola' } }).ok).toBe(false);
    // ...but talks in the chat like everyone else
    expect(applyIntent(room, game(), 'h', { type: 'chat', text: 'Bienvenidos' }).ok).toBe(true);
    // and the players do play
    const claimed = applyIntent(room, game(), 'ana', { type: 'claim', characterId: 'brena' });
    expect(claimed.ok).toBe(true);
    expect(applyIntent(claimed.room, game(), 'ana', { type: 'act', characterId: 'brena', kind: 'text', payload: { text: 'Abro la puerta' } }).queued).toBeTruthy();
  });
});
