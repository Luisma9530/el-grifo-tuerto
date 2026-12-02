import { describe, it, expect } from 'vitest';
import {
  rollSpec, createAsks, describeAsks, forcedNaturals, askById, setAskForced, cancelAsk, publicAsks, rollWithSheet, rollAsk, answerAsk, secretRoll, describeDmRoll,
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

  it('give the outcome the DM decided: a d20 value that gives it, picked at random', () => {
    // Perception +4 against DC 15: success with 11-20, failure with 1-10
    expect(forcedNaturals(4, 15, true)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(forcedNaturals(4, 15, false)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // Out of reach: only the natural 20 (or 1) does it
    expect(forcedNaturals(2, 30, true)).toEqual([20]);
    expect(forcedNaturals(15, 5, false)).toEqual([1]);
    // One die: rollDie(10) picks among the ten valid values (3rd → 13)
    const ok = rollAsk(brena, { kind: 'skill', key: 'perception', dc: 15, forced: 'success' }, dice(3));
    expect(ok).toMatchObject({ rolls: [13], natural: 13, total: 17, success: true });
    const fail = rollAsk(brena, { kind: 'skill', key: 'perception', dc: 15, forced: 'fail' }, dice(10));
    expect(fail).toMatchObject({ natural: 10, total: 14, success: false });
    const always = rollAsk(brena, { kind: 'skill', key: 'perception', dc: 30, forced: 'success' }, dice(1));
    expect(always).toMatchObject({ natural: 20, success: true });
    expect(describeDmRoll('Brena', always)).not.toMatch(/DM decid/i);
  });

  it('with advantage or disadvantage the other die fits the one kept', () => {
    // Advantage: kept 13, the other 1..13 (rollDie(13) → 5), shown second
    const adv = rollAsk(brena, { kind: 'skill', key: 'perception', dc: 15, mode: 'advantage', forced: 'success' }, dice(3, 5, 2));
    expect(adv).toMatchObject({ rolls: [5, 13], natural: 13, mode: 'advantage', success: true });
    // Disadvantage: kept 4, the other 4..20 (rollDie(17) → 9 → 12), shown first
    const dis = rollAsk(brena, { kind: 'skill', key: 'perception', dc: 15, mode: 'disadvantage', forced: 'fail' }, dice(4, 9, 1));
    expect(dis).toMatchObject({ rolls: [4, 12], natural: 4, mode: 'disadvantage', success: false });
    // Whatever the dice, it is always coherent
    for (let i = 0; i < 200; i++) {
      const r = rollAsk(brena, { kind: 'save', key: 'des', dc: 12, mode: i % 2 ? 'advantage' : 'disadvantage', forced: i % 3 ? 'success' : 'fail' }, sides => 1 + Math.floor(Math.random() * sides));
      expect(r.success).toBe(Boolean(i % 3));
      expect(r.rolls).toHaveLength(2);
      expect(r.natural).toBe(i % 2 ? Math.max(...r.rolls) : Math.min(...r.rolls));
      r.rolls.forEach(v => expect(v >= 1 && v <= 20).toBe(true));
    }
    // The DM's word wins over an automatic failure (paralyzed, Dexterity save)
    const stiff = addCondition(brena, createCondition({ id: 'paralizado', duration: 'permanent' })).creature;
    expect(rollAsk(stiff, { kind: 'save', key: 'des', dc: 12, forced: 'success' }, dice(1))).toMatchObject({ success: true, autoFail: null });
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
