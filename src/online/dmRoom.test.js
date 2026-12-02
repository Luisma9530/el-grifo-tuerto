import { describe, it, expect } from 'vitest';
import {
  createRoom, joinPlayer, setPresence, restoreRoom, roomToSave, setRoomMode, castVote, tallyAll, controllerOf, isDmRoom, seatLimit,
  claimCharacter, removePlayer, MAX_PLAYERS
} from './room';
import { addRequest, takeRequest, cooldownLeft, pendingRequest, describeRequest, REQUEST_COOLDOWN_MS, holdCharacter, releaseHeld, dmHolds } from './dmRoom';
import { sanitizeIntent, applyIntent } from './protocol';
import { publicRoom, buildSections } from './snapshot';
import { createAsks, publicAsks } from '../utils/dmRolls';
import { normalizeDmTable } from '../utils/dmTable';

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

describe('the DM plays the character of an absent player', () => {
  // Ana plays Brena and leaves; Bea stays
  const anaAway = () => setPresence(claimCharacter(dmRoom(), 'ana', 'brena', CHARS).room, ['bea'], CHARS);

  it('by default it waits for its player; the DM may take it and let it go', () => {
    let room = anaAway();
    expect(dmHolds(room, 'brena')).toBe(false);
    expect(applyIntent(room, game(), 'h', { type: 'act', characterId: 'brena', kind: 'text', payload: { text: 'Vigilo' } }).ok).toBe(false);
    room = holdCharacter(room, 'brena').room;
    expect(dmHolds(room, 'brena')).toBe(true);
    expect(publicRoom(room).dmHeld).toEqual(['brena']);
    const acted = applyIntent(room, game(), 'h', { type: 'act', characterId: 'brena', kind: 'text', payload: { text: 'Vigilo' } });
    expect(acted.ok).toBe(true);
    expect(acted.queued).toMatchObject({ playerId: 'h', characterId: 'brena' });
    // ...but the equipment and the level stay the player's
    expect(applyIntent(room, game(), 'h', { type: 'equip', characterId: 'brena', hands: {}, armorId: null }).ok).toBe(false);
    room = releaseHeld(room, 'brena');
    expect(dmHolds(room, 'brena')).toBe(false);
  });

  it('only characters of an absent player: not a free one, not one whose player is here', () => {
    expect(holdCharacter(anaAway(), 'tobias').ok).toBe(false);
    const here = claimCharacter(dmRoom(), 'ana', 'brena', CHARS).room;
    expect(holdCharacter(here, 'brena').ok).toBe(false);
    const duncan = setPresence(claimCharacter(setPresence(join(createRoom({ code: 'X', hostId: 'h', hostName: 'L' }), 'ana', 'Ana'), ['ana'], CHARS), 'ana', 'brena', CHARS).room, [], CHARS);
    expect(holdCharacter(duncan, 'brena').ok).toBe(false);
  });

  it('goes back to its player by itself when they come back (or are removed)', () => {
    const held = holdCharacter(anaAway(), 'brena').room;
    expect(setPresence(held, ['ana', 'bea'], CHARS).dmHeld).toEqual([]);
    expect(removePlayer(held, 'ana').dmHeld).toEqual([]);
    expect(restoreRoom(roomToSave(held), {}).dmHeld).toEqual([]);
  });
});

describe('the rolls a human DM asks for, online', () => {
  const asked = () => createAsks(normalizeDmTable({ enabled: true }), { characterIds: ['brena'], kind: 'skill', key: 'perception', dc: 18, forced: 'success' }).table;

  it('reach the players without the outcome the DM decided', () => {
    const sections = buildSections({ dmAsks: publicAsks(asked()) });
    expect(sections.dmAsks).toEqual([{ id: expect.any(String), characterId: 'brena', kind: 'skill', key: 'perception', dc: 18, mode: 'normal', label: 'Percepción' }]);
    // (even if someone passed the DM's own list by mistake)
    expect(JSON.stringify(buildSections({ dmAsks: asked().asks }))).not.toContain('success');
    expect(buildSections({}).dmAsks).toEqual([]);
  });

  it('are rolled by the player of that character only', () => {
    const table = asked();
    const askId = table.asks[0].id;
    expect(sanitizeIntent({ type: 'rollAnswer', askId, characterId: 'brena', forced: 'fail' })).toEqual({ ok: true, intent: { type: 'rollAnswer', askId, characterId: 'brena' } });
    expect(sanitizeIntent({ type: 'rollAnswer', characterId: 'brena' }).ok).toBe(false);
    const g = game({ askOf: id => table.asks.find(a => a.id === id) || null });
    const room = claimCharacter(dmRoom(), 'ana', 'brena', CHARS).room;
    const res = applyIntent(room, g, 'ana', { type: 'rollAnswer', askId, characterId: 'brena' });
    expect(res.direct).toEqual({ kind: 'rollAnswer', askId, characterId: 'brena' });
    // Not their character, not their roll, not pending, not the DM
    expect(applyIntent(room, g, 'bea', { type: 'rollAnswer', askId, characterId: 'brena' }).ok).toBe(false);
    expect(applyIntent(room, g, 'ana', { type: 'rollAnswer', askId: 'a_old', characterId: 'brena' }).error).toMatch(/pendiente/);
    const tobias = claimCharacter(room, 'bea', 'tobias', CHARS).room;
    expect(applyIntent(tobias, g, 'bea', { type: 'rollAnswer', askId, characterId: 'tobias' }).error).toMatch(/de Brena/);
    expect(applyIntent(room, g, 'h', { type: 'rollAnswer', askId, characterId: 'brena' }).ok).toBe(false);
  });
});

describe('with a human DM each player shops, orders, shares items and asks for rests', () => {
  const room = () => claimCharacter(claimCharacter(dmRoom(), 'ana', 'brena', CHARS).room, 'bea', 'tobias', CHARS).room;
  const g = (extra = {}) => game({ shopTypes: ['smith', 'general'], atTavern: true, sceneOf: () => ({ inCombat: false, finished: false }), ...extra });

  it('cleans the new intents', () => {
    expect(sanitizeIntent({ type: 'trade', characterId: 'brena', shopType: 'smith', op: 'buy', key: 'weapon:dagger', price: 0 }))
      .toEqual({ ok: true, intent: { type: 'trade', characterId: 'brena', shopType: 'smith', op: 'buy', key: 'weapon:dagger' } });
    expect(sanitizeIntent({ type: 'trade', characterId: 'brena', shopType: 'smith', op: 'sell', itemId: 'item_1' }).intent.itemId).toBe('item_1');
    expect(sanitizeIntent({ type: 'trade', characterId: 'brena', shopType: 'smith', op: 'steal', key: 'x' }).ok).toBe(false);
    expect(sanitizeIntent({ type: 'drink', characterId: 'brena', drinkId: 'ale' }).ok).toBe(true);
    expect(sanitizeIntent({ type: 'transfer', characterId: 'brena', toId: 'tobias', itemId: 'item_1' }).ok).toBe(true);
    expect(sanitizeIntent({ type: 'transfer', characterId: 'brena', itemId: 'item_1' }).ok).toBe(false);
    expect(sanitizeIntent({ type: 'restRequest', kind: 'long' })).toEqual({ ok: true, intent: { type: 'restRequest', kind: 'long' } });
    expect(sanitizeIntent({ type: 'restRequest', kind: 'nap' }).ok).toBe(false);
  });

  it('trade, drink and transfer reach the host for the player\'s own character only', () => {
    const trade = { type: 'trade', characterId: 'brena', shopType: 'smith', op: 'buy', key: 'weapon:dagger' };
    expect(applyIntent(room(), g(), 'ana', trade).direct).toEqual({ kind: 'trade', characterId: 'brena', shopType: 'smith', op: 'buy', key: 'weapon:dagger' });
    expect(applyIntent(room(), g(), 'bea', trade).error).toMatch(/No controlas/);
    expect(applyIntent(room(), g(), 'ana', { ...trade, shopType: 'alchemist' }).error).toMatch(/no hay esa tienda/);
    expect(applyIntent(room(), g({ sceneOf: () => ({ inCombat: true }) }), 'ana', trade).error).toMatch(/combate/);
    expect(applyIntent(room(), g(), 'ana', { type: 'drink', characterId: 'brena', drinkId: 'ale' }).direct.kind).toBe('drink');
    expect(applyIntent(room(), g({ atTavern: false }), 'ana', { type: 'drink', characterId: 'brena', drinkId: 'ale' }).error).toMatch(/taberna/);
    expect(applyIntent(room(), g(), 'ana', { type: 'transfer', characterId: 'brena', toId: 'tobias', itemId: 'i1' }).direct.kind).toBe('transfer');
    expect(applyIntent(room(), g(), 'ana', { type: 'transfer', characterId: 'tobias', toId: 'brena', itemId: 'i1' }).ok).toBe(false);
    expect(applyIntent(room(), g(), 'ana', { type: 'transfer', characterId: 'brena', toId: 'ghost', itemId: 'i1' }).ok).toBe(false);
    // The DM has no character; with Duncan the host still does these on their own screen
    expect(applyIntent(room(), g(), 'h', trade).ok).toBe(false);
    const duncan = claimCharacter(setPresence(join(createRoom({ code: 'X', hostId: 'h', hostName: 'L' }), 'ana', 'Ana'), ['ana'], CHARS), 'ana', 'brena', CHARS).room;
    expect(applyIntent(duncan, g(), 'ana', trade).error).toMatch(/anfitrión/);
  });

  it('a rest is asked of the DM, who accepts or not', () => {
    const res = applyIntent(room(), g(), 'ana', { type: 'restRequest', kind: 'long' });
    expect(res.request).toMatchObject({ kind: 'rest', playerId: 'ana', payload: { kind: 'long' } });
    expect(describeRequest(res.room, res.request)).toMatch(/^Ana pide un descanso largo/);
    expect(applyIntent(res.room, g(), 'ana', { type: 'restRequest', kind: 'short' }).error).toMatch(/Ya tienes una petición/);
    // Travel and rest are separate requests
    expect(applyIntent(res.room, g(), 'ana', { type: 'travelRequest', nodeId: 'port' }).ok).toBe(true);
    expect(applyIntent(dmRoom(), g(), 'ana', { type: 'restRequest', kind: 'long' }).error).toMatch(/personaje/);
    expect(applyIntent(room(), g({ inCombat: true }), 'ana', { type: 'restRequest', kind: 'long' }).ok).toBe(false);
  });

  it('the shops of the place reach the players', () => {
    const shop = { key: 'tavern:smith', type: 'smith', nodeId: 'tavern', place: 'La taberna', size: 2, stock: [{ key: 'weapon:dagger', qty: 3 }], secret: 1 };
    expect(buildSections({ shops: [shop] }).shops).toEqual([{ key: 'tavern:smith', type: 'smith', nodeId: 'tavern', place: 'La taberna', size: 2, stock: [{ key: 'weapon:dagger', qty: 3 }] }]);
    expect(buildSections({}).shops).toEqual([]);
  });
});
