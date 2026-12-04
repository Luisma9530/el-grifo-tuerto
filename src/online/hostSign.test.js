import { describe, it, expect, beforeAll } from 'vitest';
import { createHostSigner, createHostVerifier } from './hostSign';
import { roomCodeOf } from './roomCode';
import { createIdentity, signText } from './security';
import { keyPrint } from './keyLending';

// What a player receives: the message as text on the network, parsed again
const onTheWire = message => JSON.parse(JSON.stringify(message));

describe('the host signs what it sends to the players', () => {
  let host;
  let eve;
  let CODE;
  beforeAll(async () => {
    host = await createIdentity('s');
    eve = await createIdentity('s');
    CODE = await roomCodeOf(host.publicJwk);
  });

  it('a player takes the messages of the host of the room code', async () => {
    const signer = createHostSigner(host);
    const verifier = createHostVerifier({ code: CODE });
    const welcome = onTheWire(await signer.sign({ t: 'welcome', to: 'p_ana', ok: true, hostId: 'h', re: 'n_1' }));
    expect(welcome).toMatchObject({ t: 'welcome', to: 'p_ana', ok: true, k: { x: host.publicJwk.x } });
    expect(await verifier.check(welcome)).toBe(true);
    expect(verifier.pinned).toMatchObject({ x: host.publicJwk.x, y: host.publicJwk.y });
    // The counter only goes up
    const state = onTheWire(await signer.sign({ t: 'state', s: { meta: { title: 'Hola' } } }));
    expect(state.n).toBeGreaterThan(welcome.n);
    expect(await verifier.check(state)).toBe(true);
  });

  it('refuses a message signed by someone else who knows the code', async () => {
    const verifier = createHostVerifier({ code: CODE });
    // Eve signs with her own key: it is not the key of this code
    const forged = onTheWire(await createHostSigner(eve).sign({ t: 'state', s: { meta: { title: 'Falso' } } }));
    expect(await verifier.check(forged)).toBe(false);
    // Eve puts the host's public key in it, but can only sign with hers
    const { sig: _sig, ...body } = forged;
    const withHostKey = { ...body, k: host.publicJwk };
    const lying = { ...withHostKey, sig: await signText(eve.privateJwk, JSON.stringify(withHostKey)) };
    expect(await verifier.check(onTheWire(lying))).toBe(false);
    // ...and nothing was pinned
    expect(verifier.pinned).toBeNull();
  });

  it('refuses messages changed on the way, unsigned or odd', async () => {
    const verifier = createHostVerifier({ code: CODE });
    const real = onTheWire(await createHostSigner(host).sign({ t: 'notice', to: 'p_ana', text: 'Tu turno' }));
    expect(await verifier.check({ ...real, text: 'Te has quedado sin oro' })).toBe(false);
    expect(await verifier.check({ ...real, n: real.n + 1 })).toBe(false);
    const { sig: _sig, ...unsigned } = real;
    expect(await verifier.check(unsigned)).toBe(false);
    expect(await verifier.check({ ...real, sig: 'basura' })).toBe(false);
    expect(await verifier.check(null)).toBe(false);
    expect(await verifier.check('texto')).toBe(false);
    expect(await verifier.check(real)).toBe(true);
  });

  it('once the host is known, only its key (and the one of the link, if any)', async () => {
    const verifier = createHostVerifier({ code: CODE, hostPrint: await keyPrint(host.publicJwk) });
    expect(await verifier.check(onTheWire(await createHostSigner(host).sign({ t: 'state', s: {} })))).toBe(true);
    expect(await verifier.check(onTheWire(await createHostSigner(eve).sign({ t: 'state', s: {} })))).toBe(false);
    // A link with another fingerprint: not even the host of the code is taken
    const wrongLink = createHostVerifier({ code: CODE, hostPrint: await keyPrint(eve.publicJwk) });
    expect(await wrongLink.check(onTheWire(await createHostSigner(host).sign({ t: 'state', s: {} })))).toBe(false);
  });

  it('a host without its signing key cannot send anything', () => {
    expect(() => createHostSigner(null)).toThrow();
    expect(() => createHostSigner({ publicJwk: host.publicJwk })).toThrow();
  });
});
