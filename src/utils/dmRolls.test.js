import { describe, it, expect } from 'vitest';
import {
  rollSpec, createAsks, describeAsks, askById, setAskForced, cancelAsk, publicAsks, rollWithSheet, rollAsk, answerAsk, secretRoll, describeDmRoll,
  normalizeAsks, MAX_ASKS, DM_REASON
} from './dmRolls';
import { normalizeDmTable } from './dmTable';
import { createCondition, addCondition } from './conditions';

const dice = (...values) => {
  const list = [...values];
  return () => list.shift();
};

// Wisdom 14 (+2), Perception trained (+2 at level 1), Dexterity save not trained
const brena = {
  id: 'brena', name: 'Brena', level: 1, proficiencyBonus: 2, classId: 'ranger',
  stats: { fue: 10, des: 16, con: 12, int: 10, sab: 14, car: 8 }, skills: ['perception'], savingThrows: ['fue', 'des'], conditions: []
};

describe('rolls a human DM asks for', () => {
  it('know what is rolled', () => {
    expect(rollSpec({ kind: 'skill', key: 'perception' })).toMatchObject({ skillId: 'perception', ability: 'sab', label: 'Percepción' });
    expect(rollSpec({ kind: 'save', key: 'des' }).label).toBe('salvación de Destreza');
    expect(rollSpec({ kind: 'ability', key: 'fue' }).label).toBe('Fuerza');
    expect(rollSpec({ kind: 'skill', key: 'flying' })).toBeNull();
    expect(rollSpec({ kind: 'save', key: 'luck' })).toBeNull();
  });

  it('wait for several characters, each with the DC and mode the DM chose', () => {
    const res = createAsks(normalizeDmTable({ enabled: true }), { characterIds: ['brena', 'tor', 'brena'], kind: 'skill', key: 'perception', dc: 99, mode: 'advantage' }, 1000);
    expect(res.ok).toBe(true);
    expect(res.table.asks).toHaveLength(2);
    expect(res.table.asks[0]).toMatchObject({ characterId: 'brena', dc: 30, mode: 'advantage', forced: null });
    expect(describeAsks(res.asks, id => ({ brena: 'Brena', tor: 'Tor' })[id])).toBe('🎲 El DM pide una tirada de Percepción con ventaja (CD 30) a Brena y Tor.');
    expect(createAsks(res.table, { characterIds: [], kind: 'skill', key: 'perception' }).ok).toBe(false);
    expect(createAsks(res.table, { characterIds: ['tor'], kind: 'skill', key: 'nope' }).ok).toBe(false);
    const many = createAsks(res.table, { characterIds: Array.from({ length: MAX_ASKS }, (_, i) => `c${i}`), kind: 'save', key: 'con' });
    expect(many.ok).toBe(false);
  });

  it('never show the players the outcome the DM decided', () => {
    let table = createAsks(normalizeDmTable({ enabled: true }), { characterIds: ['brena'], kind: 'skill', key: 'stealth', forced: 'fail' }).table;
    const id = table.asks[0].id;
    expect(askById(table, id).forced).toBe('fail');
    const shared = publicAsks(table);
    expect(shared[0]).toEqual({ id, characterId: 'brena', kind: 'skill', key: 'stealth', dc: 15, mode: 'normal', label: 'Sigilo' });
    expect(JSON.stringify(shared)).not.toContain('forced');
    table = setAskForced(table, id, 'success');
    expect(askById(table, id).forced).toBe('success');
    table = setAskForced(table, id, 'whatever');
    expect(askById(table, id).forced).toBeNull();
    expect(cancelAsk(table, id).asks).toEqual([]);
  });

  it('roll with the sheet, its conditions and the DM\'s advantage', () => {
    // Perception +4: 11 + 4 = 15 against DC 15
    expect(rollWithSheet(brena, { kind: 'skill', key: 'perception', dc: 15 }, dice(11))).toMatchObject({ natural: 11, modifier: 4, total: 15, success: true });
    expect(rollWithSheet(brena, { kind: 'skill', key: 'perception', dc: 16 }, dice(11)).success).toBe(false);
    // The DM gives advantage: the higher of two
    const adv = rollWithSheet(brena, { kind: 'skill', key: 'perception', dc: 15, mode: 'advantage' }, dice(3, 12));
    expect(adv).toMatchObject({ rolls: [3, 12], natural: 12, mode: 'advantage' });
    expect(adv.advantage).toEqual([DM_REASON]);
    // Poisoned (disadvantage) and the DM's advantage cancel out: one die
    const poisoned = addCondition(brena, createCondition({ id: 'envenenado', duration: 'permanent' })).creature;
    expect(rollWithSheet(poisoned, { kind: 'skill', key: 'perception', mode: 'advantage' }, dice(7, 19)).rolls).toEqual([7]);
    // A Dexterity save, trained: +3 +2
    expect(rollWithSheet(brena, { kind: 'save', key: 'des', dc: 12 }, dice(7))).toMatchObject({ modifier: 5, total: 12, success: true });
    // Natural 20 and 1 as everywhere else
    expect(rollWithSheet(brena, { kind: 'ability', key: 'car', dc: 30 }, dice(20)).success).toBe(true);
    expect(rollWithSheet(brena, { kind: 'skill', key: 'perception', dc: 5 }, dice(1)).success).toBe(false);
    // Paralyzed: Strength and Dexterity saves fail on their own
    const stiff = addCondition(brena, createCondition({ id: 'paralizado', duration: 'permanent' })).creature;
    expect(rollWithSheet(stiff, { kind: 'save', key: 'des' }, dice(20))).toMatchObject({ success: false, autoFail: 'paralizado' });
  });

  it('give the outcome the DM decided, with dice that look ordinary', () => {
    // The first dice would fail; the game rolls again until it succeeds
    const res = rollAsk(brena, { kind: 'skill', key: 'perception', dc: 15, forced: 'success' }, dice(2, 5, 13));
    expect(res).toMatchObject({ natural: 13, success: true });
    const fail = rollAsk(brena, { kind: 'skill', key: 'perception', dc: 15, forced: 'fail' }, dice(18, 4));
    expect(fail).toMatchObject({ natural: 4, success: false });
    // Luck never gets there: a natural 20 (or 1)
    const always1 = rollAsk(brena, { kind: 'skill', key: 'perception', dc: 30, forced: 'success' }, () => 1);
    expect(always1).toMatchObject({ natural: 20, success: true });
    expect(describeDmRoll('Brena', always1)).not.toMatch(/DM decid/i);
  });

  it('are rolled by their player (or the DM) and leave the list; the line goes to the chronicle', () => {
    const table = createAsks(normalizeDmTable({ enabled: true }), { characterIds: ['brena'], kind: 'skill', key: 'perception', dc: 15, mode: 'advantage' }).table;
    const id = table.asks[0].id;
    expect(answerAsk(table, id, { ...brena, id: 'tor' }, dice(10)).ok).toBe(false);
    const res = answerAsk(table, id, brena, dice(3, 14));
    expect(res.ok).toBe(true);
    expect(res.table.asks).toEqual([]);
    expect(res.text).toBe('🎲 Brena tira Percepción con ventaja (la da el DM): 3 y 14 → 14 + 4 = 18 contra CD 15 (media): ¡éxito!');
    expect(answerAsk(res.table, id, brena, dice(10)).ok).toBe(false);
  });

  it('secret rolls only reach the DM\'s log', () => {
    const res = secretRoll(normalizeDmTable({ enabled: true }), brena, { kind: 'skill', key: 'insight', dc: 12 }, dice(9), 5);
    expect(res.ok).toBe(true);
    expect(res.table.asks).toEqual([]);
    expect(res.table.log).toHaveLength(1);
    expect(res.table.log[0]).toMatchObject({ kind: 'secret', at: 5 });
    expect(res.table.log[0].text).toMatch(/^🤫 Brena tira Perspicacia: 9 \+ 2 = 11 contra CD 12/);
    expect(secretRoll(res.table, null, { kind: 'skill', key: 'insight' }, dice(9)).ok).toBe(false);
  });

  it('are saved with the campaign; odd data is dropped', () => {
    const table = normalizeDmTable({ enabled: true, asks: [null, { characterId: 'brena', kind: 'skill', key: 'perception', dc: 'x', forced: 'maybe' }, { characterId: 'x', kind: 'spell', key: 'fireball' }], log: [{ text: '' }, { kind: 'secret', text: 'ok', at: 3 }] });
    expect(table.asks).toHaveLength(1);
    expect(table.asks[0]).toMatchObject({ dc: 15, mode: 'normal', forced: null });
    expect(table.log).toEqual([{ id: expect.any(String), kind: 'secret', text: 'ok', at: 3 }]);
    expect(normalizeAsks('nope')).toEqual([]);
  });
});
