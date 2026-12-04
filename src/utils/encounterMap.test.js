import { describe, it, expect } from 'vitest';
import {
  createEncounter, runEnemyTurns, playerAction, currentHeroUid, turnMovement, withBattleMap, mapChoices, addOpening
} from './encounter';
import { buildCharacter, emptyDraft, sanitizeDraft } from './characterBuilder';
import { attackOptions } from './combat';
import { addCondition, createCondition, hasCondition } from './conditions';
import { makeItem } from './items';
import { getMonster } from './bestiary';
import { positionOf, distance } from './battlemap';
import { autoFight, simulateMany, dieFrom, quickHero, setPotions } from './simulator';
import { sanitizeIntent } from '../online/protocol';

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

const m = id => getMonster(id);
const poisonedHero = h => addCondition(h, createCondition({ id: 'envenenado', duration: { rest: 'short' } }, { targetUid: h.id })).creature;
const tough = { hp: 200, maxHp: 200 };
const seeded = seed => {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
};

/**
 * A fight on a hand-made 12×12 board: tokens { uid: [x, y] } (heroes are the
 * ones in `heroes`), obstacles [[x, y]], and whose turn it is.
 */
function onBoard(groups, heroes, tokens, { obstacles = [], turn = null } = {}) {
  const enc = createEncounter(groups, heroes, () => 10, { battlefield: { terrain: 'open', seed: 1 } });
  const heroIds = heroes.map(h => h.id);
  const map = {
    v: 1, size: 12, terrain: 'open',
    obstacles: obstacles.map(([x, y]) => ({ x, y, kind: 'rock' })),
    tokens: Object.fromEntries(Object.entries(tokens).map(([uid, [x, y]]) => [uid, { x, y, side: heroIds.includes(uid) ? 'hero' : 'enemy' }]))
  };
  const index = turn ? enc.order.findIndex(o => o.uid === turn) : enc.turn;
  return { ...enc, map, turn: index, log: [] };
}

const sword = hero => attackOptions(hero).find(o => o.weapon && o.weapon.kind !== 'ranged');
const texts = enc => enc.log.map(e => e.text).join('\n');

describe('a fight on the battle map', () => {
  it('creates a board when the fight has a battlefield, and none without one', () => {
    const hero = fighter('Brega', 'a');
    const enc = createEncounter([{ monster: m('goblinWarrior'), count: 2 }], [hero], () => 10, { battlefield: { terrain: 'forest', seed: 5 } });
    expect(enc.map.terrain).toBe('forest');
    expect(Object.keys(enc.map.tokens).sort()).toEqual(['a', 'goblinWarrior-1', 'goblinWarrior-2']);
    expect(enc.log.some(e => e.text.includes('tablero de 12×12'))).toBe(true);
    expect(createEncounter([{ monster: m('goblinWarrior') }], [hero], () => 10).map).toBeUndefined();
  });

  it('moving is free, uses the speed (9 m = 6 squares) and the turn stays open', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('ogre') }], [hero], { a: [0, 11], 'ogre-1': [11, 0] }, { turn: 'a' });
    let res = playerAction(enc, [hero], { type: 'move', to: { x: 4, y: 7 } }, dice(10));
    expect(res.ok).toBe(true);
    expect(positionOf(res.encounter.map, 'a')).toEqual({ x: 4, y: 7 });
    expect(turnMovement(res.encounter).left).toBe(2);
    expect(res.encounter.actionUsed).toBeFalsy();
    expect(currentHeroUid(res.encounter)).toBe('a');
    // Not further than the movement left
    res = playerAction(res.encounter, res.heroes, { type: 'move', to: { x: 4, y: 2 } }, dice(10));
    expect(res.ok).toBe(false);
    expect(res.error).toContain('te quedan 3 m');
  });

  it('melee needs reach: out of reach the attack is refused; after moving next to it, it goes', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('ogre') }], [hero], { a: [5, 8], 'ogre-1': [5, 4] }, { turn: 'a' });
    const far = playerAction(enc, [hero], { type: 'attack', optionId: sword(hero).id, targetUid: 'ogre-1' }, dice(10));
    expect(far.ok).toBe(false);
    expect(far.error).toContain('fuera de tu alcance');
    const moved = playerAction(enc, [hero], { type: 'move', to: { x: 5, y: 5 } }, dice(10));
    const hit = playerAction(moved.encounter, moved.heroes, { type: 'attack', optionId: sword(hero).id, targetUid: 'ogre-1' }, dice(15, 4));
    expect(hit.ok).toBe(true);
    expect(texts(hit.encounter)).toContain('Brega ataca a Ogro');
  });

  it('Dash doubles the movement of the turn and spends the action', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('ogre') }], [hero], { a: [0, 11], 'ogre-1': [11, 0] }, { turn: 'a' });
    const res = playerAction(enc, [hero], { type: 'dash' }, dice(10));
    expect(res.ok).toBe(true);
    expect(res.encounter.actionUsed).toBe(true);
    expect(turnMovement(res.encounter).left).toBe(12);
    const far = playerAction(res.encounter, res.heroes, { type: 'move', to: { x: 0, y: 0 } }, dice(10));
    expect(far.ok).toBe(true);
  });

  it('leaving an enemy\'s reach lets it make an opportunity attack; Disengage avoids it', () => {
    const hero = fighter('Brega', 'a', tough);
    const enc = onBoard([{ monster: m('ogre') }], [hero], { a: [5, 5], 'ogre-1': [5, 4] }, { turn: 'a' });
    const away = playerAction(enc, [hero], { type: 'move', to: { x: 5, y: 8 } }, dice(15, 4));
    expect(away.ok).toBe(true);
    expect(texts(away.encounter)).toContain('Ogro aprovecha que Brega se aleja: ataque de oportunidad');
    expect(away.encounter.reacted).toContain('ogre-1');
    // Moving around it inside its reach provokes nothing
    const around = playerAction(enc, [hero], { type: 'move', to: { x: 6, y: 5 } }, dice(15, 4));
    expect(texts(around.encounter)).not.toContain('ataque de oportunidad');
    // Disengage first
    const careful = playerAction(enc, [hero], { type: 'disengage' }, dice(10));
    const safe = playerAction(careful.encounter, careful.heroes, { type: 'move', to: { x: 5, y: 8 } }, dice(15, 4));
    expect(safe.ok).toBe(true);
    expect(texts(safe.encounter)).not.toContain('ataque de oportunidad');
  });

  it('flanking: an ally right across the target gives Advantage in melee', () => {
    const party = [fighter('Brega', 'a'), fighter('Tora', 'b')];
    const enc = onBoard([{ monster: m('ogre') }], party, { a: [4, 5], b: [6, 5], 'ogre-1': [5, 5] }, { turn: 'a' });
    const res = playerAction(enc, party, { type: 'attack', optionId: sword(party[0]).id, targetUid: 'ogre-1' }, dice(3, 18, 4, 4));
    expect(res.ok).toBe(true);
    expect(texts(res.encounter)).toContain('con ventaja: flanqueo');
  });

  it('a ranged spell attack with an enemy at your side has Disadvantage', () => {
    const hero = cleric('Ilse', 'a');
    const enc = onBoard([{ monster: m('ogre'), count: 2 }], [hero], { a: [5, 5], 'ogre-1': [5, 4], 'ogre-2': [5, 0] }, { turn: 'a' });
    const res = playerAction(enc, [hero], { type: 'spell', spellId: 'guidingBolt', targetUid: 'ogre-2' }, dice(12, 3, 4, 4, 4, 4));
    expect(res.ok).toBe(true);
    expect(texts(res.encounter)).toContain('con desventaja: enemigo al lado');
  });

  it('a potion is handed only to an ally at your side', () => {
    const party = [setPotions(fighter('Brega', 'a'), 'healing', 1), fighter('Tora', 'b', { hp: 0 })];
    const potion = party[0].inventory.find(i => /poci/i.test(i.name));
    expect(potion).toBeTruthy();
    const enc = onBoard([{ monster: m('ogre') }], party, { a: [2, 9], b: [8, 9], 'ogre-1': [11, 0] }, { turn: 'a' });
    const far = playerAction(enc, party, { type: 'potion', itemId: potion.id, targetUid: 'b' }, dice(4));
    expect(far.ok).toBe(false);
    expect(far.error).toContain('a su lado');
    const close = onBoard([{ monster: m('ogre') }], party, { a: [7, 9], b: [8, 9], 'ogre-1': [11, 0] }, { turn: 'a' });
    expect(playerAction(close, party, { type: 'potion', itemId: potion.id, targetUid: 'b' }, dice(4)).ok).toBe(true);
  });

  it('an Antidote is a Bonus Action and is handed only to an ally at your side', () => {
    const antidote = makeItem('gear:antidote', { id: 'x' });
    const sick = poisonedHero(fighter('Tora', 'b'));
    const party = [fighter('Brega', 'a', { inventory: [antidote] }), sick];
    const far = playerAction(onBoard([{ monster: m('ogre') }], party, { a: [2, 9], b: [8, 9], 'ogre-1': [11, 0] }, { turn: 'a' }), party, { type: 'potion', itemId: 'x', targetUid: 'b' }, dice(4));
    expect(far.ok).toBe(false);
    expect(far.error).toContain('a su lado');
    const close = onBoard([{ monster: m('ogre') }], party, { a: [7, 9], b: [8, 9], 'ogre-1': [11, 0] }, { turn: 'a' });
    const given = playerAction(close, party, { type: 'potion', itemId: 'x', targetUid: 'b' }, dice(4));
    expect(given.ok).toBe(true);
    expect(given.encounter.bonusUsed).toBe(true);
    expect(given.encounter.actionUsed).toBeFalsy();
    expect(texts(given.encounter)).toContain('Brega da Antídoto a Tora como acción adicional: Tora se libra de: Envenenado.');
    const tora = given.heroes.find(h => h.id === 'b');
    expect(hasCondition(tora, 'envenenado')).toBe(false);
    expect(given.heroes.find(h => h.id === 'a').inventory.some(i => i.id === 'x')).toBe(false);
    // Nobody poisoned: refused, nothing spent
    const healthy = [party[0], fighter('Tora', 'b')];
    const wasted = playerAction(onBoard([{ monster: m('ogre') }], healthy, { a: [7, 9], b: [8, 9], 'ogre-1': [11, 0] }, { turn: 'a' }), healthy, { type: 'potion', itemId: 'x', targetUid: 'b' }, dice(4));
    expect(wasted.ok).toBe(false);
  });

  it('an Antitoxin drunk in combat protects until a short rest; the turn goes on', () => {
    const hero = fighter('Brega', 'a', { inventory: [makeItem('gear:antitoxin', { id: 't' })] });
    const enc = onBoard([{ monster: m('ogre') }], [hero], { a: [2, 9], 'ogre-1': [11, 0] }, { turn: 'a' });
    const res = playerAction(enc, [hero], { type: 'potion', itemId: 't' }, dice(4));
    expect(res.ok).toBe(true);
    expect(currentHeroUid(res.encounter)).toBe('a');
    expect(texts(res.encounter)).toContain('Brega usa Antitoxina como acción adicional: Brega tiene ventaja en las salvaciones contra el veneno hasta un descanso corto.');
    expect(hasCondition(res.heroes[0], 'antitoxina')).toBe(true);
  });

  it('standing up from prone costs half the movement', () => {
    const prone = addCondition(fighter('Brega', 'a'), createCondition({ id: 'derribado', duration: { type: 'prone' } })).creature;
    const enc = onBoard([{ monster: m('ogre') }], [prone], { a: [0, 11], 'ogre-1': [11, 0] }, { turn: 'a' });
    const res = playerAction(enc, [prone], { type: 'move', to: { x: 1, y: 11 } }, dice(10));
    expect(res.ok).toBe(true);
    expect(turnMovement(res.encounter).left).toBe(2);
  });

  it('the combat view knows where the hero can go and whom they reach', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('ogre'), count: 2 }], [hero], { a: [5, 5], 'ogre-1': [5, 4], 'ogre-2': [0, 0] }, { turn: 'a' });
    const started = playerAction(enc, [hero], { type: 'move', to: { x: 6, y: 5 } }, dice(10));
    const choices = mapChoices(started.encounter, started.heroes);
    expect(choices.left).toBe(5);
    expect(Object.keys(choices.inReach)).toContain('ogre-1');
    expect(choices.inReach['ogre-2']).toBeUndefined();
    expect(choices.cells.find(c => c.x === 6 && c.y === 9).provokes).toEqual(['ogre-1']);
  });
});

describe('enemies on the battle map', () => {
  it('a melee creature closes in and attacks; one too far runs', () => {
    const hero = fighter('Brega', 'a', tough);
    // The ogre (speed 12 m = 8 squares) reaches Brega this turn
    const near = onBoard([{ monster: m('ogre') }], [hero], { a: [5, 9], 'ogre-1': [5, 2] }, { turn: 'ogre-1' });
    const res = runEnemyTurns(near, [hero], dice(10));
    expect(distance(positionOf(res.encounter.map, 'ogre-1'), positionOf(res.encounter.map, 'a'))).toBe(1);
    expect(res.encounter.log.some(e => ['enemyHit', 'enemyMiss', 'enemyCrit'].includes(e.kind))).toBe(true);
    // Too far: it runs and doesn't attack
    const far = onBoard([{ monster: m('goblinWarrior') }, { monster: m('ogre') }], [hero], { a: [0, 11], 'ogre-2': [11, 0], 'goblinWarrior-1': [10, 0] }, { obstacles: [], turn: 'ogre-2' });
    const ran = runEnemyTurns(far, [hero], dice(10));
    expect(texts(ran.encounter)).toContain('Ogro corre hacia Brega');
  });

  it('melee creatures go round to flank', () => {
    const hero = fighter('Brega', 'a', tough);
    const enc = onBoard([{ monster: m('wolf'), count: 2 }], [hero], { a: [5, 6], 'wolf-1': [5, 5], 'wolf-2': [9, 2] }, { turn: 'wolf-2' });
    const res = runEnemyTurns(enc, [hero], dice(10));
    expect(positionOf(res.encounter.map, 'wolf-2')).toEqual({ x: 5, y: 7 });
    expect(texts(res.encounter)).toContain('para flanquearlo');
    expect(texts(res.encounter)).toContain('con ventaja: flanqueo');
  });

  it('an archer in melee steps back (the hero gets an opportunity attack) and shoots without Disadvantage', () => {
    const hero = fighter('Brega', 'a', tough);
    const enc = onBoard([{ monster: m('goblinWarrior') }], [hero], { a: [5, 6], 'goblinWarrior-1': [5, 5] }, { turn: 'goblinWarrior-1' });
    const res = runEnemyTurns(enc, [hero], dice(3));
    expect(texts(res.encounter)).toContain('se aparta del cuerpo a cuerpo');
    expect(texts(res.encounter)).toContain('Ataque de oportunidad: Guerrero Goblin se aleja');
    expect(distance(positionOf(res.encounter.map, 'goblinWarrior-1'), positionOf(res.encounter.map, 'a'))).toBeGreaterThan(1);
    const shot = res.encounter.log.find(e => e.text.includes('arco corto'));
    expect(shot.text).not.toContain('enemigo al lado');
  });

  it('an archer boxed in hits with its blade instead of shooting at Disadvantage', () => {
    const hero = fighter('Brega', 'a', tough);
    const walls = [[4, 4], [5, 4], [6, 4], [4, 5], [6, 5], [4, 6], [6, 6]];
    const enc = onBoard([{ monster: m('goblinWarrior') }], [hero], { a: [5, 6], 'goblinWarrior-1': [5, 5] }, { obstacles: walls, turn: 'goblinWarrior-1' });
    const res = runEnemyTurns(enc, [hero], dice(10));
    expect(texts(res.encounter)).toContain('cimitarra');
  });

  it('a beast goes for the hero closest on the board', () => {
    const party = [fighter('Brega', 'a', tough), fighter('Tora', 'b', tough)];
    const enc = onBoard([{ monster: m('wolf') }], party, { a: [0, 11], b: [9, 3], 'wolf-1': [10, 0] }, { turn: 'wolf-1' });
    const res = runEnemyTurns(enc, party, dice(10));
    expect(res.encounter.enemies[0].targetUid).toBe('b');
  });

  it('a melee creature prefers a hero it can reach this turn', () => {
    const party = [fighter('Brega', 'a', { ...tough, hp: 100 }), fighter('Tora', 'b', tough)];
    // The ogre (brutal) would go for the wounded Brega, but only Tora is within reach
    const enc = onBoard([{ monster: m('ogre') }], party, { a: [0, 11], b: [9, 4], 'ogre-1': [10, 0] }, { turn: 'ogre-1' });
    const res = runEnemyTurns(enc, party, dice(10));
    expect(res.encounter.enemies[0].targetUid).toBe('b');
  });
});

describe('saves, the opening strike, the simulator and online', () => {
  it('a fight saved without a board gets one on load (the hero keeps their movement)', () => {
    const hero = fighter('Brega', 'a');
    const old = createEncounter([{ monster: m('ogre') }], [hero], dice(1, 20));
    expect(old.map).toBeUndefined();
    const loaded = withBattleMap(old, { heroes: [hero] });
    expect(Object.keys(loaded.map.tokens).sort()).toEqual(['a', 'ogre-1']);
    expect(turnMovement(loaded).left).toBe(6);
    expect(withBattleMap(loaded)).toEqual({ ...loaded, map: loaded.map });
    // A finished fight is left alone
    const done = { ...old, status: 'victory' };
    expect(withBattleMap(done).map).toBeUndefined();
  });

  it('the opening attacker starts next to the target', () => {
    const hero = fighter('Brega', 'a');
    const enc = createEncounter([{ monster: m('ogre') }], [hero], () => 10, { battlefield: { terrain: 'open', seed: 2 }, surprise: { side: 'enemies' } });
    const opened = addOpening(enc, [hero], { heroUid: 'a', suggest: { targetUid: 'ogre-1' } });
    expect(distance(positionOf(opened.map, 'a'), positionOf(opened.map, 'ogre-1'))).toBe(1);
  });

  it('the simulator plays whole fights with positions', () => {
    const hero = quickHero({ classId: 'fighter', level: 3, rng: seeded(3) });
    const fight = autoFight(hero, [{ monster: m('goblinWarrior'), count: 3 }], dieFrom(seeded(4)));
    expect(fight.encounter.map).toBeTruthy();
    expect(['victory', 'defeat', 'fled']).toContain(fight.encounter.status);
    expect(fight.encounter.log.some(e => e.kind === 'move')).toBe(true);
    const report = simulateMany(hero, [{ monster: m('goblinWarrior'), count: 2 }], 20, { rng: seeded(5) });
    expect(report.timeout).toBe(0);
    expect(report.winRate).toBeGreaterThan(0.3);
  });

  it('online: a player moves their token with a square, checked by the host', () => {
    const ok = sanitizeIntent({ type: 'combat', characterId: 'a', action: { type: 'move', to: { x: 3, y: 4 } } });
    expect(ok.ok).toBe(true);
    expect(ok.intent.action).toEqual({ type: 'move', to: { x: 3, y: 4 } });
    expect(sanitizeIntent({ type: 'combat', characterId: 'a', action: { type: 'move', to: { x: -1, y: 4 } } }).ok).toBe(false);
    expect(sanitizeIntent({ type: 'combat', characterId: 'a', action: { type: 'move', to: '3,4' } }).ok).toBe(false);
    expect(sanitizeIntent({ type: 'combat', characterId: 'a', action: { type: 'dash' } }).ok).toBe(true);
    expect(sanitizeIntent({ type: 'combat', characterId: 'a', action: { type: 'disengage' } }).ok).toBe(true);
  });
});
