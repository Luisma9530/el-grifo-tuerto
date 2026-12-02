import { describe, it, expect } from 'vitest';
import {
  spellArea, areaCells, creaturesInArea, rangeCells, bestAreaAim, zoneCells, zonesOn, dangerCells, describeArea, needsAim
} from './battleAreas';
import { cellKey } from './battlemap';

/** An empty board: tokens { uid: [x, y, side, size?] }, rocks [[x, y]]. */
const board = (tokens, rocks = [], size = 12) => ({
  v: 2, size, terrain: 'open', difficult: [],
  obstacles: rocks.map(([x, y]) => ({ x, y, kind: 'rock' })),
  tokens: Object.fromEntries(Object.entries(tokens).map(([uid, [x, y, side, n]]) => [uid, { x, y, side, ...(n > 1 ? { size: n } : {}) }]))
});
const keys = cells => new Set(cells.map(cellKey));

describe('spell areas on the board', () => {
  it('knows the shapes of the SRD spells', () => {
    expect(spellArea('fireball')).toMatchObject({ shape: 'sphere', size: 6, range: 45 });
    expect(spellArea('burningHands')).toMatchObject({ shape: 'cone', size: 4.5 });
    expect(spellArea('fireBolt')).toBeNull();
    expect(describeArea(spellArea('fireball'))).toBe('esfera de 6 m');
    expect(needsAim(spellArea('spiritGuardians'))).toBe(false);
  });

  it('a sphere: a round area around the chosen square, within range and in sight', () => {
    const map = board({ me: [5, 11, 'hero'] });
    const ball = areaCells(map, spellArea('fireball'), { caster: { x: 5, y: 11 }, aim: { x: 5, y: 4 } });
    expect(ball.ok).toBe(true);
    const k = keys(ball.cells);
    expect(k.has('5,4')).toBe(true);
    expect(k.has('9,4')).toBe(true);   // 4 squares = 6 m
    expect(k.has('8,7')).toBe(true);
    expect(k.has('9,8')).toBe(false);  // the corner of the square is out: it is round
    // Sleep: 1,5 m around the point = 3×3
    expect(areaCells(map, spellArea('sleep'), { caster: { x: 5, y: 11 }, aim: { x: 5, y: 5 } }).cells).toHaveLength(9);
    // Too far (Sacred... Shatter: 18 m = 12 squares), and not through a wall
    const short = { shape: 'sphere', size: 3, range: 6 };
    const far = areaCells(map, short, { caster: { x: 5, y: 11 }, aim: { x: 5, y: 2 } });
    expect(far.ok).toBe(false);
    expect(far.error).toContain('fuera del alcance');
    const walled = board({ me: [5, 11, 'hero'] }, [[3, 8], [4, 8], [5, 8], [6, 8], [7, 8]]);
    expect(areaCells(walled, spellArea('fireball'), { caster: { x: 5, y: 11 }, aim: { x: 5, y: 6 } }).error).toContain('No ves');
    expect(rangeCells(map, short, { x: 5, y: 11 }).every(c => Math.max(Math.abs(c.x - 5), Math.abs(c.y - 11)) <= 4)).toBe(true);
    expect(rangeCells(map, spellArea('burningHands'), { x: 5, y: 11 })).toBeNull();
  });

  it('a cone and a line come out of the caster, never covering the caster', () => {
    const map = board({ me: [2, 5, 'hero'] });
    const cone = areaCells(map, spellArea('burningHands'), { caster: { x: 2, y: 5 }, aim: { x: 5, y: 5 } });
    const k = keys(cone.cells);
    expect(k.has('2,5')).toBe(false);
    expect(k.has('3,5')).toBe(true);
    expect(k.has('5,5')).toBe(true);
    expect(k.has('5,6')).toBe(true);
    expect(k.has('3,6')).toBe(false); // narrow next to the caster
    expect(k.has('6,5')).toBe(false); // 4,5 m long
    const line = areaCells(map, spellArea('lightningBolt'), { caster: { x: 2, y: 5 }, aim: { x: 3, y: 5 } });
    expect(line.cells.every(c => c.y === 5 && c.x > 2)).toBe(true);
    expect(line.cells).toHaveLength(9);
  });

  it('a cube that comes out of the caster sits next to it; an emanation surrounds it', () => {
    const map = board({ me: [5, 5, 'hero'] });
    const wave = areaCells(map, spellArea('thunderwave'), { caster: { x: 5, y: 5 }, aim: { x: 9, y: 5 } });
    expect(wave.cells).toHaveLength(9);
    expect(wave.cells.every(c => c.x >= 6 && c.x <= 8 && c.y >= 4 && c.y <= 6)).toBe(true);
    const guard = areaCells(map, spellArea('spiritGuardians'), { caster: { x: 5, y: 5 } });
    const k = keys(guard.cells);
    expect(k.has('5,5')).toBe(false);
    expect(k.has('8,5')).toBe(true);
    expect(k.has('9,5')).toBe(false);
  });

  it('obstacles: never part of the area, and they shelter what is behind them', () => {
    const map = board({ me: [0, 5, 'hero'], hid: [4, 5, 'enemy'], open: [3, 2, 'enemy'] }, [[3, 4], [3, 5], [3, 6]]);
    const ball = areaCells(map, spellArea('fireball'), { caster: { x: 0, y: 5 }, aim: { x: 2, y: 4 } });
    const k = keys(ball.cells);
    expect(k.has('3,5')).toBe(false);
    expect(k.has('4,5')).toBe(false);
    // The caster is inside its own ball of fire too
    expect(creaturesInArea(map, ball.cells, ball.origin).sort()).toEqual(['me', 'open']);
  });

  it('a big creature is caught when any of its squares is inside', () => {
    const map = board({ me: [5, 11, 'hero'], troll: [5, 5, 'enemy', 2] });
    const small = areaCells(map, spellArea('sleep'), { caster: { x: 5, y: 11 }, aim: { x: 7, y: 7 } });
    expect(creaturesInArea(map, small.cells, small.origin)).toEqual(['troll']);
  });

  it('the best aim: as many enemies as it can, minding the allies', () => {
    const map = board({ me: [5, 11, 'hero'], ally: [5, 6, 'hero'], a: [5, 4, 'enemy'], b: [6, 4, 'enemy'], c: [10, 2, 'enemy'] });
    const score = uids => (uids.includes('ally') || uids.includes('me') ? -Infinity : uids.length || -Infinity);
    const best = bestAreaAim(map, spellArea('shatter'), 'me', score);
    expect(best.uids.sort()).toEqual(['a', 'b']);
    expect(best.uids).not.toContain('ally');
  });
});

describe('lasting zones', () => {
  it('a zone on fixed squares, and one that follows its caster', () => {
    const map = board({ me: [5, 5, 'hero'], e: [6, 5, 'enemy'], f: [1, 1, 'enemy'] });
    const cloud = { id: 'z1', name: 'Nube Aniquiladora', casterUid: 'me', side: 'hero', cells: [[1, 1], [2, 1]], follows: false };
    const guard = { id: 'z2', spellId: 'spiritGuardians', name: 'Espíritus Guardianes', casterUid: 'me', side: 'hero', cells: [], follows: true, spares: 'allies' };
    expect(zoneCells(map, cloud)).toEqual([{ x: 1, y: 1 }, { x: 2, y: 1 }]);
    expect(keys(zoneCells(map, guard)).has('6,5')).toBe(true);
    expect(zonesOn(map, [cloud, guard], 'f').map(z => z.id)).toEqual(['z1']);
    expect(zonesOn(map, [cloud, guard], 'e').map(z => z.id)).toEqual(['z2']);
    expect(zonesOn(map, [cloud, guard], 'me')).toEqual([]);
    // Spirit Guardians spares the caster's side
    expect(dangerCells(map, [guard], 'hero').size).toBe(0);
    expect(dangerCells(map, [guard], 'enemy').has('6,5')).toBe(true);
  });
});
