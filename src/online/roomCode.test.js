import { describe, it, expect } from 'vitest';
import { roomCodeOf, isRoomCodeOf, ROOM_ALPHABET } from './roomCode';
import { CODE_LENGTH, formatCode, isOldCode, normalizeCode } from './room';
import { createIdentity } from './security';

describe('the room code is the fingerprint of the host\'s key', () => {
  it('ten characters without look-alikes, always the same for a key', async () => {
    const { publicJwk } = await createIdentity('s');
    const code = await roomCodeOf(publicJwk);
    expect(code).toHaveLength(CODE_LENGTH);
    expect([...code].every(c => ROOM_ALPHABET.includes(c))).toBe(true);
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]+$/);
    // (the same key gives the same code, also with the fields in another order)
    expect(await roomCodeOf({ y: publicJwk.y, x: publicJwk.x, crv: 'P-256', kty: 'EC' })).toBe(code);
  });

  it('another key, another code; a bad key, none', async () => {
    const a = await createIdentity('s');
    const b = await createIdentity('s');
    expect(await roomCodeOf(a.publicJwk)).not.toBe(await roomCodeOf(b.publicJwk));
    expect(await roomCodeOf({ kty: 'RSA' })).toBe('');
    expect(await roomCodeOf(null)).toBe('');
  });

  it('typed by hand: lower case, a dash or spaces are fine; another code is not', async () => {
    const { publicJwk } = await createIdentity('s');
    const code = await roomCodeOf(publicJwk);
    const typed = ` ${formatCode(code).toLowerCase().replace('-', ' - ')} `;
    expect(await isRoomCodeOf(typed, publicJwk)).toBe(true);
    expect(await isRoomCodeOf(code.slice(0, 6), publicJwk)).toBe(false);
    const other = await createIdentity('s');
    expect(await isRoomCodeOf(code, other.publicJwk)).toBe(false);
  });

  it('shown in two halves; the codes of the older version are recognised', () => {
    expect(formatCode('k7rm2q8xpa')).toBe('K7RM2-Q8XPA');
    expect(normalizeCode('K7RM2-Q8XPA')).toBe('K7RM2Q8XPA');
    expect(formatCode('ABC')).toBe('ABC');
    expect(isOldCode('K7RM2Q')).toBe(true);
    expect(isOldCode('K7RM2-Q8XPA')).toBe(false);
    expect(isOldCode('')).toBe(false);
  });
});
