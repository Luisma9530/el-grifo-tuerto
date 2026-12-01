import { describe, it, expect } from 'vitest';
import { createEncounter, runEnemyTurns, playerAction, currentHeroUid } from './encounter';
import { buildCharacter, emptyDraft, sanitizeDraft } from './characterBuilder';
import { attackOptions } from './combat';
import { hasCondition } from './conditions';
import { getMonster } from './bestiary';
import { simulateMany } from './simulator';

const dice = (...values) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
};

const fighter = (name, id, patch = {}) => ({
  ...buildCharacter(sanitizeDraft({
    ...emptyDraft(), classId: 'fighter', backgroundId: 'soldier', speciesId: 'orc',
    baseScores: { fue: 15, des: 14, con: 13, int: 8, sab: 10, car: 12 },
    bonus: { mode: 'twoOne', plus2: 'fue', plus1: 'con' },
    classSkills: ['acrobatics', 'survival'], name, languages: ['Enano', 'Élfico']
  }), { id }),
  ...patch
});

const cleric = (name, id, patch = {}) => ({
  ...buildCharacter(sanitizeDraft({
    ...emptyDraft(), classId: 'cleric', backgroundId: 'soldier', speciesId: 'orc',
    baseScores: { fue: 14, des: 8, con: 13, int: 10, sab: 15, car: 12 },
    bonus: { mode: 'twoOne', plus2: 'fue', plus1: 'con' },
    classSkills: ['medicine', 'religion'],
    spells: { class: { cantrips: ['sacredFlame', 'guidance', 'light'], spells: ['cureWounds', 'guidingBolt', 'bless', 'healingWord'] } },
    name, languages: ['Orco', 'Enano']
  }), { id }),
  ...patch
});

const tough = { hp: 200, maxHp: 200 };
const m = id => getMonster(id);
const enemyLog = enc => enc.log.filter(e => ['enemyHit', 'enemyMiss', 'enemyCrit'].includes(e.kind));

describe('enemies with tactics in a fight', () => {
  it('an archer the hero engaged in melee steps back and shoots', () => {
    const hero = fighter('Brega', 'a');
    const sword = attackOptions(hero).find(o => o.weapon && o.weapon.kind !== 'ranged');
    // Brega 20+2 first, goblin 1+2
    const enc = createEncounter([{ monster: m('goblinWarrior') }], [hero], dice(1, 20));
    expect(currentHeroUid(enc)).toBe('a');
    // Brega swings and misses (a 2): the goblin is engaged, steps back and shoots
    const res = playerAction(enc, [hero], { type: 'attack', optionId: sword.id, targetUid: 'goblinWarrior-1' }, dice(2, 2));
    expect(res.ok).toBe(true);
    const tactic = res.encounter.log.find(e => e.kind === 'tactic');
    expect(tactic.text).toContain('se aparta de Brega para disparar');
    expect(enemyLog(res.encounter)[0].text).toContain('arco corto');
    expect(res.encounter.enemies[0].engagedBy).toBeNull();
  });

  it('a brute ignores a fresh hero and goes for the wounded one, and says so', () => {
    const party = [fighter('Brega', 'a', tough), fighter('Tora', 'b', { hp: 4 })];
    // ogre 20-1 first
    const enc = createEncounter([{ monster: m('ogre') }], party, dice(20, 1, 1));
    const res = runEnemyTurns(enc, party, dice(2));
    const tactic = res.encounter.log.find(e => e.kind === 'tactic');
    expect(tactic.text).toContain('Tora');
    expect(enemyLog(res.encounter)[0].target).toBe('b');
  });

  it('a cunning goblin goes for the spellcaster rather than the fighter', () => {
    const party = [fighter('Brega', 'a', tough), cleric('Sora', 'c', tough)];
    const enc = createEncounter([{ monster: { ...m('goblinWarrior'), actions: m('goblinWarrior').actions.filter(a => a.kind === 'melee') } }], party, dice(20, 1, 1));
    const res = runEnemyTurns(enc, party, dice(2));
    expect(enemyLog(res.encounter)[0].target).toBe('c');
  });

  it('a mage throws an area spell at two heroes, once per use', () => {
    const party = [fighter('Brega', 'a', tough), cleric('Sora', 'c', tough)];
    const enc = createEncounter([{ monster: m('mage') }], party, dice(20, 1, 1));
    // Every die a 3: the spell deals its dice x 3, both saves fail
    const res = runEnemyTurns(enc, party, dice(3));
    const spell = res.encounter.log.find(e => e.kind === 'enemySpell');
    expect(spell.text).toContain('Cono de Frío');
    expect(spell.text).toContain('Brega');
    expect(spell.text).toContain('Sora');
    expect(res.heroes.every(h => h.hp === 200 - 24)).toBe(true);
    expect(res.encounter.enemies[0].spellUses.coneOfCold).toBe(0);
  });

  it('a priest heals a wounded ally with a Bonus Action and still attacks', () => {
    const hero = fighter('Brega', 'a', tough);
    // priest 20, ogre 1-1, Brega 1+2
    let enc = createEncounter([{ monster: m('priest') }, { monster: m('ogre') }], [hero], dice(20, 1, 1));
    enc = { ...enc, enemies: enc.enemies.map(e => (e.uid === 'ogre-2' ? { ...e, hp: 10 } : e)) };
    const res = runEnemyTurns(enc, [hero], dice(4));
    const heal = res.encounter.log.find(e => e.kind === 'enemyHeal');
    expect(heal.text).toContain('Palabra de Curación sobre Ogro');
    expect(res.encounter.enemies.find(e => e.uid === 'ogre-2').hp).toBe(10 + 11);
    expect(res.encounter.enemies[0].spellUses.healingWord).toBe(2);
    expect(enemyLog(res.encounter).length).toBeGreaterThan(0);
  });

  it('a fanatic holds the cleric who keeps a spell going', () => {
    const party = [fighter('Brega', 'a', tough), cleric('Sora', 'c', tough)];
    let enc = createEncounter([{ monster: m('cultistFanatic') }], party, dice(20, 1, 1));
    enc = { ...enc, concentrations: { c: { spellId: 'bless', name: 'Bendición', token: 't' } } };
    // The save: a 2 fails against DC 12
    const res = runEnemyTurns(enc, party, dice(2));
    const spell = res.encounter.log.find(e => e.kind === 'enemySpell');
    expect(spell.text).toContain('Inmovilizar Persona sobre Sora');
    expect(hasCondition(res.heroes.find(h => h.id === 'c'), 'paralizado')).toBe(true);
    expect(res.encounter.enemies[0].spellUses.holdPerson).toBe(0);
  });
});

describe('morale with tactics', () => {
  it('a creature brought to a quarter of its hit points checks its morale again', () => {
    const hero = fighter('Brega', 'a');
    const sword = attackOptions(hero).find(o => o.weapon && o.weapon.kind !== 'ranged');
    // An orc-like brute already past half (its first check is spent)
    const brute = { ...m('ogre'), id: 'brute', hp: 40 };
    let enc = createEncounter([{ monster: brute }], [hero], dice(1, 20));
    enc = { ...enc, enemies: enc.enemies.map(e => ({ ...e, hp: 25, moraleChecked: true })) };
    // Hit (18) for 6+6+3 = 15 -> 10 HP left (a quarter of 40); the morale roll: a 1 breaks it
    const res = playerAction(enc, [hero], { type: 'attack', optionId: sword.id, targetUid: 'brute-1' }, dice(18, 6, 6, 1));
    const morale = res.encounter.log.find(e => e.kind === 'morale');
    expect(morale.text).toContain('al borde de la muerte');
    // A giant doesn't run like a beast: it surrenders
    expect(res.encounter.enemies[0]).toMatchObject({ status: 'surrendered', desperateChecked: true });
  });

  it('undead never break, however hurt', () => {
    const hero = fighter('Brega', 'a');
    const sword = attackOptions(hero).find(o => o.weapon && o.weapon.kind !== 'ranged');
    const zombie = { ...m('zombie'), fearless: false, hp: 40 };
    let enc = createEncounter([{ monster: zombie }], [hero], dice(1, 20));
    enc = { ...enc, enemies: enc.enemies.map(e => ({ ...e, hp: 15 })) };
    const res = playerAction(enc, [hero], { type: 'attack', optionId: sword.id, targetUid: 'zombie-1' }, dice(18, 6, 6, 1));
    expect(res.encounter.log.some(e => e.kind === 'morale')).toBe(false);
  });

  it('when most of the group is down the rest may give up', () => {
    const hero = fighter('Brega', 'a');
    const sword = attackOptions(hero).find(o => o.weapon && o.weapon.kind !== 'ranged');
    const bandit = m('bandit');
    let enc = createEncounter([{ monster: bandit, count: 3 }], [hero], dice(1, 1, 1, 20));
    const id = bandit.id;
    // The first is already dead; the hero kills the second and the third checks its morale
    enc = {
      ...enc,
      enemies: enc.enemies.map((e, i) => (i === 0 ? { ...e, status: 'dead', hp: 0 } : i === 1 ? { ...e, hp: 1 } : e))
    };
    const res = playerAction(enc, [hero], { type: 'attack', optionId: sword.id, targetUid: `${id}-2` }, dice(18, 6, 6, 1));
    const morale = res.encounter.log.find(e => e.kind === 'morale');
    expect(morale.text).toContain('la mayoría de los suyos');
    expect(['fled', 'surrendered']).toContain(res.encounter.enemies[2].status);
  });
});

describe('the simulator plays the new tactics', () => {
  it('fights against spellcasters run to the end', () => {
    const party = [fighter('Brega', 'a'), cleric('Sora', 'c')];
    let seed = 7;
    const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const report = simulateMany(party, [{ monster: m('priestAcolyte'), count: 2 }, { monster: m('cultistFanatic') }], 10, { rng });
    expect(report.runs).toBe(10);
  });
});
