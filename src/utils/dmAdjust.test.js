import { describe, it, expect } from 'vitest';
import { applyDmAdjustment, itemCatalog } from './dmAdjust';
import { createParty, memberById } from './party';
import { hasCondition } from './conditions';

const hero = (id, name, extra = {}) => ({
  id, name, level: 1, xp: 0, hp: 10, maxHp: 12, classId: 'fighter', rulesVersion: '2024',
  stats: { fue: 14, des: 12, con: 12, int: 10, sab: 10, car: 10 }, inventory: [], conditions: [], ...extra
});
const party = () => createParty([hero('brena', 'Brena'), hero('tor', 'Tor')], { gold: 10 });

describe('what a human DM changes by hand', () => {
  it('gold: the common purse, never below 0, with copper', () => {
    const give = applyDmAdjustment(party(), { type: 'gold', amount: 25.5 });
    expect(give.party.gold).toBe(35.5);
    expect(give.text).toBe('💰 El grupo recibe 25 po 5 pp. Bolsa común: 35 po 5 pp.');
    const take = applyDmAdjustment(party(), { type: 'gold', amount: -40 });
    expect(take.party.gold).toBe(0);
    expect(take.text).toMatch(/pierde 10 po/);
    expect(applyDmAdjustment(take.party, { type: 'gold', amount: -1 }).ok).toBe(false);
    expect(applyDmAdjustment(party(), { type: 'gold', amount: 0 }).ok).toBe(false);
  });

  it('experience: to whom the DM says; taking it never drops below 0 nor a level', () => {
    const res = applyDmAdjustment(party(), { type: 'xp', targets: ['brena', 'tor'], amount: 300 });
    expect(memberById(res.party, 'brena').xp).toBe(300);
    expect(memberById(res.party, 'tor').xp).toBe(300);
    expect(res.ready).toEqual(['Brena', 'Tor']);
    expect(res.text).toBe('⭐ Brena y Tor reciben 300 PX. Brena y Tor ya pueden subir de nivel.');
    const take = applyDmAdjustment(res.party, { type: 'xp', targets: ['tor'], amount: -500 });
    expect(memberById(take.party, 'tor')).toMatchObject({ xp: 0, level: 1 });
    expect(applyDmAdjustment(party(), { type: 'xp', targets: ['nobody'], amount: 5 }).ok).toBe(false);
  });

  it('hit points: healing up to the maximum; at 0 they fall unconscious until healed', () => {
    const heal = applyDmAdjustment(party(), { type: 'hp', targets: ['brena'], amount: 50 });
    expect(memberById(heal.party, 'brena').hp).toBe(12);
    expect(heal.text).toBe('❤️ Brena recupera 2 PG (12/12).');
    const hurt = applyDmAdjustment(party(), { type: 'hp', targets: ['brena', 'tor'], amount: -15 });
    expect(memberById(hurt.party, 'brena').hp).toBe(0);
    expect(hasCondition(memberById(hurt.party, 'brena'), 'inconsciente')).toBe(true);
    expect(hurt.text).toBe('💥 Brena pierde 10 PG (0/12) y cae inconsciente; Tor pierde 10 PG (0/12) y cae inconsciente.');
    const back = applyDmAdjustment(hurt.party, { type: 'hp', targets: ['brena'], amount: 3 });
    expect(memberById(back.party, 'brena').hp).toBe(3);
    expect(hasCondition(memberById(back.party, 'brena'), 'inconsciente')).toBe(false);
    expect(back.text).toMatch(/vuelve en sí/);
    // The purse is not touched
    expect(hurt.party.gold).toBe(10);
  });

  it('conditions: the ones of the story are given; any is removed', () => {
    const res = applyDmAdjustment(party(), { type: 'condition', targets: ['tor'], id: 'envenenado', action: 'add' });
    expect(hasCondition(memberById(res.party, 'tor'), 'envenenado')).toBe(true);
    expect(res.text).toMatch(/Tor queda envenenado/);
    expect(applyDmAdjustment(party(), { type: 'condition', targets: ['tor'], id: 'derribado', action: 'add' }).ok).toBe(false);
    const off = applyDmAdjustment(res.party, { type: 'condition', targets: ['tor'], id: 'envenenado', action: 'remove' });
    expect(hasCondition(memberById(off.party, 'tor'), 'envenenado')).toBe(false);
    expect(applyDmAdjustment(off.party, { type: 'condition', targets: ['tor'], id: 'envenenado', action: 'remove' }).ok).toBe(false);
    // Exhaustion goes one level at a time
    let p = applyDmAdjustment(party(), { type: 'condition', targets: ['brena'], id: 'agotamiento', action: 'add' }).party;
    p = applyDmAdjustment(p, { type: 'condition', targets: ['brena'], id: 'agotamiento', action: 'add' }).party;
    expect(memberById(p, 'brena').conditions.find(c => c.id === 'agotamiento').level).toBe(2);
    p = applyDmAdjustment(p, { type: 'condition', targets: ['brena'], id: 'agotamiento', action: 'remove' }).party;
    expect(memberById(p, 'brena').conditions.find(c => c.id === 'agotamiento').level).toBe(1);
  });

  it('items: from the SRD or made up; taking one leaves the hands', () => {
    const potion = applyDmAdjustment(party(), { type: 'giveItem', targets: ['brena'], key: 'potion:healing' });
    expect(potion.ok).toBe(true);
    const twice = applyDmAdjustment(potion.party, { type: 'giveItem', targets: ['brena'], key: 'potion:healing' });
    const stack = memberById(twice.party, 'brena').inventory;
    expect(stack).toHaveLength(1);
    expect(stack[0].uses).toBe(2);
    const one = applyDmAdjustment(twice.party, { type: 'takeItem', targets: ['brena'], itemId: stack[0].id });
    expect(memberById(one.party, 'brena').inventory[0].uses).toBe(1);

    const key = applyDmAdjustment(party(), { type: 'giveItem', targets: ['tor'], name: '  Llave de la cripta ' });
    expect(key.text).toBe('🎁 Tor recibe: Llave de la cripta.');
    expect(memberById(key.party, 'tor').inventory[0]).toMatchObject({ name: 'Llave de la cripta', type: 'gear' });
    expect(applyDmAdjustment(party(), { type: 'giveItem', targets: ['tor'] }).ok).toBe(false);

    const sword = applyDmAdjustment(party(), { type: 'giveItem', targets: ['tor'], key: 'weapon:longsword' }).party;
    const swordId = memberById(sword, 'tor').inventory[0].id;
    const held = { ...sword, members: sword.members.map(m => (m.id === 'tor' ? { ...m, hands: { main: swordId, off: null } } : m)) };
    const gone = applyDmAdjustment(held, { type: 'takeItem', targets: ['tor'], itemId: swordId });
    expect(memberById(gone.party, 'tor').inventory).toEqual([]);
    expect(memberById(gone.party, 'tor').hands.main).toBeNull();
    expect(applyDmAdjustment(gone.party, { type: 'takeItem', targets: ['tor'], itemId: swordId }).ok).toBe(false);
  });

  it('never touches the base statistics', () => {
    const before = party();
    const after = applyDmAdjustment(before, { type: 'stats', targets: ['brena'], stats: { fue: 20 } });
    expect(after.ok).toBe(false);
    expect(itemCatalog().map(g => g.kind)).toEqual(['potion', 'weapon', 'armor', 'gear']);
  });
});
