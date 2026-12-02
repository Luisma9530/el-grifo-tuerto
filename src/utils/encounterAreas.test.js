import { describe, it, expect } from 'vitest';
import { createEncounter, playerAction, areaPreview, mapChoices, runEnemyTurns } from './encounter';
import { buildCharacter, emptyDraft, sanitizeDraft } from './characterBuilder';
import { getMonster } from './bestiary';
import { quickHero, startSimulation, autoAction, dieFrom, simulateMany } from './simulator';
import { planSpells, planEnemyMove } from './enemyTactics';
import { positionOf, coverBetween, cellKey } from './battlemap';
import { slotTable } from './spellcasting';
import { sanitizeIntent } from '../online/protocol';

const dice = (...values) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
};
function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fighter = (name, id, patch = {}) => ({
  ...buildCharacter(sanitizeDraft({
    ...emptyDraft(), classId: 'fighter', backgroundId: 'soldier', speciesId: 'orc',
    baseScores: { fue: 15, des: 14, con: 13, int: 8, sab: 10, car: 12 },
    bonus: { mode: 'twoOne', plus2: 'fue', plus1: 'con' },
    classSkills: ['acrobatics', 'survival'], name, languages: ['Enano', 'Élfico']
  }), { id }),
  ...patch
});

/** A wizard that knows (prepared) exactly these spells. */
function wizard(id, ids, level = 5) {
  const hero = { ...quickHero({ classId: 'wizard', level, rng: seeded(105) }), id, name: 'Mirela' };
  const ability = hero.spellcasting.known.find(k => k.sourceKey === 'class')?.ability || 'int';
  const known = ids.map(sid => ({ id: sid, source: 'Clase', sourceKey: 'class', ability, prepared: true, freeCast: false }));
  return { ...hero, hp: 200, maxHp: 200, spellcasting: { ...hero.spellcasting, known, freeCastsUsed: [] } };
}

const m = id => getMonster(id);

/** A fight on a hand-made board: tokens { uid: [x, y, size?] }, rocks [[x, y]], mud [[x, y]]. */
function onBoard(groups, heroes, tokens, { rocks = [], mud = [], turn = null } = {}) {
  const enc = createEncounter(groups, heroes, () => 10, { battlefield: { terrain: 'open', seed: 1 } });
  const heroIds = heroes.map(h => h.id);
  const map = {
    v: 2, size: 12, terrain: 'open',
    obstacles: rocks.map(([x, y]) => ({ x, y, kind: 'rock' })),
    difficult: mud.map(([x, y]) => ({ x, y, kind: 'mud' })),
    tokens: Object.fromEntries(Object.entries(tokens).map(([uid, [x, y, n]]) => [uid, { x, y, side: heroIds.includes(uid) ? 'hero' : 'enemy', ...(n > 1 ? { size: n } : {}) }]))
  };
  const index = turn ? enc.order.findIndex(o => o.uid === turn) : enc.turn;
  return { ...enc, map, turn: index, log: [] };
}
const texts = enc => enc.log.map(e => e.text).join('\n');
const hpOf = (res, uid) => res.encounter.enemies.find(e => e.uid === uid)?.hp ?? res.heroes.find(h => h.id === uid)?.hp;

describe('area spells on the board', () => {
  it('Fireball catches every creature inside, the hero\'s allies too, with one damage roll', () => {
    const mage = wizard('w', ['fireball']);
    const ally = fighter('Brega', 'f', { hp: 60, maxHp: 60 });
    const enc = onBoard([{ monster: m('bandit'), count: 2 }], [mage, ally],
      { w: [5, 11], f: [5, 5], 'bandit-1': [5, 4], 'bandit-2': [6, 4] }, { turn: 'w' });
    const preview = areaPreview(enc, [mage, ally], 'w', 'fireball', { x: 5, y: 4 });
    expect(preview.ok).toBe(true);
    expect(preview.uids.sort()).toEqual(['bandit-1', 'bandit-2', 'f']);
    expect(preview.allies).toEqual(['f']);
    const res = playerAction(enc, [mage, ally], { type: 'spell', spellId: 'fireball', area: { x: 5, y: 4 } }, dice(1));
    expect(res.ok).toBe(true);
    const log = texts(res.encounter);
    expect(log).toContain('Bola de Fuego (esfera de 6 m)');
    expect(log).toContain('aliados incluidos');
    expect(hpOf(res, 'f')).toBeLessThan(60);
    expect(res.encounter.enemies.every(e => e.hp < e.maxHp)).toBe(true);
    // One 3rd level slot spent
    expect(slotTable(res.heroes.find(h => h.id === 'w').spellcasting).find(r => r.level === 3).used).toBe(1);
  });

  it('without a square it aims at the target; it can\'t be aimed where the caster can\'t see', () => {
    const mage = wizard('w', ['fireball', 'burningHands']);
    const enc = onBoard([{ monster: m('bandit') }], [mage], { w: [5, 11], 'bandit-1': [5, 2] },
      { turn: 'w', rocks: [[3, 8], [4, 8], [5, 8], [6, 8], [7, 8], [4, 9], [6, 9]] });
    const blind = playerAction(enc, [mage], { type: 'spell', spellId: 'fireball', targetUid: 'bandit-1' }, dice(3));
    expect(blind.ok).toBe(false);
    expect(blind.error).toContain('No ves');
    // Burning Hands goes out of the caster towards the target, 4,5 m long: it doesn't get there
    const open = onBoard([{ monster: m('bandit') }], [mage], { w: [5, 11], 'bandit-1': [5, 9] }, { turn: 'w' });
    const hands = playerAction(open, [mage], { type: 'spell', spellId: 'burningHands', targetUid: 'bandit-1' }, dice(3));
    expect(hands.ok).toBe(true);
    expect(texts(hands.encounter)).toContain('alcanza a Bandido');
  });

  it('a lasting area (Moonbeam) hurts whoever ends a turn in it, until the concentration ends', () => {
    const druid = wizard('w', ['moonbeam']);
    const board = onBoard([{ monster: m('ogre') }], [druid], { w: [5, 11], 'ogre-1': [5, 3] }, { turn: 'w' });
    // The ogre can't walk out of it
    const enc = { ...board, enemies: board.enemies.map(e => ({ ...e, speed: 0 })) };
    const cast = playerAction(enc, [druid], { type: 'spell', spellId: 'moonbeam', area: { x: 5, y: 3 } }, dice(1));
    expect(cast.ok).toBe(true);
    expect(cast.encounter.zones).toHaveLength(1);
    expect(cast.encounter.concentrations.w.spellId).toBe('moonbeam');
    const end = playerAction(cast.encounter, cast.heroes, { type: 'endTurn' }, dice(1));
    expect(texts(end.encounter)).toContain('Ogro termina su turno dentro de Rayo de Luna');
    expect(end.encounter.enemies[0].hp).toBeLessThan(end.encounter.enemies[0].maxHp);
  });
});

describe('lasting zones: entering them, once per turn', () => {
  // A Moonbeam of an enemy caster across the hero's way (DC 30: the save always fails)
  const zone = { id: 'z1', spellId: 'moonbeam', name: 'Rayo de Luna', casterUid: 'bandit-1', side: 'enemy', cells: [[5, 6], [5, 7]],
    follows: false, save: 'con', dc: 30, damage: '2d10', type: 'radiante', half: true, onFail: [], spares: null, token: null, untilRound: 10 };
  const zoneLines = enc => enc.log.filter(e => e.text.includes('Rayo de Luna') && e.text.startsWith('🌀 Brega'));

  it('walking into a zone makes the save (and takes the damage) right then', () => {
    const hero = fighter('Brega', 'a', { hp: 80, maxHp: 80 });
    const enc = { ...onBoard([{ monster: m('bandit') }], [hero], { a: [5, 9], 'bandit-1': [0, 0] }, { turn: 'a' }), zones: [zone] };
    const res = playerAction(enc, [hero], { type: 'move', to: { x: 5, y: 4 } }, dice(5));
    expect(res.ok).toBe(true);
    const lines = zoneLines(res.encounter);
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toContain('Brega entra en Rayo de Luna');
    expect(res.heroes[0].hp).toBe(70);
  });

  it('entering and then ending the turn inside hurts only once that turn', () => {
    const hero = fighter('Brega', 'a', { hp: 80, maxHp: 80 });
    const enc = { ...onBoard([{ monster: m('bandit') }], [hero], { a: [5, 9], 'bandit-1': [0, 0] }, { turn: 'a' }), zones: [zone] };
    const moved = playerAction(enc, [hero], { type: 'move', to: { x: 5, y: 7 } }, dice(5));
    const ended = playerAction(moved.encounter, moved.heroes, { type: 'endTurn' }, dice(5));
    const thisRound = zoneLines(ended.encounter).filter(e => e.round === 1);
    expect(thisRound).toHaveLength(1);
    expect(thisRound[0].text).toContain('entra en');
  });
});

describe('healing of touch on the board', () => {
  it('Cure Wounds on an ally needs to be next to them; Healing Word does not', () => {
    const healer = wizard('w', ['cureWounds', 'healingWord']);
    const hurt = fighter('Brega', 'a', { hp: 5, maxHp: 60 });
    const far = onBoard([{ monster: m('bandit') }], [healer, hurt], { w: [2, 11], a: [8, 11], 'bandit-1': [0, 0] }, { turn: 'w' });
    const no = playerAction(far, [healer, hurt], { type: 'spell', spellId: 'cureWounds', targetUid: 'a' }, dice(4));
    expect(no.ok).toBe(false);
    expect(no.error).toContain('a su lado');
    const word = playerAction(far, [healer, hurt], { type: 'spell', spellId: 'healingWord', targetUid: 'a' }, dice(4));
    expect(word.ok).toBe(true);
    const near = onBoard([{ monster: m('bandit') }], [healer, hurt], { w: [7, 11], a: [8, 11], 'bandit-1': [0, 0] }, { turn: 'w' });
    const yes = playerAction(near, [healer, hurt], { type: 'spell', spellId: 'cureWounds', targetUid: 'a' }, dice(4));
    expect(yes.ok).toBe(true);
    expect(yes.heroes.find(h => h.id === 'a').hp).toBeGreaterThan(5);
  });

  it('the simulator AI walks next to a fallen ally before Cure Wounds', () => {
    const healer = { ...wizard('w', ['cureWounds']), inventory: [] };
    const fallen = fighter('Brega', 'a', { hp: 0, maxHp: 60, inventory: [] });
    const enc = onBoard([{ monster: m('bandit') }], [healer, fallen], { w: [2, 11], a: [6, 11], 'bandit-1': [0, 0] }, { turn: 'w' });
    const started = playerAction(enc, [healer, fallen], { type: 'move', to: { x: 2, y: 10 } }, dice(4));
    const action = autoAction(started.encounter, started.heroes[0], { allies: started.heroes });
    expect(action.spellId).toBe('cureWounds');
    expect(action.moveTo).toBeDefined();
    expect(Math.max(Math.abs(action.moveTo.x - 6), Math.abs(action.moveTo.y - 11))).toBe(1);
  });
});

describe('cover, difficult terrain and big creatures in a fight', () => {
  it('a rock in the way gives the target cover: +2 or +5 to its AC, in the log', () => {
    const mage = wizard('w', ['fireBolt']);
    const enc = onBoard([{ monster: m('bandit') }], [mage], { w: [0, 5], 'bandit-1': [4, 5] }, { turn: 'w', rocks: [[3, 5]] });
    const cover = coverBetween(enc.map, positionOf(enc.map, 'w'), positionOf(enc.map, 'bandit-1'));
    expect(['half', 'threeQuarters']).toContain(cover);
    const res = playerAction(enc, [mage], { type: 'spell', spellId: 'fireBolt', targetUid: 'bandit-1' }, dice(10, 3));
    expect(res.ok).toBe(true);
    const ac = getMonster('bandit').ac + (cover === 'half' ? 2 : 5);
    expect(texts(res.encounter)).toContain(`vs CA ${ac} (${cover === 'half' ? 'media cobertura: +2' : 'cobertura de tres cuartos: +5'} CA)`);
    // Behind a wall: no line of sight at all
    const walled = onBoard([{ monster: m('bandit') }], [mage], { w: [0, 5], 'bandit-1': [4, 5] }, { turn: 'w', rocks: [[2, 4], [2, 5], [2, 6]] });
    const blind = playerAction(walled, [mage], { type: 'spell', spellId: 'fireBolt', targetUid: 'bandit-1' }, dice(10, 3));
    expect(blind.ok).toBe(false);
    expect(blind.error).toContain('cobertura total');
  });

  it('moving through mud costs twice the movement', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('ogre') }], [hero], { a: [0, 11], 'ogre-1': [11, 0] }, { turn: 'a', mud: [[1, 11], [2, 11]] });
    const started = playerAction(enc, [hero], { type: 'move', to: { x: 0, y: 10 } }, dice(10));
    const left = started.encounter.move.left;
    const res = playerAction(started.encounter, started.heroes, { type: 'move', to: { x: 1, y: 11 } }, dice(10));
    expect(res.ok).toBe(true);
    expect(res.encounter.move.left).toBe(left - 2);
    expect(texts(res.encounter)).toContain('terreno difícil');
  });

  it('a Large creature fills 2×2 squares on a new board', () => {
    const enc = createEncounter([{ monster: m('troll') }], [fighter('Brega', 'a')], () => 10, { battlefield: { terrain: 'open', seed: 2 } });
    expect(enc.map.tokens['troll-1'].size).toBe(2);
  });
});

describe('leaving the board', () => {
  it('a hero on an edge leaves the fight (the enemy next to them gets its opportunity attack)', () => {
    const hero = fighter('Brega', 'a', { hp: 80, maxHp: 80 });
    const enc = onBoard([{ monster: m('bandit') }], [hero], { a: [0, 5], 'bandit-1': [1, 5] }, { turn: 'a' });
    const res = playerAction(enc, [hero], { type: 'leave' }, dice(15, 3));
    expect(res.ok).toBe(true);
    expect(texts(res.encounter)).toContain('ataque de oportunidad');
    expect(res.encounter.escaped).toEqual(['a']);
    expect(res.encounter.status).toBe('fled');
    expect(res.encounter.map.tokens.a).toBeUndefined();
  });

  it('only from an edge; with a party the rest fight on and the enemies leave the one who left alone', () => {
    const a = fighter('Brega', 'a', { hp: 80, maxHp: 80 });
    const b = fighter('Tor', 'b', { hp: 80, maxHp: 80 });
    const enc = onBoard([{ monster: m('bandit') }], [a, b], { a: [0, 5], b: [5, 5], 'bandit-1': [5, 2] }, { turn: 'a' });
    const middle = onBoard([{ monster: m('bandit') }], [a, b], { a: [3, 5], b: [5, 5], 'bandit-1': [5, 2] }, { turn: 'a' });
    const no = playerAction(middle, [a, b], { type: 'leave' }, dice(10));
    expect(no.ok).toBe(false);
    expect(no.error).toContain('borde');
    const moved = playerAction(enc, [a, b], { type: 'move', to: { x: 0, y: 6 } }, dice(10));
    expect(mapChoices(moved.encounter, moved.heroes).canLeave).toBe(true);
    const res = playerAction(moved.encounter, moved.heroes, { type: 'leave' }, dice(10));
    expect(res.ok).toBe(true);
    expect(res.encounter.status).toBe('active');
    const after = runEnemyTurns(res.encounter, res.heroes, dice(10));
    const hits = after.encounter.log.filter(e => e.target === 'a' && (e.kind === 'enemyHit' || e.kind === 'enemyMiss'));
    expect(hits).toHaveLength(0);
  });
});

describe('the enemies and the new board', () => {
  it('a mage aims its Fireball at the heroes without burning too many of its own', () => {
    const a = fighter('Brega', 'a');
    const b = fighter('Tor', 'b');
    const enc = onBoard([{ monster: m('mage') }, { monster: m('bandit'), count: 2 }], [a, b],
      { 'mage-1': [5, 0], 'bandit-2': [4, 7], 'bandit-3': [10, 10], a: [4, 8], b: [5, 8] });
    const mage = enc.enemies.find(e => e.uid === 'mage-1');
    const plan = planSpells(enc, [a, b], mage, ['a', 'b']);
    expect(plan.action?.spell.id).toBeDefined();
    expect(plan.action.aim).toBeDefined();
    expect(plan.action.targetUids.sort()).toEqual(['a', 'b']);
  });

  it('a creature does not stop in a zone that would hurt it if it can avoid it', () => {
    const map = {
      v: 2, size: 12, terrain: 'open', obstacles: [], difficult: [],
      tokens: { e: { x: 5, y: 0, side: 'enemy' }, h: { x: 5, y: 4, side: 'hero' } }
    };
    const danger = new Set(['5,3', '4,3', '6,3']);
    const plan = planEnemyMove(map, { uid: 'e', targetUid: 'h', want: 'approach', speed: 6, reach: 1, danger });
    expect(danger.has(cellKey(plan.to))).toBe(false);
  });

  it('a shooter never picks a square from which its target is out of sight', () => {
    const wall = [2, 3, 4, 5, 6, 7, 8].map(x => ({ x, y: 4, kind: 'wall' }));
    const map = {
      v: 2, size: 12, terrain: 'dungeon', obstacles: wall, difficult: [],
      tokens: { e: { x: 5, y: 1, side: 'enemy' }, h: { x: 5, y: 8, side: 'hero' } }
    };
    const plan = planEnemyMove(map, { uid: 'e', targetUid: 'h', want: 'keepAway', speed: 6, shot: { normal: 16, long: 64 } });
    expect(coverBetween(map, plan.to, map.tokens.h)).not.toBe('total');
  });
});

describe('online and the simulator', () => {
  it('the protocol lets a player leave the board and aim an area', () => {
    const leave = sanitizeIntent({ type: 'combat', characterId: 'a', action: { type: 'leave' } });
    expect(leave.ok).toBe(true);
    const ball = sanitizeIntent({ type: 'combat', characterId: 'a', action: { type: 'spell', spellId: 'fireball', area: { x: 3, y: 4 } } });
    expect(ball.intent.action.area).toEqual({ x: 3, y: 4 });
    expect(sanitizeIntent({ type: 'combat', characterId: 'a', action: { type: 'spell', spellId: 'fireball', area: { x: -1, y: 'x' } } }).ok).toBe(false);
  });

  it('"Simular N veces": the AI aims its areas and keeps its allies out', () => {
    const mage = wizard('w', ['fireball', 'fireBolt']);
    const ally = fighter('Brega', 'f');
    const { encounter } = startSimulation([mage, ally], [{ monster: m('goblinWarrior'), count: 4 }], dieFrom(seeded(3)), { seed: 9 });
    const turn = encounter.order.findIndex(o => o.uid === 'w');
    const enc = { ...encounter, status: 'active', turn, opening: null, actionUsed: false, turnStarted: null };
    const action = autoAction(enc, mage, { allies: [mage, ally] });
    if (action.spellId === 'fireball') {
      expect(action.area).toBeDefined();
      const preview = areaPreview(enc, [mage, ally], 'w', 'fireball', action.area);
      expect(preview.allies).toEqual([]);
    }
    const many = simulateMany([mage, ally], [{ monster: m('goblinWarrior'), count: 4 }], 10, { rng: seeded(4) });
    expect(many.runs).toBe(10);
  });
});
