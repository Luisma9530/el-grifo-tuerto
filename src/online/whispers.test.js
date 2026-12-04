import { describe, it, expect, afterEach } from 'vitest';
import { createWhisperKeys, sealWhisper, openWhisper, buildWhisperMessage, readWhisperMessage } from './whispers';
import { createIdentity, signText } from './security';
import { createLocalTransport } from './transport';
import { createHostSession, createGuestSession } from './session';
import { createRoom } from './room';
import { buildSections } from './snapshot';
import { roomCodeOf } from './roomCode';

const flush = async (n = 12) => {
  for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0));
};

describe('whispers, encrypted for one player', () => {
  it('only that player opens them, and only in that room', async () => {
    const ana = await createWhisperKeys();
    const bea = await createWhisperKeys();
    const sealed = await sealWhisper(ana.publicJwk, 'La llave está bajo la losa', { code: 'ABC123', playerId: 'ana' });
    expect(JSON.stringify(sealed)).not.toContain('llave');
    expect(await openWhisper(ana.privateKey, sealed, { code: 'ABC123', playerId: 'ana' })).toBe('La llave está bajo la losa');
    expect(await openWhisper(bea.privateKey, sealed, { code: 'ABC123', playerId: 'ana' })).toBeNull();
    expect(await openWhisper(ana.privateKey, sealed, { code: 'OTHER1', playerId: 'ana' })).toBeNull();
    expect(await openWhisper(ana.privateKey, sealed, { code: 'ABC123', playerId: 'bea' })).toBeNull();
    expect(await openWhisper(ana.privateKey, { nope: 1 }, { code: 'ABC123', playerId: 'ana' })).toBeNull();
  });

  it('a message is read only when the host signed it, and only by whom it is for', async () => {
    const signer = await createIdentity('s');
    const ana = await createWhisperKeys();
    const msg = await buildWhisperMessage([{ id: 'w1', at: 1, text: 'Hola' }], { playerKey: ana.publicJwk, playerId: 'ana', code: 'ABC123', signer });
    const read = { hostSignKey: signer.publicJwk, privateKey: ana.privateKey, playerId: 'ana', code: 'ABC123' };
    expect(await readWhisperMessage(msg, read)).toEqual([{ id: 'w1', at: 1, text: 'Hola' }]);
    // Someone else in the channel signs a fake one
    const impostor = await createIdentity('s');
    const fake = await buildWhisperMessage([{ id: 'w2', at: 2, text: 'Ataca a Bea' }], { playerKey: ana.publicJwk, playerId: 'ana', code: 'ABC123', signer: impostor });
    expect(await readWhisperMessage(fake, read)).toBeNull();
    // ...or changes who it is for
    const b = msg.b.replace('"to":"ana"', '"to":"bea"');
    expect(await readWhisperMessage({ ...msg, to: 'bea', b, s: await signText(impostor.privateJwk, b) }, { ...read, playerId: 'bea' })).toBeNull();
    expect(await readWhisperMessage(msg, { ...read, hostSignKey: null })).toBeNull();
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

describe('whispers in a room with a human DM (local transport)', () => {
  const transports = [];
  const sessions = [];
  afterEach(() => {
    sessions.splice(0).forEach(s => s.close());
    transports.splice(0).forEach(t => t.close());
    localStorage.clear();
  });

  it('reach only their player, never in clear, and come back after a reload', async () => {
    const log = [];
    const bus = makeBus(log);
    const signer = await createIdentity('s');
    const CODE = await roomCodeOf(signer.publicJwk);
    const tab = selfId => {
      const t = createLocalTransport({ code: CODE, selfId, makeChannel: bus, heartbeatMs: 60_000 });
      transports.push(t);
      return t;
    };
    const whispers = {};
    const host = createHostSession({
      transport: tab('h'),
      room: createRoom({ code: CODE, hostId: 'h', hostName: 'Luisma', mode: 'dm' }),
      getGame: () => ({ characterIds: ['brena'], names: { brena: 'Brena' } }),
      signer,
      getWhispers: id => whispers[id] || [],
      throttleMs: 0
    });
    sessions.push(host);
    host.publish(buildSections({ title: 'Prueba', party: { members: [{ id: 'brena', name: 'Brena' }] }, messages: [] }));
    await flush();
    const guest = async name => {
      const identity = await createIdentity();
      const session = createGuestSession({ transport: tab(identity.id), identity, name, code: CODE, helloRetryMs: 60_000 });
      sessions.push(session);
      return { identity, session };
    };
    const ana = await guest('Ana');
    const bea = await guest('Bea');
    await flush();
    await host.settle();
    await flush();
    // Nothing yet: an empty list arrived
    expect(ana.session.state.whispers).toEqual([]);

    whispers[ana.identity.id] = [{ id: 'w1', at: 1, text: 'El tabernero te guiña un ojo' }];
    expect(await host.sendWhispers(ana.identity.id)).toBe(true);
    await flush();
    expect(ana.session.state.whispers).toEqual([{ id: 'w1', at: 1, text: 'El tabernero te guiña un ojo' }]);
    expect(bea.session.state.whispers).toEqual([]);
    expect(log.some(m => m.includes('guiña'))).toBe(false);

    // Ana reloads: a new key, and her whispers again
    sessions.splice(sessions.indexOf(ana.session), 1);
    ana.session.close();
    const identity = ana.identity;
    const again = createGuestSession({ transport: tab(identity.id), identity, name: 'Ana', code: CODE, helloRetryMs: 60_000 });
    sessions.push(again);
    await flush();
    await host.settle();
    await flush();
    expect(again.state.whispers).toEqual([{ id: 'w1', at: 1, text: 'El tabernero te guiña un ojo' }]);
  });
});
