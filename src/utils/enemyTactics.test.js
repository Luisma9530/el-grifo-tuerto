import { describe, it, expect } from 'vitest';
import {
  enemyMind, enemyRole, canPanic, pickTarget, planSpells, preferredRangedAttack, engagedWith, spellUsesLeft, turnDamage,
  describeTarget
} from './enemyTactics';
import { getMonster } from './bestiary';
import { createCondition } from './conditions';

const enemyOf = (id, patch = {}) => {
  const m = getMonster(id);
  return {
    uid: `${id}-1`, monsterId: id, name: m.name, type: m.type, stats: m.stats, actions: m.actions, multiattack: m.multiattack || null,
    hp: m.hp, maxHp: m.hp, status: 'active', conditions: [], fearless: Boolean(m.fearless), targetUid: null, ...patch
  };
};
const hero = (id, patch = {}) => ({ id, name: id.toUpperCase(), hp: 30, maxHp: 30, ac: 16, level: 3, spellcasting: null, conditions: [], ...patch });
const caster = (id, patch = {}) => hero(id, { ac: 12, spellcasting: { known: [{ id: 'fireBolt' }] }, ...patch });
const enc = (enemies, extra = {}) => ({ round: 1, enemies, concentrations: {}, log: [], ...extra });

describe('what kind of mind a creature has', () => {
  it('beasts and dim creatures act on instinct, brutes are dim, the rest think', () => {
    expect(enemyMind(enemyOf('wolf'))).toBe('bestial');
    expect(enemyMind(enemyOf('zombie'))).toBe('bestial');
    expect(enemyMind(enemyOf('ogre'))).toBe('brutal');
    expect(enemyMind(enemyOf('goblinWarrior'))).toBe('cunning');
    expect(enemyMind(enemyOf('mage'))).toBe('cunning');
  });

  it('undead, constructs and fearless creatures never panic', () => {
    expect(canPanic(enemyOf('zombie'))).toBe(false);
    expect(canPanic(enemyOf('skeleton'))).toBe(false);
    expect(canPanic({ ...enemyOf('goblinWarrior'), type: 'constructo' })).toBe(false);
    expect(canPanic(enemyOf('goblinWarrior'))).toBe(true);
    expect(canPanic(enemyOf('ogre'))).toBe(true);
  });

  it('roles: spellcasters, archers and brawlers', () => {
    expect(enemyRole(enemyOf('mage'))).toBe('caster');
    expect(enemyRole(enemyOf('priest'))).toBe('caster');
    expect(enemyRole(enemyOf('goblinWarrior'))).toBe('ranged');
    expect(enemyRole(enemyOf('ogre'))).toBe('melee');
    expect(enemyRole(enemyOf('wolf'))).toBe('melee');
    expect(turnDamage(enemyOf('ogre'))).toBeGreaterThan(10);
  });
});

describe('choosing a target', () => {
  const heroes = [hero('a'), hero('b', { hp: 9 }), caster('c')];
  const all = ['a', 'b', 'c'];

  it('a beast goes for the hero fighting it in melee, or the front line', () => {
    const wolf = enemyOf('wolf');
    expect(pickTarget(enc([wolf]), heroes, { ...wolf, engagedBy: 'c' }, all).uid).toBe('c');
    // Nobody close: the front line (heroes without magic), not the caster behind
    const pick = pickTarget(enc([wolf]), [caster('c'), hero('a')], wolf, ['c', 'a']);
    expect(pick).toMatchObject({ uid: 'a', reason: 'closest' });
  });

  it('a brute goes for the most wounded hero', () => {
    const ogre = enemyOf('ogre');
    expect(pickTarget(enc([ogre]), heroes, ogre, all)).toMatchObject({ uid: 'b', reason: 'wounded' });
  });

  it('a cunning creature goes for the hero concentrating on a spell', () => {
    const goblin = enemyOf('goblinWarrior');
    const encounter = enc([goblin], { concentrations: { a: { spellId: 'bless' } } });
    expect(pickTarget(encounter, [hero('a'), caster('c')], goblin, ['a', 'c'])).toMatchObject({ uid: 'a', reason: 'concentrating' });
  });

  it('a cunning creature prefers a frail spellcaster to an armoured fighter', () => {
    const goblin = enemyOf('goblinWarrior');
    expect(pickTarget(enc([goblin]), [hero('a'), caster('c')], goblin, ['a', 'c'])).toMatchObject({ uid: 'c', reason: 'caster' });
  });

  it('a cunning creature finishes off a hero it can drop this turn', () => {
    const goblin = enemyOf('goblinWarrior');
    const pick = pickTarget(enc([goblin]), [caster('c'), hero('a', { hp: 2 })], goblin, ['c', 'a']);
    expect(pick).toMatchObject({ uid: 'a', reason: 'killable' });
  });

  it('cunning brawlers gang up on the hero their allies already fight', () => {
    const bugbear = enemyOf('bugbearWarrior', { uid: 'bug-1' });
    const ally = enemyOf('bugbearWarrior', { uid: 'bug-2', targetUid: 'b' });
    const pick = pickTarget(enc([bugbear, ally]), [hero('a'), hero('b')], bugbear, ['a', 'b']);
    expect(pick).toMatchObject({ uid: 'b', reason: 'surround' });
  });

  it('keeps its target unless another hero is clearly better', () => {
    const ogre = enemyOf('ogre', { targetUid: 'a' });
    expect(pickTarget(enc([ogre]), [hero('a'), hero('b', { hp: 27 })], ogre, ['a', 'b'])).toMatchObject({ uid: 'a', switched: false });
    expect(pickTarget(enc([ogre]), [hero('a'), hero('b', { hp: 5 })], ogre, ['a', 'b'])).toMatchObject({ uid: 'b', switched: true });
  });

  it('a die picks among heroes tied as the best target', () => {
    const ogre = enemyOf('ogre');
    const twins = [hero('a', { hp: 10 }), hero('b', { hp: 10 }), hero('c')];
    const rolls = [];
    const die = value => sides => { rolls.push(sides); return value; };
    expect(pickTarget(enc([ogre]), twins, ogre, ['a', 'b', 'c'], die(2)).uid).toBe('b');
    expect(pickTarget(enc([ogre]), twins, ogre, ['a', 'b', 'c'], die(1)).uid).toBe('a');
    // Only the tied heroes are in the roll (a d2, not a d3)
    expect(rolls).toEqual([2, 2]);
    // No tie, no die; without a die, the first of the party
    expect(pickTarget(enc([ogre]), [hero('a', { hp: 10 }), hero('c')], ogre, ['a', 'c'], die(2)).uid).toBe('a');
    expect(rolls).toHaveLength(2);
    expect(pickTarget(enc([ogre]), twins, ogre, ['a', 'b', 'c']).uid).toBe('a');
    // Keeping its current target needs no die either
    expect(pickTarget(enc([ogre]), twins, { ...ogre, targetUid: 'b' }, ['a', 'b', 'c'], die(1)).uid).toBe('b');
    expect(rolls).toHaveLength(2);
  });

  it('nothing to choose: null', () => {
    expect(pickTarget(enc([]), heroes, enemyOf('ogre'), [])).toBeNull();
    expect(describeTarget('Ogro', 'Tora', 'wounded')).toContain('Tora');
    expect(describeTarget('Ogro', 'Tora', null)).toBeNull();
  });
});

describe('moving with intent', () => {
  it('who holds a creature in melee (it can step back unless grappled)', () => {
    const goblin = enemyOf('goblinWarrior', { engagedBy: 'a' });
    expect(engagedWith(goblin, [hero('a')])?.id).toBe('a');
    expect(engagedWith({ ...goblin, engagedBy: null }, [hero('a')])).toBeNull();
    // A hero down doesn't hold it; a grappled creature can't step back
    expect(engagedWith(goblin, [hero('a', { hp: 0 })])).toBeNull();
    const grappled = { ...goblin, conditions: [createCondition({ id: 'agarrado', duration: { escape: 12 } }, { targetUid: goblin.uid })] };
    expect(engagedWith(grappled, [hero('a')])).toBeNull();
  });

  it('an archer shoots, unless its target is prone and it can hit it up close', () => {
    const goblin = enemyOf('goblinWarrior');
    expect(preferredRangedAttack(goblin, hero('a'), goblin.actions).id).toBe('shortbow');
    const prone = hero('a', { conditions: [createCondition({ id: 'derribado' }, { targetUid: 'a' })] });
    expect(preferredRangedAttack(goblin, prone, goblin.actions)).toBeNull();
    expect(preferredRangedAttack(enemyOf('ogre'), hero('a'), enemyOf('ogre').actions)).toBeNull();
  });
});

describe('spellcasting creatures', () => {
  it('a priest heals a badly wounded ally with a Bonus Action', () => {
    const priest = enemyOf('priest');
    const thug = enemyOf('ogre', { uid: 'ogre-1', hp: 10 });
    const plan = planSpells(enc([priest, thug]), [hero('a')], priest, ['a']);
    expect(plan.bonus).toMatchObject({ targetUid: 'ogre-1', spell: { id: 'healingWord' } });
    // Nobody hurt: no healing
    expect(planSpells(enc([priest, { ...thug, hp: thug.maxHp }]), [hero('a')], priest, ['a']).bonus).toBeNull();
  });

  it('a deva spends its action healing', () => {
    const deva = enemyOf('deva', { hp: 40 });
    const plan = planSpells(enc([deva]), [hero('a')], deva, ['a']);
    expect(plan.action).toMatchObject({ spell: { id: 'healingTouch' }, targetUids: ['deva-1'] });
  });

  it('a mage throws an area spell only when it catches two or more heroes', () => {
    const mage = enemyOf('mage');
    expect(planSpells(enc([mage]), [hero('a')], mage, ['a']).action).toBeNull();
    const plan = planSpells(enc([mage]), [hero('a'), caster('c')], mage, ['a', 'c']);
    expect(plan.action.spell.kind).toBe('area');
    expect(plan.action.targetUids).toHaveLength(2);
    expect(plan.action.dc).toBe(14);
  });

  it('spells run out: no uses left, no spell', () => {
    const mage = enemyOf('mage', { spellUses: { fireball: 0, coneOfCold: 0 } });
    expect(planSpells(enc([mage]), [hero('a'), hero('b')], mage, ['a', 'b']).action).toBeNull();
    expect(spellUsesLeft(enemyOf('mage'), { id: 'fireball', uses: 2 })).toBe(2);
    expect(spellUsesLeft(mage, { id: 'fireball', uses: 2 })).toBe(0);
  });

  it('a fanatic holds the most dangerous hero, and not one already held', () => {
    const cultist = enemyOf('cultistFanatic');
    const plan = planSpells(enc([cultist], { concentrations: { c: { spellId: 'bless' } } }), [hero('a'), caster('c')], cultist, ['a', 'c']);
    expect(plan.action).toMatchObject({ spell: { id: 'holdPerson' }, targetUids: ['c'] });
    // While it holds someone it doesn't throw another hold
    const held = caster('c', { conditions: [createCondition({ id: 'paralizado' }, { sourceUid: cultist.uid, targetUid: 'c' })] });
    expect(planSpells(enc([cultist]), [hero('a'), held], cultist, ['a', 'c']).action).toBeNull();
  });

  it('a creature without spells plans nothing', () => {
    expect(planSpells(enc([]), [hero('a')], enemyOf('ogre'), ['a'])).toEqual({ bonus: null, action: null });
  });
});
