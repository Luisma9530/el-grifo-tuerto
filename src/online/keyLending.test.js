import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  createLendingOffer, verifyLendingOffer, sealKey, openSealedKey, keyPrint, isPlausibleGeminiKey, createKeyVault
} from './keyLending';
import { createIdentity, signText, containsSecret, memorySecretCount } from './security';
import { createLocalTransport } from './transport';
import { createHostSession, createGuestSession } from './session';
import { createRoom } from './room';
import { buildSections } from './snapshot';
import { roomCodeOf } from './roomCode';
import { sanitizeIntent } from './protocol';
import { sceneApiKeys, lentKeysByScene, sharedLentKeys } from '../utils/sceneKeys';

// Fictitious keys (the shape of a Gemini key, never real ones)
const ANA_KEY = 'AIzaFAKE-ana-0000000000000000000000';
const BEA_KEY = 'AIzaFAKE-bea-1111111111111111111111';
const HOST_KEY = 'AIzaFAKE-host-222222222222222222222';
// Ana has two Google accounts: a key from each
const ANA_KEY_2 = 'AIzaFAKE-ana2-333333333333333333333';

const flush = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0));
};

describe('the encryption of a lent key', () => {
  it('only the host opens it, for that room and that player', async () => {
    const signer = await createIdentity('s');
    const { privateKey, offer } = await createLendingOffer(signer);
    const sealed = await sealKey(offer.hostKey, ANA_KEY, { code: 'ABC123', playerId: 'p_ana' });
    expect(JSON.stringify(sealed)).not.toContain(ANA_KEY);
    expect(JSON.stringify(sealed)).not.toContain('ana-0000');
    expect(await openSealedKey(privateKey, sealed, { code: 'ABC123', playerId: 'p_ana' })).toBe(ANA_KEY);
    // Resent as someone else's, or in another room: it does not open
    expect(await openSealedKey(privateKey, sealed, { code: 'ABC123', playerId: 'p_eve' })).toBeNull();
    expect(await openSealedKey(privateKey, sealed, { code: 'OTRA', playerId: 'p_ana' })).toBeNull();
    // Another host's key does not open it either
    const other = await createLendingOffer(signer);
    expect(await openSealedKey(other.privateKey, sealed, { code: 'ABC123', playerId: 'p_ana' })).toBeNull();
    expect(await openSealedKey(privateKey, { ...sealed, ct: 'basura' }, { code: 'ABC123', playerId: 'p_ana' })).toBeNull();
  });

  it('what opens must look like a Gemini key', async () => {
    const { privateKey, offer } = await createLendingOffer(await createIdentity('s'));
    const sealed = await sealKey(offer.hostKey, 'hola <script>', { code: 'A', playerId: 'p' });
    expect(await openSealedKey(privateKey, sealed, { code: 'A', playerId: 'p' })).toBeNull();
    expect(isPlausibleGeminiKey(ANA_KEY)).toBe(true);
    expect(isPlausibleGeminiKey('corta')).toBe(false);
  });

  it('a player trusts only the host it pinned (or the one in the link)', async () => {
    const host = await createIdentity('s');
    const eve = await createIdentity('s');
    const real = (await createLendingOffer(host)).offer;
    const fake = (await createLendingOffer(eve)).offer;
    expect(await verifyLendingOffer(real)).not.toBeNull();
    expect(await verifyLendingOffer(fake, { pinned: host.publicJwk })).toBeNull();
    expect(await verifyLendingOffer(fake, { print: await keyPrint(host.publicJwk) })).toBeNull();
    expect(await verifyLendingOffer(real, { print: await keyPrint(host.publicJwk) })).not.toBeNull();
    // Eve signing a host key that is not hers with her key, but claiming the host's signing key
    const forged = { ...fake, signKey: host.publicJwk };
    expect(await verifyLendingOffer(forged)).toBeNull();
    expect(await verifyLendingOffer({ ...real, sig: await signText(eve.privateJwk, 'x') })).toBeNull();
  });

  it('the intent carries only the sealed key, with its sizes checked', async () => {
    const { offer } = await createLendingOffer(await createIdentity('s'));
    const sealed = await sealKey(offer.hostKey, ANA_KEY, { code: 'A', playerId: 'p' });
    expect(sanitizeIntent({ type: 'lend', sealed, slot: 'k1-abcd', key: ANA_KEY })).toEqual({ ok: true, intent: { type: 'lend', sealed, slot: 'k1-abcd' } });
    expect(sanitizeIntent({ type: 'lend', sealed }).ok).toBe(false); // each key needs its slot
    expect(sanitizeIntent({ type: 'lend', sealed, slot: '<script>' }).ok).toBe(false);
    expect(sanitizeIntent({ type: 'lend', sealed: { ...sealed, ct: 'x'.repeat(500) }, slot: 'k1-abcd' }).ok).toBe(false);
    expect(sanitizeIntent({ type: 'lend', key: ANA_KEY, slot: 'k1-abcd' }).ok).toBe(false);
    expect(sanitizeIntent({ type: 'unlend' })).toEqual({ ok: true, intent: { type: 'unlend' } });
    expect(sanitizeIntent({ type: 'unlend', slot: 'k1-abcd' })).toEqual({ ok: true, intent: { type: 'unlend', slot: 'k1-abcd' } });
  });

  it('the vault keeps the keys in memory only, and they are secrets while held', () => {
    const vault = createKeyVault({ maxPerPlayer: 2 });
    expect(vault.put('p_ana', 's1', ANA_KEY)).toBe('added');
    expect(vault.put('p_ana', 's2', ANA_KEY_2)).toBe('added');
    expect(vault.put('p_ana', 's3', ANA_KEY)).toBe('same'); // the same key twice counts once
    expect(vault.put('p_ana', 's4', 'AIzaFAKE-ana3-444444444444444444444')).toBe('full');
    expect(vault.put('p_bea', 's1', BEA_KEY)).toBe('added');
    expect(containsSecret(`hola ${ANA_KEY}`)).toBe(true);
    expect(containsSecret(`hola ${ANA_KEY_2}`)).toBe(true);
    expect(vault.lenders()).toEqual(['p_ana', 'p_bea']);
    // What may be shared: the slots, never the keys
    expect(vault.slots()).toEqual({ p_ana: ['s1', 's2'], p_bea: ['s1'] });
    expect(JSON.stringify(vault.slots())).not.toContain('AIza');
    // One key taken back: the other stays
    expect(vault.drop('p_ana', 's1')).toBe(true);
    expect(vault.all()).toEqual({ p_ana: [ANA_KEY_2], p_bea: [BEA_KEY] });
    expect(containsSecret(`hola ${ANA_KEY}`)).toBe(false);
    expect(vault.keepOnly(['p_bea'])).toBe(true);
    expect(vault.all()).toEqual({ p_bea: [BEA_KEY] });
    expect(containsSecret(`hola ${ANA_KEY_2}`)).toBe(false);
    vault.clear();
    expect(memorySecretCount()).toBe(0);
  });
});

// An in-memory BroadcastChannel that also records everything sent on it
function makeBus(log) {
  const channels = new Map();
  return name => {
    const list = channels.get(name) || new Set();
    channels.set(name, list);
    const ch = {
      onmessage: null,
      postMessage(data) {
        const copy = JSON.parse(JSON.stringify(data));
        log.push(JSON.stringify(data));
        list.forEach(other => { if (other !== ch) queueMicrotask(() => other.onmessage?.({ data: copy })); });
      },
      close() { list.delete(ch); }
    };
    list.add(ch);
    return ch;
  };
}

describe('lending a key in a room (local transport)', () => {
  let bus;
  let log;
  let host;
  let lenders;
  let transports;
  let sessions;
  let signer;
  let CODE;
  const tab = selfId => {
    const t = createLocalTransport({ code: CODE, selfId, makeChannel: bus, heartbeatMs: 60_000 });
    transports.push(t);
    return t;
  };
  const guest = async (name, { hostPrint = '' } = {}) => {
    const identity = await createIdentity();
    const transport = tab(identity.id);
    const session = createGuestSession({ transport, identity, name, code: CODE, hostPrint, helloRetryMs: 60_000 });
    sessions.push(session);
    return { identity, transport, session };
  };
  const allStorage = () => Object.keys(localStorage).map(k => `${k}=${localStorage.getItem(k)}`).join('\n');

  beforeEach(async () => {
    transports = [];
    sessions = [];
    log = [];
    lenders = [];
    // The host has a key of its own in this browser
    localStorage.setItem('tavern_gemini_keys', JSON.stringify([{ id: 'k', label: 'Mía', key: HOST_KEY }]));
    bus = makeBus(log);
    signer = await createIdentity('s');
    CODE = await roomCodeOf(signer.publicJwk);
    host = createHostSession({
      transport: tab('h'),
      room: createRoom({ code: CODE, hostId: 'h', hostName: 'Luisma' }),
      getGame: () => ({ characterIds: ['brena', 'tobias'], names: { brena: 'Brena', tobias: 'Tobías' } }),
      signer,
      onLending: ids => { lenders = ids; },
      throttleMs: 0
    });
    host.publish(buildSections({ title: 'Prueba', party: { members: [{ id: 'brena', name: 'Brena' }] }, messages: [] }));
    await flush();
  });
  afterEach(() => {
    host.close();
    sessions.forEach(x => x.close());
    transports.splice(0).forEach(t => t.close());
    localStorage.clear();
  });

  it('the key reaches only the host, in memory, and never travels in clear', async () => {
    const ana = await guest('Ana');
    const bea = await guest('Bea');
    await flush();
    expect(ana.session.state.lending.ready).toBe(true);

    // Ana pasted her key (it is not in this browser's storage)
    expect(await ana.session.lendKey(ANA_KEY)).toMatchObject({ ok: true });
    await flush();
    await host.settle();
    await flush();

    expect(host.lentKeys()).toEqual({ [ana.identity.id]: [ANA_KEY] });
    expect(lenders).toEqual([ana.identity.id]);
    expect(ana.session.state.lending.lent).toBe(1);
    // The others see who lent one, never the key
    expect(bea.session.state.view.lending.lenders).toEqual([ana.identity.id]);
    expect(JSON.stringify(bea.session.state)).not.toContain(ANA_KEY);
    expect(JSON.stringify(host.room)).not.toContain(ANA_KEY);
    // Nothing on the channel carried it in clear (nor any part of it)
    expect(log.length).toBeGreaterThan(5);
    expect(log.some(m => m.includes(ANA_KEY) || m.includes('ana-0000'))).toBe(false);
    expect(log.some(m => m.includes(HOST_KEY))).toBe(false);
    // Nor is it stored anywhere
    expect(allStorage()).not.toContain(ANA_KEY);
    expect(JSON.stringify(sessionStorage)).not.toContain(ANA_KEY);
  });

  it('while held, nothing that contains it can be sent (chat, state...)', async () => {
    const ana = await guest('Ana');
    await flush();
    await ana.session.lendKey(ANA_KEY);
    await flush();
    await host.settle();
    await flush();
    // Ana pastes it in the chat by mistake: her transport refuses it
    const before = log.length;
    await ana.session.send({ type: 'chat', text: `mi clave es ${ANA_KEY}` });
    await flush();
    expect(log.slice(before).some(m => m.includes(ANA_KEY))).toBe(false);
    // And the host can't share it either
    expect(() => host.notice('x', ANA_KEY)).not.toThrow();
    expect(log.some(m => m.includes(ANA_KEY))).toBe(false);
  });

  it('it goes when the player takes it back or leaves the room', async () => {
    const ana = await guest('Ana');
    const bea = await guest('Bea');
    await flush();
    await ana.session.lendKey(ANA_KEY);
    await bea.session.lendKey(BEA_KEY);
    await flush();
    await host.settle();
    await flush();
    expect(Object.keys(host.lentKeys()).sort()).toEqual([ana.identity.id, bea.identity.id].sort());

    // Bea withdraws it
    await bea.session.withdrawKey();
    await flush();
    await host.settle();
    await flush();
    expect(host.lentKeys()).toEqual({ [ana.identity.id]: [ANA_KEY] });
    expect(bea.session.state.lending.lent).toBe(0);

    // Ana closes her tab: the host forgets her key
    ana.session.close();
    await flush();
    expect(host.lentKeys()).toEqual({});
    expect(lenders).toEqual([]);
    expect(containsSecret(ANA_KEY, null)).toBe(false);
    bea.session.close();
    expect(memorySecretCount()).toBe(0);
  });

  it('a removed player takes their key, and closing the room forgets them all', async () => {
    const ana = await guest('Ana');
    await flush();
    await ana.session.lendKey(ANA_KEY);
    await flush();
    await host.settle();
    await flush();
    host.update(r => ({ ...r, players: Object.fromEntries(Object.entries(r.players).filter(([id]) => id !== ana.identity.id)) }));
    expect(host.lentKeys()).toEqual({});

    const bea = await guest('Bea');
    await flush();
    await bea.session.lendKey(BEA_KEY);
    await flush();
    await host.settle();
    await flush();
    expect(host.lentKeys()).toEqual({ [bea.identity.id]: [BEA_KEY] });
    host.close();
    expect(host.lentKeys()).toEqual({});
    bea.session.close();
    ana.session.close();
    expect(memorySecretCount()).toBe(0);
  });

  it('nobody can pass another player\'s sealed key as their own', async () => {
    const ana = await guest('Ana');
    const eve = await guest('Eve');
    await flush();
    await ana.session.lendKey(ANA_KEY);
    await flush();
    await host.settle();
    // Eve copies Ana's sealed key from the channel and sends it signed by herself
    const anaIntent = log.map(m => JSON.parse(m)).find(m => m.d && JSON.parse(m.d).t === 'intent' && JSON.parse(JSON.parse(m.d).b).type === 'lend');
    const { sealed, slot } = JSON.parse(JSON.parse(anaIntent.d).b);
    await eve.session.send({ type: 'lend', sealed, slot });
    await flush();
    await host.settle();
    await flush();
    expect(Object.keys(host.lentKeys())).toEqual([ana.identity.id]);
    expect(eve.session.state.notices.at(-1).text).toMatch(/no llegó bien/);
  });

  it('several keys of one player: each sealed for the host alone, counted, never in clear, and taken back one by one', async () => {
    const ana = await guest('Ana');
    const bea = await guest('Bea');
    await flush();
    expect((await ana.session.lendKey(ANA_KEY, 'Cuenta personal')).ok).toBe(true);
    expect((await ana.session.lendKey(ANA_KEY_2, 'Cuenta del trabajo')).ok).toBe(true);
    // The same key again is refused on her side
    expect((await ana.session.lendKey(ANA_KEY)).ok).toBe(false);
    await flush();
    await host.settle();
    await flush();

    expect(host.lentKeys()).toEqual({ [ana.identity.id]: [ANA_KEY, ANA_KEY_2] });
    expect(ana.session.state.lending.lent).toBe(2);
    expect(ana.session.state.lending.mine.map(m => [m.label, m.confirmed])).toEqual([['Cuenta personal', true], ['Cuenta del trabajo', true]]);
    // Bea sees how many, never which
    expect(bea.session.state.view.lending.slots[ana.identity.id]).toHaveLength(2);
    for (const key of [ANA_KEY, ANA_KEY_2]) {
      expect(JSON.stringify(bea.session.state)).not.toContain(key);
      expect(JSON.stringify(ana.session.state)).not.toContain(key);
      expect(log.some(m => m.includes(key))).toBe(false);
      expect(allStorage()).not.toContain(key);
      expect(containsSecret(`x ${key}`)).toBe(true);
    }
    // Labels stay on Ana's screen: they never travel either
    expect(log.some(m => m.includes('Cuenta personal'))).toBe(false);

    // She takes back the first one: the second stays
    const [first] = ana.session.state.lending.mine;
    await ana.session.withdrawKey(first.slot);
    await flush();
    await host.settle();
    await flush();
    expect(host.lentKeys()).toEqual({ [ana.identity.id]: [ANA_KEY_2] });
    expect(ana.session.state.lending.lent).toBe(1);
    expect(containsSecret(`x ${ANA_KEY}`)).toBe(false);

    // She leaves: the host forgets the rest
    ana.session.close();
    await flush();
    expect(host.lentKeys()).toEqual({});
    expect(containsSecret(`x ${ANA_KEY_2}`)).toBe(false);
    bea.session.close();
    expect(memorySecretCount()).toBe(0);
  });

  it('the host comes back: the player lends all their keys again', async () => {
    const ana = await guest('Ana');
    await flush();
    await ana.session.lendKey(ANA_KEY);
    await ana.session.lendKey(ANA_KEY_2);
    await flush();
    await host.settle();
    await flush();
    expect(host.lentKeys()[ana.identity.id]).toHaveLength(2);
    // The host's tab reloads: a new session (the keys in memory are gone), same signing key
    host.close();
    await flush();
    host = createHostSession({
      transport: tab('h'),
      room: createRoom({ code: CODE, hostId: 'h', hostName: 'Luisma' }),
      getGame: () => ({ characterIds: ['brena'], names: { brena: 'Brena' } }),
      signer,
      throttleMs: 0
    });
    host.publish(buildSections({ title: 'Prueba', party: { members: [] }, messages: [] }));
    expect(host.lentKeys()).toEqual({});
    // Ana's tab notices the host is back and lends both again
    for (let i = 0; i < 6; i++) {
      await flush();
      await host.settle();
    }
    expect(host.lentKeys()).toEqual({ [ana.identity.id]: [ANA_KEY, ANA_KEY_2] });
  });

  it('a player who typed the code lends only to the real host, even if a stranger answers too', async () => {
    // Eve knows the code and runs a host of her own on the same channel, with her own key
    const evil = createHostSession({
      transport: tab('eve'),
      room: createRoom({ code: CODE, hostId: 'eve', hostName: 'Eve' }),
      getGame: () => ({ characterIds: ['brena'], names: { brena: 'Brena' } }),
      signer: await createIdentity('s'),
      throttleMs: 0
    });
    evil.publish(buildSections({ title: 'Falso', party: { members: [] }, messages: [] }));
    await flush();
    // Ana came without the link (hostPrint empty): the code alone says who the host is
    const ana = await guest('Ana');
    await flush();
    expect(ana.session.state.hostId).toBe('h');
    expect(ana.session.state.view.meta.title).toBe('Prueba');
    expect((await ana.session.lendKey(ANA_KEY)).ok).toBe(true);
    await flush();
    await host.settle();
    await evil.settle();
    await flush();
    expect(host.lentKeys()).toEqual({ [ana.identity.id]: [ANA_KEY] });
    expect(evil.lentKeys()).toEqual({});
    await evil.close();
  });

  it('a player that came by the link trusts only the host of that link (no entry, no lending)', async () => {
    const wrong = await keyPrint((await createIdentity('s')).publicJwk);
    const ana = await guest('Ana', { hostPrint: wrong });
    await flush();
    expect(ana.session.state.status).toBe('joining');
    expect(ana.session.state.lending.ready).toBe(false);
    expect((await ana.session.lendKey(ANA_KEY)).ok).toBe(false);
    await flush();
    await host.settle();
    expect(host.lentKeys()).toEqual({});
    ana.session.close();
  });
});

describe('which keys Duncan uses', () => {
  const host = [{ key: 'host-1' }, { key: 'host-2' }];
  const lent = { p_ana: ['ana-k', 'ana-k2'], p_bea: ['bea-k'] };
  const playerOf = cid => ({ brena: 'h', tobias: 'p_ana', ilsa: 'p_bea', kael: 'p_cid' }[cid]);

  it('together: the lent keys join the host\'s pool', () => {
    // (all of each player's keys)
    expect(sceneApiKeys(host, { sharedKeys: sharedLentKeys(lent) }).map(k => k.key)).toEqual(['host-1', 'host-2', 'ana-k', 'ana-k2', 'bea-k']);
    expect(sceneApiKeys(host, { sharedKeys: [] })).toBe(host);
    // The same key twice counts once
    expect(sceneApiKeys(host, { sharedKeys: [{ key: 'host-1' }] }).length).toBe(2);
  });

  it('apart: each group uses the keys of its players; without, the host\'s', () => {
    const groups = [{ id: 'g1', memberIds: ['tobias'] }, { id: 'g2', memberIds: ['brena', 'ilsa'] }, { id: 'g3', memberIds: ['kael'] }];
    const byScene = lentKeysByScene({ groups, playerOf, lent, hostId: 'h', hostKeys: host });
    // Ana apart: her two keys, rotated by quota (the host's only as a reserve, see quotaRetry.test.js)
    expect(byScene.g1.map(k => k.key)).toEqual(['ana-k', 'ana-k2']);
    // The host plays in g2: its keys and Bea's
    expect(byScene.g2.map(k => k.key)).toEqual(['host-1', 'host-2', 'bea-k']);
    expect(byScene.g3).toBeUndefined();
    expect(sceneApiKeys(host, { sceneId: 'g1', keysByScene: byScene }).map(k => k.key)).toEqual(['ana-k', 'ana-k2']);
    expect(sceneApiKeys(host, { sceneId: 'g3', keysByScene: byScene })).toBe(host);
  });

  it('without lent keys, everything as today', () => {
    expect(sceneApiKeys(host)).toBe(host);
    expect(sceneApiKeys(host, { sceneId: 'g1', keysByScene: lentKeysByScene({ groups: [{ id: 'g1', memberIds: ['tobias'] }], playerOf, lent: {} }) })).toBe(host);
  });
});
