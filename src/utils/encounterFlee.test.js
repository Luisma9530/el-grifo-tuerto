import { describe, it, expect } from 'vitest';
import { createEncounter, playerAction, runEnemyTurns, setDmControl, isFleeing } from './encounter';
import { buildCharacter, emptyDraft, sanitizeDraft } from './characterBuilder';
import { getMonster } from './bestiary';
import { startSimulation, dieFrom } from './simulator';
import { keyMoments } from './combatNarration';
import { attackOptions } from './combat';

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
  hp: 80, maxHp: 80,
  ...patch
});

const m = id => getMonster(id);

/** A fight on a hand-made board: tokens { uid: [x, y] }, rocks [[x, y]]; `enemy` patches every creature. */
function onBoard(groups, heroes, tokens, { rocks = [], turn = null, enemy = {} } = {}) {
  const enc = createEncounter(groups, heroes, () => 10, { battlefield: { terrain: 'open', seed: 1 } });
  const heroIds = heroes.map(h => h.id);
  const map = {
    v: 2, size: 12, terrain: 'open', difficult: [],
    obstacles: rocks.map(([x, y]) => ({ x, y, kind: 'rock' })),
    tokens: Object.fromEntries(Object.entries(tokens).map(([uid, [x, y]]) => [uid, { x, y, side: heroIds.includes(uid) ? 'hero' : 'enemy' }]))
  };
  const index = turn ? enc.order.findIndex(o => o.uid === turn) : enc.turn;
  return { ...enc, enemies: enc.enemies.map(e => ({ ...e, ...enemy })), map, turn: index, log: [] };
}
const texts = enc => enc.log.map(e => e.text).join('\n');
const wolfOf = res => res.encounter.enemies.find(e => e.uid === 'wolf-1');

describe('a creature that breaks on the board', () => {
  it('stays on the board running instead of vanishing (without a board it is gone at once)', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('wolf') }, { monster: m('wolf') }], [hero], { a: [5, 6], 'wolf-1': [5, 5], 'wolf-2': [9, 2] }, { turn: 'a' });
    // A hit that leaves it badly hurt, then a failed morale roll
    const res = playerAction(enc, [hero], { type: 'attack', targetUid: 'wolf-1', optionId: attackOptions(hero)[0].id }, dice(15, 6, 1));
    const wolf = wolfOf(res);
    expect(wolf.moraleChecked).toBe(true);
    expect(wolf.status).toBe('active');
    expect(wolf.fleeing).toBe(true);
    expect(res.encounter.map.tokens['wolf-1']).toBeDefined();
    expect(texts(res.encounter)).toContain('huye despavorido hacia el borde del tablero');
    expect(res.encounter.status).toBe('active');
    const noMap = { ...enc, map: null, move: null };
    const plain = playerAction(noMap, [hero], { type: 'attack', targetUid: 'wolf-1', optionId: attackOptions(hero)[0].id }, dice(15, 6, 1));
    expect(wolfOf(plain).status).toBe('fled');
    expect(wolfOf(plain).fleeing).toBeFalsy();
  });

  it('the morale moment still reaches the narration', () => {
    expect(keyMoments([{ kind: 'morale', outcome: 'fleeing', text: 'x' }])[0].kind).toBe('flee');
    expect(keyMoments([{ kind: 'morale', outcome: 'surrendered', text: 'x' }])[0].kind).toBe('surrender');
  });
});

describe('the way out', () => {
  it('runs to the nearest edge and leaves the fight (its XP counts as before)', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('wolf') }], [hero], { a: [6, 10], 'wolf-1': [6, 2] }, { turn: 'wolf-1', enemy: { fleeing: true } });
    const res = runEnemyTurns(enc, [hero], dice(10));
    expect(wolfOf(res).status).toBe('fled');
    expect(res.encounter.map.tokens['wolf-1']).toBeUndefined();
    const log = texts(res.encounter);
    expect(log).toContain('Lobo huye hacia el borde');
    expect(log).toContain('Lobo sale por el borde del tablero y escapa del combate');
    // It was the last one: the fight is won and the routed wolf gives its XP, as before
    expect(res.encounter.status).toBe('victory');
    expect(res.encounter.xp).toBe(50);
    // It never attacks while running
    expect(res.encounter.log.some(e => e.kind === 'enemyHit' || e.kind === 'enemyMiss')).toBe(false);
  });

  it('goes around the obstacles and the heroes, and Dashes when walking is not enough', () => {
    const hero = fighter('Brega', 'a');
    // A slow creature in the middle: 2 squares a turn, 4 running; the nearest edge is 5 away
    const enc = onBoard([{ monster: m('wolf') }, { monster: m('wolf') }], [hero], { a: [5, 4], 'wolf-1': [5, 5], 'wolf-2': [0, 11] },
      { turn: 'wolf-1', enemy: { speed: 3, hp: 200, maxHp: 200 } });
    const fleeing = { ...enc, enemies: enc.enemies.map(e => (e.uid === 'wolf-1' ? { ...e, fleeing: true } : e)) };
    const res = runEnemyTurns(fleeing, [hero], dice(10));
    const wolf = wolfOf(res);
    expect(wolf.status).toBe('active');
    expect(isFleeing(wolf)).toBe(true);
    expect(texts(res.encounter)).toContain('huye hacia el borde corriendo (6 m)');
    const at = res.encounter.map.tokens['wolf-1'];
    expect(Math.min(at.x, at.y, 11 - at.x, 11 - at.y)).toBe(1);
    // Next turn it gets out
    const turn = res.encounter.order.findIndex(o => o.uid === 'wolf-1');
    const again = runEnemyTurns({ ...res.encounter, turn, turnStarted: null }, res.heroes, dice(10));
    expect(wolfOf(again).status).toBe('fled');
  });

  it('cornered with no way out, it gets as close as it can and Dodges (attacks on it get Disadvantage)', () => {
    const hero = fighter('Brega', 'a');
    const rocks = [[4, 4], [5, 4], [6, 4], [4, 5], [6, 5], [4, 6], [6, 6]];
    const enc = onBoard([{ monster: m('wolf') }], [hero], { a: [5, 6], 'wolf-1': [5, 5] }, { rocks, turn: 'wolf-1', enemy: { fleeing: true } });
    const res = runEnemyTurns(enc, [hero], dice(10));
    expect(wolfOf(res).status).toBe('active');
    expect(res.encounter.map.tokens['wolf-1']).toMatchObject({ x: 5, y: 5 });
    expect(res.encounter.dodging).toContain('wolf-1');
    expect(texts(res.encounter)).toContain('acorralado');
    const attack = playerAction(res.encounter, res.heroes, { type: 'attack', targetUid: 'wolf-1', optionId: attackOptions(res.heroes[0])[0].id }, dice(15, 2, 3));
    expect(texts(attack.encounter)).toContain('el objetivo esquiva');
    // Its Dodge ends when its next turn starts
    const turn = attack.encounter.order.findIndex(o => o.uid === 'wolf-1');
    const later = runEnemyTurns({ ...attack.encounter, turn, turnStarted: null }, attack.heroes, dice(10));
    expect(later.encounter.log.filter(e => e.text.includes('acorralado'))).toHaveLength(2);
  });
});

describe('opportunity attacks on the way out', () => {
  it('leaving a hero\'s reach provokes their opportunity attack (their Reaction)', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('wolf') }, { monster: m('wolf') }], [hero], { a: [6, 6], 'wolf-1': [6, 5], 'wolf-2': [0, 11] },
      { turn: 'wolf-1', enemy: { hp: 200, maxHp: 200 } });
    const fleeing = { ...enc, enemies: enc.enemies.map(e => (e.uid === 'wolf-1' ? { ...e, fleeing: true } : e)) };
    const res = runEnemyTurns(fleeing, [hero], dice(15, 3));
    expect(texts(res.encounter)).toContain('Ataque de oportunidad: Lobo se aleja');
    expect(res.encounter.log.some(e => e.opportunity && e.uid === 'wolf-1')).toBe(true);
    expect(wolfOf(res).status).toBe('fled');
  });

  it('a hero who already used their Reaction lets it go', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('wolf') }], [hero], { a: [6, 6], 'wolf-1': [6, 5] }, { turn: 'wolf-1', enemy: { fleeing: true } });
    const res = runEnemyTurns({ ...enc, reacted: ['a'] }, [hero], dice(15, 3));
    expect(texts(res.encounter)).not.toContain('Ataque de oportunidad');
    expect(wolfOf(res).status).toBe('fled');
  });

  it('struck down by the opportunity attack, it counts as defeated', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('wolf') }], [hero], { a: [6, 6], 'wolf-1': [6, 5] }, { turn: 'wolf-1', enemy: { fleeing: true, hp: 1 } });
    const res = runEnemyTurns(enc, [hero], dice(15, 3));
    expect(wolfOf(res).status).toBe('dead');
    expect(texts(res.encounter)).toContain('Lobo cae y no se levanta');
    expect(texts(res.encounter)).not.toContain('escapa del combate');
    expect(res.encounter.status).toBe('victory');
    expect(res.encounter.xp).toBe(50);
  });

  it('on an edge square, getting out of the board leaves the reach of the hero next to it', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('wolf') }], [hero], { a: [1, 5], 'wolf-1': [0, 5] }, { turn: 'wolf-1', enemy: { fleeing: true, hp: 200, maxHp: 200 } });
    const res = runEnemyTurns(enc, [hero], dice(15, 3));
    expect(texts(res.encounter)).toContain('Ataque de oportunidad');
    expect(wolfOf(res).status).toBe('fled');
  });
});

describe('who runs it', () => {
  it('a creature the human DM takes over stops running on its own', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('wolf') }], [hero], { a: [6, 10], 'wolf-1': [6, 2] }, { turn: 'a', enemy: { fleeing: true } });
    const res = setDmControl(enc, [hero], 'wolf-1', true, dice(10));
    expect(res.ok).toBe(true);
    expect(wolfOf(res).fleeing).toBe(false);
  });

  it('works in the simulator', () => {
    const hero = fighter('Brega', 'a');
    const { encounter, heroes } = startSimulation([hero], [{ monster: m('wolf') }, { monster: m('wolf') }], dieFrom(() => 0.5), { seed: 3 });
    const turn = encounter.order.findIndex(o => o.uid === 'wolf-1');
    const enc = {
      ...encounter, status: 'active', turn, opening: null, turnStarted: null,
      enemies: encounter.enemies.map(e => (e.uid === 'wolf-1' ? { ...e, fleeing: true } : e))
    };
    let res = runEnemyTurns(enc, heroes, dice(10));
    for (let i = 0; i < 4 && wolfOf(res).status === 'active'; i++) {
      res = runEnemyTurns({ ...res.encounter, turn: res.encounter.order.findIndex(o => o.uid === 'wolf-1'), turnStarted: null }, res.heroes, dice(10));
    }
    expect(['fled', 'dead']).toContain(wolfOf(res).status);
    expect(texts(res.encounter)).toContain('escapa del combate');
  });
});
