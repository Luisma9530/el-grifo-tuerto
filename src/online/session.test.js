import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createLocalTransport } from './transport';
import { createHostSession, createGuestSession } from './session';
import { createRoom, controllerOf, BANNED_ERROR } from './room';
import { createHostSigner } from './hostSign';
import { createIdentity, signText, assertNoSecrets, containsSecret } from './security';
import { buildSections } from './snapshot';
import { roomCodeOf } from './roomCode';

// An in-memory BroadcastChannel: every channel with the same name hears the others
function makeBus() {
  const channels = new Map();
  return name => {
    const list = channels.get(name) || new Set();
    channels.set(name, list);
    const ch = {
      onmessage: null,
      postMessage(data) {
        const copy = JSON.parse(JSON.stringify(data));
        list.forEach(other => { if (other !== ch) queueMicrotask(() => other.onmessage?.({ data: copy })); });
      },
      close() { list.delete(ch); }
    };
    list.add(ch);
    return ch;
  };
}

const flush = async (n = 12) => {
  for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0));
};

const GEMINI_KEY = 'AIzaSyTESTKEY-1234567890-abcdef';
const CHARS = ['brena', 'tobias', 'ilsa'];

describe('a game between tabs (local transport)', () => {
  // The host's signing key and its room code (roomCode.js), the same in every test
  let signer;
  let CODE;
  beforeAll(async () => {
    signer = await createIdentity('s');
    CODE = await roomCodeOf(signer.publicJwk);
  });
  let bus;
  let host;
  let combat;
  let direct;
  let game;
  const transports = [];
  const tab = (selfId) => {
    const t = createLocalTransport({ code: CODE, selfId, makeChannel: bus, heartbeatMs: 60_000 });
    transports.push(t);
    return t;
  };
  const guest = async (name) => {
    const identity = await createIdentity();
    const transport = tab(identity.id);
    const session = createGuestSession({ transport, identity, name, code: CODE, helloRetryMs: 60_000 });
    return { identity, transport, session };
  };

  beforeEach(() => {
    localStorage.setItem('tavern_gemini_keys', JSON.stringify([{ id: 'k', label: 'Mía', key: GEMINI_KEY }]));
    bus = makeBus();
    combat = vi.fn();
    direct = vi.fn();
    game = { characterIds: CHARS, names: { brena: 'Brena', tobias: 'Tobías', ilsa: 'Ilsa' }, inCombat: false, turnCharacterId: null, combatBusy: false };
    host = createHostSession({
      transport: tab('h'),
      room: createRoom({ code: CODE, hostId: 'h', hostName: 'Luisma' }),
      signer,
      getGame: () => game,
      onCombat: combat,
      onDirect: direct,
      throttleMs: 0
    });
    host.publish(buildSections({ title: 'Prueba', party: { members: [{ id: 'brena', name: 'Brena' }] }, messages: [{ sender: 'duncan', text: 'Hola', keyIndex: 0 }] }));
  });
  afterEach(() => {
    transports.splice(0).forEach(t => t.close());
    localStorage.clear();
  });

  it('players enter, get the whole state and choose their characters', async () => {
    const ana = await guest('Ana');
    await flush();
    expect(ana.session.state.status).toBe('joined');
    expect(ana.session.state.view.meta.title).toBe('Prueba');
    expect(host.room.players[ana.identity.id]).toMatchObject({ name: 'Ana', connected: true });

    await ana.session.send({ type: 'claim', characterId: 'brena' });
    await flush();
    await host.settle();
    expect(controllerOf(host.room, 'brena')).toBe(ana.identity.id);
    await flush();
    expect(ana.session.state.view.room.claims).toEqual({ brena: ana.identity.id });
  });

  it('a second player with the same name is refused', async () => {
    await guest('Ana');
    await flush();
    const other = await guest('ana');
    await flush();
    expect(other.session.state.status).toBe('rejected');
    expect(other.session.state.error).toMatch(/Ya hay alguien/);
  });

  it('only the player of the hero whose turn it is can act in combat', async () => {
    const ana = await guest('Ana');
    const bea = await guest('Bea');
    await flush();
    await ana.session.send({ type: 'claim', characterId: 'brena' });
    await bea.session.send({ type: 'claim', characterId: 'tobias' });
    await flush();
    await host.settle();
    game = { ...game, inCombat: true, turnCharacterId: 'brena' };

    await bea.session.send({ type: 'combat', characterId: 'brena', action: { type: 'dodge' } });
    await bea.session.send({ type: 'combat', characterId: 'tobias', action: { type: 'dodge' } });
    await flush();
    await host.settle();
    expect(combat).not.toHaveBeenCalled();
    await flush();
    expect(bea.session.state.notices.map(n => n.text)).toEqual(['No controlas a Brena.', 'Ahora es el turno de Brena.']);

    await ana.session.send({ type: 'combat', characterId: 'brena', action: { type: 'dodge' } });
    await flush();
    await host.settle();
    expect(combat).toHaveBeenCalledWith('brena', { type: 'dodge' }, ana.identity.id);
  });

  it('equipment and level up of your own character reach the host, never for another player', async () => {
    const ana = await guest('Ana');
    await flush();
    await ana.session.send({ type: 'claim', characterId: 'brena' });
    await flush();
    await host.settle();
    await ana.session.send({ type: 'equip', characterId: 'tobias', hands: { main: 'x', off: null }, armorId: null });
    await ana.session.send({ type: 'equip', characterId: 'brena', hands: { main: 'x', off: null }, armorId: null });
    await flush();
    await host.settle();
    expect(direct).toHaveBeenCalledTimes(1);
    expect(direct).toHaveBeenCalledWith({ kind: 'equip', characterId: 'brena', hands: { main: 'x', off: null }, armorId: null }, ana.identity.id);
    await flush();
    expect(ana.session.state.notices.map(n => n.text)).toEqual(['No controlas a Tobías.']);
  });

  it('outside combat the actions wait in a queue, in order', async () => {
    const ana = await guest('Ana');
    const bea = await guest('Bea');
    await flush();
    await ana.session.send({ type: 'claim', characterId: 'brena' });
    await bea.session.send({ type: 'claim', characterId: 'tobias' });
    await flush();
    await host.settle();
    await ana.session.send({ type: 'act', characterId: 'brena', kind: 'text', payload: { text: 'Abro la puerta' } });
    await flush();
    await host.settle();
    await bea.session.send({ type: 'act', characterId: 'tobias', kind: 'text', payload: { text: 'Vigilo el pasillo' } });
    await flush();
    await host.settle();
    expect(host.room.queue.map(q => q.label)).toEqual(['Brena: «Abro la puerta»', 'Tobías: «Vigilo el pasillo»']);
  });

  it('refuses intents signed by someone else, and replays', async () => {
    const ana = await guest('Ana');
    const bea = await guest('Bea');
    await flush();
    await ana.session.send({ type: 'claim', characterId: 'brena' });
    await flush();
    await host.settle();
    // Bea pretends to be Ana: she can't sign with Ana's key
    const b = JSON.stringify({ type: 'act', characterId: 'brena', kind: 'text', payload: { text: 'Me rindo' }, seq: Date.now() + 10_000 });
    bea.transport.send({ t: 'intent', id: ana.identity.id, b, s: await signText(bea.identity.privateJwk, b) });
    await flush();
    await host.settle();
    expect(host.room.queue).toHaveLength(0);

    // A message Ana really signed, sent twice: the second one is ignored
    const real = JSON.stringify({ type: 'chat', text: 'hola', seq: Date.now() + 20_000 });
    const sig = await signText(ana.identity.privateJwk, real);
    ana.transport.send({ t: 'intent', id: ana.identity.id, b: real, s: sig });
    ana.transport.send({ t: 'intent', id: ana.identity.id, b: real, s: sig });
    await flush();
    await host.settle();
    expect(host.room.chat).toHaveLength(1);
  });

  it('refuses a hello with a known id but another key (another browser)', async () => {
    const ana = await guest('Ana');
    await flush();
    const thief = await createIdentity();
    const t = tab(thief.id);
    const session = createGuestSession({ transport: t, identity: { ...thief, id: ana.identity.id }, name: 'Ana', code: CODE, helloRetryMs: 60_000 });
    await flush();
    expect(session.state.status).toBe('rejected');
  });

  it('a player who leaves gives their character to the host until they come back', async () => {
    const ana = await guest('Ana');
    await flush();
    await ana.session.send({ type: 'claim', characterId: 'brena' });
    await flush();
    await host.settle();
    ana.session.close();
    await flush();
    expect(host.room.players[ana.identity.id].connected).toBe(false);
    expect(controllerOf(host.room, 'brena')).toBe('h');

    // Same browser, same name: same identity
    const transport = tab(ana.identity.id);
    const back = createGuestSession({ transport, identity: ana.identity, name: 'Ana', code: CODE, helloRetryMs: 60_000 });
    await flush();
    expect(back.state.status).toBe('joined');
    expect(controllerOf(host.room, 'brena')).toBe(ana.identity.id);
  });

  it('the players see the room paused when the host leaves', async () => {
    const ana = await guest('Ana');
    await flush();
    expect(ana.session.state.hostOnline).toBe(true);
    host.close();
    await flush();
    expect(ana.session.state.hostOnline).toBe(false);
  });

  it('the Gemini key never leaves the browser', async () => {
    const seen = [];
    const spy = tab('spy');
    spy.onMessage(m => seen.push(JSON.stringify(m)));
    const ana = await guest('Ana');
    await flush();
    await ana.session.send({ type: 'chat', text: 'hola' });
    await flush();
    await host.settle();
    await flush();
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.some(text => text.includes(GEMINI_KEY))).toBe(false);
    // ...and if it ever got into a message, the transport would refuse to send it
    expect(() => host.notice('x', `mi clave es ${GEMINI_KEY}`)).not.toThrow();
    await flush();
    expect(seen.some(text => text.includes(GEMINI_KEY))).toBe(false);
    expect(() => spy.send({ text: GEMINI_KEY })).toThrow(/clave de Gemini/);
  });
});

describe('nobody passes for the host (signed messages)', () => {
  let signer;
  let eve;
  let CODE;
  let bus;
  let host;
  let log;
  const transports = [];
  beforeAll(async () => {
    signer = await createIdentity('s');
    eve = await createIdentity('s');
    CODE = await roomCodeOf(signer.publicJwk);
  });
  const tab = (selfId, code = CODE) => {
    const t = createLocalTransport({ code, selfId, makeChannel: bus, heartbeatMs: 60_000 });
    transports.push(t);
    return t;
  };
  const guest = async (name, identity = null) => {
    const id = identity || await createIdentity();
    const transport = tab(id.id);
    const session = createGuestSession({ transport, identity: id, name, code: CODE, helloRetryMs: 60_000 });
    return { identity: id, transport, session };
  };
  // Someone else on the channel: hears everything, writes whatever they want
  const spy = () => {
    const t = tab(`spy_${Math.random()}`);
    t.onMessage(m => log.push(m));
    return t;
  };
  const publish = title => host.publish(buildSections({ title, party: { members: [] }, messages: [] }));

  beforeEach(async () => {
    bus = makeBus();
    log = [];
    host = createHostSession({
      transport: tab('h'),
      room: createRoom({ code: CODE, hostId: 'h', hostName: 'Luisma' }),
      getGame: () => ({ characterIds: ['brena'], names: { brena: 'Brena' } }),
      signer,
      throttleMs: 0
    });
    publish('Prueba');
    await flush();
  });
  afterEach(() => {
    transports.splice(0).forEach(t => t.close());
    localStorage.clear();
  });

  it('a stranger who knows the code cannot send the players a false state, notice or expulsion', async () => {
    const ana = await guest('Ana');
    await flush();
    expect(ana.session.state.status).toBe('joined');
    const evil = spy();
    const fake = createHostSigner(eve);
    evil.send(await fake.sign({ t: 'state', full: true, s: { meta: { title: 'Falso' } } }));
    evil.send(await fake.sign({ t: 'notice', to: ana.identity.id, text: 'Has perdido todo tu oro' }));
    evil.send(await fake.sign({ t: 'welcome', to: ana.identity.id, ok: false, kicked: true, error: 'Fuera' }));
    // ...nor without a signature, as before
    evil.send({ t: 'state', s: { meta: { title: 'Sin firma' } } });
    evil.send({ t: 'notice', to: ana.identity.id, text: 'Sin firma' });
    await flush();
    expect(ana.session.state.status).toBe('joined');
    expect(ana.session.state.view.meta.title).toBe('Prueba');
    expect(ana.session.state.notices).toEqual([]);
    // The real host still gets through
    publish('Capítulo 2');
    await flush();
    expect(ana.session.state.view.meta.title).toBe('Capítulo 2');
  });

  it('a stranger who answers the hello first does not let anybody in (no host there)', async () => {
    // A channel with nobody but Eve, who pretends to be the host of CODE
    const lonely = makeBus();
    const evilTab = createLocalTransport({ code: CODE, selfId: 'eve', makeChannel: lonely, heartbeatMs: 60_000 });
    const fake = createHostSigner(eve);
    evilTab.onMessage(async m => {
      if (m.t !== 'hello') return;
      evilTab.send(await fake.sign({ t: 'welcome', to: m.id, ok: true, hostId: 'eve', re: m.re }));
      evilTab.send(await fake.sign({ t: 'state', full: true, s: { meta: { title: 'Falso' } } }));
    });
    const identity = await createIdentity();
    const transport = createLocalTransport({ code: CODE, selfId: identity.id, makeChannel: lonely, heartbeatMs: 60_000 });
    const session = createGuestSession({ transport, identity, name: 'Ana', code: CODE, helloRetryMs: 60_000 });
    await flush();
    expect(session.state.status).toBe('joining');
    expect(session.state.view).toEqual({});
    session.close();
    evilTab.close();
  });

  it('an old message of the host sent again is ignored', async () => {
    const evil = spy();
    const ana = await guest('Ana');
    await flush();
    const oldState = log.filter(m => m.t === 'state').at(-1);
    const oldWelcome = log.find(m => m.t === 'welcome');
    publish('Capítulo 2');
    await flush();
    expect(ana.session.state.view.meta.title).toBe('Capítulo 2');
    evil.send(oldState);
    evil.send(oldWelcome);
    await flush();
    expect(ana.session.state.view.meta.title).toBe('Capítulo 2');
    // Ana's own welcome sent again, then the old state: still ignored
    const hers = log.filter(m => m.t === 'welcome' && m.to === ana.identity.id).at(-1);
    evil.send(hers);
    evil.send(oldState);
    await flush();
    expect(ana.session.state.view.meta.title).toBe('Capítulo 2');
    // A rejection really signed by the host, for someone else's hello: not for Bea
    const cid = await guest('Bea');
    await flush();
    const refused = await guest('bea');
    await flush();
    expect(refused.session.state.status).toBe('rejected');
    const rejection = log.filter(m => m.t === 'welcome' && m.ok === false).at(-1);
    evil.send({ ...rejection });
    await flush();
    expect(cid.session.state.status).toBe('joined');
  });

  it('an expelled player is told, leaves the room and cannot come back (not even with another browser)', async () => {
    const ana = await guest('Ana');
    await flush();
    host.expel(ana.identity.id);
    await flush();
    expect(ana.session.state.status).toBe('rejected');
    expect(ana.session.state.error).toMatch(/te ha sacado/);
    expect(host.room.players[ana.identity.id]).toBeUndefined();
    expect(host.room.banned).toEqual([{ id: ana.identity.id, name: 'Ana' }]);
    ana.session.close();
    // Same browser
    const again = await guest('Ana', ana.identity);
    // Another browser, same name
    const other = await guest('ana');
    await flush();
    expect(again.session.state).toMatchObject({ status: 'rejected', error: BANNED_ERROR });
    expect(other.session.state).toMatchObject({ status: 'rejected', error: BANNED_ERROR });
    // The others are fine
    const bea = await guest('Bea');
    await flush();
    expect(bea.session.state.status).toBe('joined');
    // (the list never reaches the players)
    expect(bea.session.state.view.room.banned).toBeUndefined();
  });

  it('a flood of hellos: only a few new players are answered', async () => {
    const evil = spy();
    const key = (await createIdentity()).publicJwk;
    for (let i = 0; i < 20; i++) evil.send({ t: 'hello', id: `p_fake${i}`, name: `Falso ${i}`, key, re: 'x' });
    // The same id many times
    for (let i = 0; i < 10; i++) evil.send({ t: 'hello', id: 'p_same', name: 'Mismo', key, re: 'x' });
    await flush();
    const welcomes = log.filter(m => m.t === 'welcome');
    expect(welcomes.filter(m => m.to.startsWith('p_fake'))).toHaveLength(8);
    expect(welcomes.filter(m => m.to === 'p_same').length).toBeLessThanOrEqual(1);
  });

  it('sync only for connected players, and not too often', async () => {
    const evil = spy();
    const ana = await guest('Ana');
    await flush();
    const fulls = () => log.filter(m => m.t === 'state' && m.full).length;
    const before = fulls();
    evil.send({ t: 'sync', id: 'p_nadie' });
    evil.send({ t: 'sync', id: 'h' });
    await flush();
    expect(fulls()).toBe(before);
    for (let i = 0; i < 5; i++) evil.send({ t: 'sync', id: ana.identity.id });
    await flush();
    expect(fulls()).toBe(before + 1);
    // A player who left: no more syncs for them
    ana.session.close();
    await flush();
    expect(host.room.players[ana.identity.id].connected).toBe(false);
  });

  it('a notice for everyone (the code changed) reaches every player', async () => {
    const ana = await guest('Ana');
    const bea = await guest('Bea');
    await flush();
    host.noticeAll('El anfitrión ha cambiado el código de la sala. Pídele el enlace nuevo.');
    await flush();
    expect(ana.session.state.notices.map(n => n.text)).toEqual(['El anfitrión ha cambiado el código de la sala. Pídele el enlace nuevo.']);
    expect(bea.session.state.notices).toHaveLength(1);
  });
});

describe('secrets guard', () => {
  it('detects the stored keys and lets everything else through', () => {
    expect(containsSecret(`x${GEMINI_KEY}y`, [GEMINI_KEY])).toBe(true);
    expect(containsSecret('nada que ver', [GEMINI_KEY])).toBe(false);
    expect(assertNoSecrets({ a: 1 }, [GEMINI_KEY])).toBe('{"a":1}');
    expect(() => assertNoSecrets({ a: GEMINI_KEY }, [GEMINI_KEY])).toThrow();
  });
  it('the shared state carries no AI bookkeeping', () => {
    const sections = buildSections({ messages: [{ sender: 'duncan', text: 'hola', keyIndex: 2, totalKeys: 3 }] });
    expect(sections.chronicle[0].keyIndex).toBeUndefined();
    expect(sections.chronicle[0].totalKeys).toBeUndefined();
  });
});
