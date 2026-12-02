import { describe, it, expect } from 'vitest';
import {
  createBattleMap, normalizeBattleMap, terrainFor, distance, movementOptions, provokedAlong, flankingAlly,
  attackGeometry, optionRange, monsterActionRange, monsterReach, adjacentHostiles, placeNextTo, distanceField,
  cellKey, positionOf, MAP_SIZE, SURPRISE_SHIFT, OBSTACLES, TERRAINS, squaresOf, squaresForSize, tokenAt, footprint,
  pathCost, DIFFICULT, coverOf, coverBonus, onEdge
} from './battlemap';
import { getWeapon } from './equipment';
import { getMonster } from './bestiary';

/** A small empty board with these tokens: { uid: [x, y, side] }. */
const board = (tokens, obstacles = [], size = 8) => ({
  v: 1, size, terrain: 'open',
  obstacles: obstacles.map(([x, y]) => ({ x, y, kind: 'rock' })),
  tokens: Object.fromEntries(Object.entries(tokens).map(([uid, [x, y, side]]) => [uid, { x, y, side }]))
});

describe('the board', () => {
  it('is 12×12, heroes at the bottom and enemies at the top, the same seed giving the same board', () => {
    const map = createBattleMap({ heroUids: ['a', 'b'], enemyUids: ['g-1', 'g-2', 'g-3'], terrain: 'forest', seed: 7 });
    expect(map.size).toBe(MAP_SIZE);
    ['a', 'b'].forEach(u => expect(map.tokens[u].y).toBeGreaterThanOrEqual(MAP_SIZE - 2));
    ['g-1', 'g-2', 'g-3'].forEach(u => expect(map.tokens[u].y).toBeLessThanOrEqual(1));
    expect(createBattleMap({ heroUids: ['a', 'b'], enemyUids: ['g-1', 'g-2', 'g-3'], terrain: 'forest', seed: 7 })).toEqual(map);
    // No obstacle on a creature, and every creature can reach every other one
    const taken = new Set(Object.values(map.tokens).map(cellKey));
    expect(map.obstacles.some(o => taken.has(cellKey(o)))).toBe(false);
    const field = distanceField(map, c => distance(c, map.tokens.a) === 0);
    Object.values(map.tokens).forEach(t => expect(field.at(t)).toBeLessThan(Infinity));
  });

  it('puts obstacles that fit the place', () => {
    const kinds = terrain => new Set(createBattleMap({ heroUids: ['a'], enemyUids: ['e'], terrain, seed: 3 }).obstacles.map(o => o.kind));
    expect([...kinds('forest')].every(k => ['tree', 'bush', 'rock'].includes(k))).toBe(true);
    expect(kinds('forest').has('tree')).toBe(true);
    expect([...kinds('dungeon')].every(k => ['wall', 'pillar'].includes(k))).toBe(true);
    expect([...kinds('tavern')].every(k => ['table', 'barrel', 'bar'].includes(k))).toBe(true);
    expect([...kinds('town')].every(k => ['crate', 'barrel', 'cart', 'well'].includes(k))).toBe(true);
    Object.keys(TERRAINS).forEach(t => kinds(t).forEach(k => expect(OBSTACLES[k]).toBeTruthy()));
  });

  it('starts the surprising side closer', () => {
    const plain = createBattleMap({ heroUids: ['a'], enemyUids: ['e'], seed: 1 });
    const ambush = createBattleMap({ heroUids: ['a'], enemyUids: ['e'], seed: 1, surprise: 'heroes' });
    const sneak = createBattleMap({ heroUids: ['a'], enemyUids: ['e'], seed: 1, surprise: 'enemies' });
    expect(ambush.tokens.e.y).toBe(plain.tokens.e.y + SURPRISE_SHIFT);
    expect(sneak.tokens.a.y).toBe(plain.tokens.a.y - SURPRISE_SHIFT);
  });

  it('reads the terrain from the place, then from the creatures', () => {
    expect(terrainFor({ place: 'Taberna del Jabalí', settlement: 'tavern' })).toBe('tavern');
    expect(terrainFor({ place: 'Bosque de Oakhaven' })).toBe('forest');
    expect(terrainFor({ place: 'Cripta olvidada' })).toBe('dungeon');
    expect(terrainFor({ place: 'Puertas del Martillo', settlement: 'city' })).toBe('town');
    expect(terrainFor({ place: 'Boca de la Fosa 4' })).toBe('cave');
    expect(terrainFor({ place: 'Viejo Molino Quebrado', desc: 'Ruedas atascadas con huesos antiguos.' })).toBe('town');
    expect(terrainFor({ place: 'Un sitio', tags: ['bosque', 'bosque', 'ciudad'] })).toBe('forest');
    expect(terrainFor({})).toBe('open');
  });

  it('keeps a saved board and places whoever is missing', () => {
    const map = board({ a: [1, 7, 'hero'], gone: [3, 3, 'enemy'] });
    const fixed = normalizeBattleMap(map, { heroUids: ['a', 'b'], enemyUids: ['e'] });
    expect(fixed.tokens.a).toEqual({ x: 1, y: 7, side: 'hero' });
    expect(fixed.tokens.gone).toBeUndefined();
    expect(fixed.tokens.b.side).toBe('hero');
    expect(fixed.tokens.e.side).toBe('enemy');
    expect(normalizeBattleMap(null, { heroUids: ['a'] })).toBeNull();
    expect(normalizeBattleMap({ size: 'x' })).toBeNull();
  });
});

describe('movement', () => {
  it('counts diagonals as one square and stops at the speed', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 3 })).toBe(3);
    expect(squaresOf(9)).toBe(6);
    expect(squaresOf(7.5)).toBe(5);
    const opts = movementOptions(board({ a: [0, 7, 'hero'] }), 'a', { steps: 3 });
    expect(opts.get('3,4').steps).toBe(3);
    expect(opts.has('4,7')).toBe(false);
  });

  it('goes around obstacles, never squeezes between two of them, passes allies but never stops on them', () => {
    const map = board({ a: [0, 1, 'hero'], b: [1, 1, 'hero'] }, [[0, 0], [1, 0], [0, 2], [1, 2]]);
    const opts = movementOptions(map, 'a', { steps: 3 });
    expect(opts.has('1,1')).toBe(false);      // the ally's square
    expect(opts.get('2,1').steps).toBe(2);    // through the ally
    // A diagonal between two obstacles is closed
    const squeeze = board({ a: [0, 0, 'hero'] }, [[1, 0], [0, 1]]);
    expect(movementOptions(squeeze, 'a', { steps: 1 }).has('1,1')).toBe(false);
  });

  it('a hostile creature blocks the way (an incapacitated one does not)', () => {
    const map = board({ a: [0, 1, 'hero'], e: [1, 1, 'enemy'] }, [[0, 0], [1, 0], [0, 2], [1, 2]]);
    expect(movementOptions(map, 'a', { steps: 3 }).has('2,1')).toBe(false);
    expect(movementOptions(map, 'a', { steps: 3, canPass: () => true }).has('2,1')).toBe(true);
  });

  it('prefers the way that provokes no opportunity attack, and says who it provokes', () => {
    const map = board({ a: [3, 3, 'hero'], e: [3, 2, 'enemy'] });
    const threats = [{ uid: 'e', cell: { x: 3, y: 2 }, reach: 1 }];
    const opts = movementOptions(map, 'a', { steps: 3, threats });
    expect(opts.get('3,6').provokes).toEqual(['e']);
    // Moving along the enemy's reach is free
    expect(opts.get('4,3').provokes).toEqual([]);
    expect(provokedAlong([{ x: 3, y: 3 }, { x: 3, y: 4 }], threats)).toEqual([{ uid: 'e', step: 0 }]);
    expect(provokedAlong([{ x: 3, y: 3 }, { x: 4, y: 3 }], threats)).toEqual([]);
    // Reach 2: leaving it later
    expect(provokedAlong([{ x: 3, y: 3 }, { x: 3, y: 4 }, { x: 3, y: 5 }], [{ uid: 'e', cell: { x: 3, y: 2 }, reach: 2 }])).toEqual([{ uid: 'e', step: 1 }]);
  });

  it('puts the opening attacker next to the target', () => {
    const map = placeNextTo(board({ a: [0, 7, 'hero'], e: [5, 0, 'enemy'] }), 'a', 'e');
    expect(distance(positionOf(map, 'a'), positionOf(map, 'e'))).toBe(1);
  });
});

describe('reach, range, flanking', () => {
  const sword = { weapon: getWeapon('longsword') };
  const glaive = { weapon: getWeapon('glaive') };
  const bow = { weapon: getWeapon('shortbow') };
  const dagger = { weapon: getWeapon('dagger') };

  it('weapons: melee reach, reach weapons, ranges in squares, thrown weapons', () => {
    expect(optionRange(sword)).toEqual({ reach: 1, normal: 0, long: 0 });
    expect(optionRange(glaive).reach).toBe(2);
    expect(optionRange(bow)).toEqual({ reach: 0, normal: 16, long: 64 });
    expect(optionRange(dagger)).toEqual({ reach: 1, normal: 4, long: 12 });
    expect(optionRange({ weapon: null })).toEqual({ reach: 1, normal: 0, long: 0 });
  });

  it('melee needs to be adjacent (diagonals too); a reach weapon gets 2 squares', () => {
    const map = board({ a: [3, 3, 'hero'], e: [4, 4, 'enemy'], far: [3, 5, 'enemy'] });
    expect(attackGeometry(map, 'a', 'e', optionRange(sword)).ok).toBe(true);
    const out = attackGeometry(map, 'a', 'far', optionRange(sword));
    expect(out.ok).toBe(false);
    expect(out.error).toContain('fuera de tu alcance');
    expect(attackGeometry(map, 'a', 'far', optionRange(glaive)).ok).toBe(true);
  });

  it('ranged: Disadvantage at long range and with a hostile at your side (not an incapacitated one)', () => {
    const map = board({ a: [0, 7, 'hero'], e: [0, 0, 'enemy'] }, [], 12);
    const near = attackGeometry(map, 'a', 'e', { reach: 0, normal: 4, long: 12 });
    expect(near.disadvantage).toEqual(['a largo alcance']);
    expect(attackGeometry(map, 'a', 'e', { reach: 0, normal: 4, long: 6 }).ok).toBe(false);
    const close = board({ a: [3, 3, 'hero'], e: [3, 0, 'enemy'], g: [4, 3, 'enemy'] });
    expect(attackGeometry(close, 'a', 'e', optionRange(bow)).disadvantage).toEqual(['enemigo al lado']);
    expect(attackGeometry(close, 'a', 'e', optionRange(bow), u => u !== 'g').disadvantage).toEqual([]);
    expect(adjacentHostiles(close, 'a')).toEqual(['g']);
  });

  it('a thrown dagger attacks in melee next to the target and is thrown from further away', () => {
    const map = board({ a: [3, 3, 'hero'], e: [3, 4, 'enemy'], far: [3, 6, 'enemy'] });
    expect(attackGeometry(map, 'a', 'e', optionRange(dagger)).ranged).toBe(false);
    expect(attackGeometry(map, 'a', 'far', optionRange(dagger)).ranged).toBe(true);
  });

  it('flanking: an ally right opposite gives Advantage in melee', () => {
    const map = board({ a: [2, 3, 'hero'], b: [4, 3, 'hero'], e: [3, 3, 'enemy'], c: [2, 2, 'hero'] });
    expect(flankingAlly(map, 'a', 'e')).toBe('b');
    expect(attackGeometry(map, 'a', 'e', optionRange(sword)).advantage).toEqual(['flanqueo']);
    // Not opposite: no flanking; an ally who can't act doesn't count
    expect(flankingAlly(map, 'c', 'e')).toBeNull();
    expect(flankingAlly(map, 'a', 'e', u => u !== 'b')).toBeNull();
    // Diagonal flanking works too
    const diag = board({ a: [2, 2, 'hero'], b: [4, 4, 'hero'], e: [3, 3, 'enemy'] });
    expect(flankingAlly(diag, 'a', 'e')).toBe('b');
  });

  it('monsters: reach 2 for Huge creatures and reach weapons, ranges by weapon, abilities with a save', () => {
    const ogre = getMonster('ogre');
    expect(monsterReach(ogre)).toBe(1);
    const huge = { ...ogre, size: 'Enorme' };
    expect(monsterReach(huge)).toBe(2);
    expect(monsterActionRange(ogre, { kind: 'melee', name: 'Guja Infernal' }).reach).toBe(2);
    expect(monsterActionRange(ogre, { kind: 'ranged', name: 'Arco Largo' })).toEqual({ reach: 0, normal: 30, long: 120 });
    expect(monsterActionRange(ogre, { kind: 'ranged', name: 'Jabalina' })).toEqual({ reach: 0, normal: 6, long: 24 });
    expect(monsterActionRange(ogre, { kind: 'save', name: 'Aliento' }).long).toBe(6);
  });
});

describe('phase 2: size, difficult terrain, cover, edges', () => {
  const sized = (tokens, obstacles = [], size = 8, difficult = []) => {
    const map = board({}, obstacles, size);
    map.difficult = difficult.map(([x, y]) => ({ x, y, kind: 'mud' }));
    map.tokens = Object.fromEntries(Object.entries(tokens).map(([uid, [x, y, side, n]]) => [uid, { x, y, side, ...(n > 1 ? { size: n } : {}) }]));
    return map;
  };

  it('a big creature fills several squares: distance, adjacency and the squares it covers', () => {
    expect(squaresForSize('Grande')).toBe(2);
    expect(squaresForSize('Enorme')).toBe(3);
    expect(squaresForSize('Gargantuesco')).toBe(4);
    expect(squaresForSize('Mediano')).toBe(1);
    const map = sized({ ogre: [2, 2, 'enemy', 2], a: [4, 3, 'hero'], b: [6, 3, 'hero'] });
    expect(positionOf(map, 'ogre')).toEqual({ x: 2, y: 2, size: 2 });
    expect(distance(positionOf(map, 'ogre'), positionOf(map, 'a'))).toBe(1);
    expect(distance(positionOf(map, 'ogre'), positionOf(map, 'b'))).toBe(3);
    expect(tokenAt(map, { x: 3, y: 3 })).toBe('ogre');
    expect(footprint(positionOf(map, 'ogre'))).toHaveLength(4);
    expect(adjacentHostiles(map, 'a')).toEqual(['ogre']);
  });

  it('a big creature needs room: it does not fit through a one-square gap', () => {
    // A wall across row 3 with a single gap at x = 3
    const wall = [0, 1, 2, 4, 5, 6, 7].map(x => [x, 3]);
    const map = sized({ ogre: [2, 0, 'enemy', 2], a: [3, 1, 'hero'] }, wall);
    const big = movementOptions(map, 'ogre', { steps: 8 });
    expect([...big.values()].some(o => o.cell.y > 3)).toBe(false);
    const small = movementOptions(map, 'a', { steps: 8 });
    expect(small.has('3,6')).toBe(true);
    // Its options carry its size
    expect(big.get('0,0').cell).toEqual({ x: 0, y: 0, size: 2 });
  });

  it('difficult terrain costs twice the movement, also for the distance field', () => {
    const map = sized({ a: [0, 0, 'hero'] }, [], 8, [[1, 0], [2, 0]]);
    const opts = movementOptions(map, 'a', { steps: 4 });
    expect(opts.get('1,0').steps).toBe(2);
    // Going round the mud is cheaper than through it
    expect(opts.get('3,0').steps).toBe(3);
    expect(pathCost(map, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }])).toBe(4);
    const field = distanceField(map, c => c.x === 0 && c.y === 0);
    expect(field.at({ x: 1, y: 0 })).toBe(1);
    expect(field.at({ x: 2, y: 1 })).toBe(2);
  });

  it('boards get difficult terrain from the place, never on an obstacle; old boards load without it', () => {
    const map = createBattleMap({ heroUids: ['a'], enemyUids: ['e'], terrain: 'cave', seed: 4 });
    expect(map.v).toBe(2);
    expect(map.difficult.length).toBeGreaterThan(0);
    map.difficult.forEach(d => expect(['rubble', 'water']).toContain(d.kind));
    const rocks = new Set(map.obstacles.map(cellKey));
    expect(map.difficult.some(d => rocks.has(cellKey(d)))).toBe(false);
    expect(Object.keys(DIFFICULT)).toEqual(expect.arrayContaining(['mud', 'rubble', 'undergrowth']));
    const old = normalizeBattleMap(board({ a: [1, 7, 'hero'] }), { heroUids: ['a'] });
    expect(old.difficult).toEqual([]);
  });

  it('places big creatures with room for all their squares', () => {
    const map = createBattleMap({ heroUids: ['a', 'b'], enemyUids: ['troll', 'g'], terrain: 'forest', seed: 3, sizes: { troll: 2 } });
    const t = map.tokens.troll;
    expect(t.size).toBe(2);
    const rocks = new Set(map.obstacles.map(cellKey));
    footprint(positionOf(map, 'troll')).forEach(c => {
      expect(rocks.has(cellKey(c))).toBe(false);
      expect(tokenAt(map, c)).toBe('troll');
    });
    const kept = normalizeBattleMap(map, { heroUids: ['a', 'b'], enemyUids: ['troll', 'g'], sizes: { troll: 2 } });
    expect(kept.tokens.troll).toEqual(t);
  });

  it('cover: tall obstacles block lines (half, three-quarters, total), low ones give half at most', () => {
    // A wall right between them: total cover
    const wall = sized({ a: [0, 3, 'hero'], e: [4, 3, 'enemy'] }, [[2, 2], [2, 3], [2, 4]]);
    expect(coverOf(wall, 'a', 'e')).toBe('total');
    const blocked = attackGeometry(wall, 'a', 'e', { reach: 0, normal: 16, long: 64 });
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toContain('cobertura total');
    // One rock next to the target, on the way: some lines blocked
    const rock = sized({ a: [0, 3, 'hero'], e: [4, 3, 'enemy'] }, [[3, 3]]);
    expect(['half', 'threeQuarters']).toContain(coverOf(rock, 'a', 'e'));
    const geo = attackGeometry(rock, 'a', 'e', { reach: 0, normal: 16, long: 64 });
    expect(geo.ok).toBe(true);
    expect(geo.cover).toBe(coverOf(rock, 'a', 'e'));
    // A rock off the line: nothing
    expect(coverOf(sized({ a: [0, 3, 'hero'], e: [4, 3, 'enemy'] }, [[2, 6]]), 'a', 'e')).toBeNull();
    // A table (low): half cover, never more
    const table = sized({ a: [0, 3, 'hero'], e: [4, 3, 'enemy'] }, [[2, 2], [2, 3], [2, 4]]);
    table.obstacles = table.obstacles.map(o => ({ ...o, kind: 'table' }));
    expect(OBSTACLES.table.low).toBe(true);
    expect(coverOf(table, 'a', 'e')).toBe('half');
    // Creatures in between never give cover
    expect(coverOf(sized({ a: [0, 3, 'hero'], b: [2, 3, 'hero'], e: [4, 3, 'enemy'] }), 'a', 'e')).toBeNull();
    expect(coverBonus('half')).toBe(2);
    expect(coverBonus('threeQuarters')).toBe(5);
  });

  it('flanking a big creature: both next to it, on opposite sides', () => {
    const map = sized({ ogre: [3, 3, 'enemy', 2], a: [2, 3, 'hero'], b: [5, 4, 'hero'], c: [3, 2, 'hero'] });
    expect(flankingAlly(map, 'a', 'ogre')).toBe('b');
    expect(flankingAlly(map, 'c', 'ogre')).toBeNull();
  });

  it('monsters reach as far as their stat block says (Troll 3 m, Stone Giant 4,5 m)', () => {
    expect(monsterReach(getMonster('troll'))).toBe(2);
    expect(monsterReach(getMonster('stoneGiant'))).toBe(3);
    expect(monsterReach(getMonster('goblinWarrior'))).toBe(1);
    const chuul = getMonster('chuul');
    expect(monsterActionRange(chuul, chuul.actions.find(a => a.kind === 'melee')).reach).toBe(2);
  });

  it('edges: where a creature can leave the board', () => {
    const map = sized({ a: [0, 3, 'hero'], b: [3, 3, 'hero'], ogre: [6, 6, 'enemy', 2] });
    expect(onEdge(map, positionOf(map, 'a'))).toBe(true);
    expect(onEdge(map, positionOf(map, 'b'))).toBe(false);
    expect(onEdge(map, positionOf(map, 'ogre'))).toBe(true);
  });
});
