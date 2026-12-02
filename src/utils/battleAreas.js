// Spell areas and lasting zones on the battle map (battlemap.js). Pure
// functions on plain data: encounter.js resolves them, the AIs (enemyTactics.js,
// simulatorAI.js) look for the best place to aim, and the combat view draws the
// template before the player confirms. Nothing here knows who casts: a human DM
// can reuse them for traps and hazards (phase 3).
//
// Shapes (data/spellAreas.js): on the grid every square is in or out, measured
// between square centres:
//  - sphere: squares whose centre is within the radius (+ half a square) of the
//    centre of the chosen square; it must be within range and in sight.
//  - cube: n×n squares (n = side / 1,5 m) centred on the chosen square; one
//    "coming out of the caster" (no range) sits right next to the caster, on
//    the side of the chosen square.
//  - cone: from the caster towards the chosen square, as wide as it is long
//    (half the distance on each side, + 0,4 squares), up to its length.
//  - line: from the caster towards the chosen square, squares whose centre is
//    within half a square of the line, up to its length.
//  - emanation: squares around the caster within the radius; never the caster.
// Obstacle squares are never part of an area, and squares with total cover
// from the point of origin (the centre for a sphere or a cube on a point, the
// caster otherwise) are left out: the area doesn't go round walls.
//
// A lasting zone (`persist`, encounter.zones) hurts a creature that enters it
// for the first time on a turn or ends its turn there, once per turn at most
// (encounter.js keeps who it already hurt in `encounter.zoneHits`):
//   { id, spellId, name, casterUid, side: 'hero'|'enemy', cells: [[x, y]], follows: boolean,
//     save, dc, damage: '3d8', type, half, onFail: specs, spares: 'allies'|null, token, untilRound }
//   follows: the zone moves with the caster (an emanation); cells are then worked out each time.

import { SPELL_AREAS, SHAPE_NAMES } from '../data/spellAreas';
import {
  footprint, extentOf, positionOf, inBounds, obstacleAt, coverBetween, squaresOf, distance, cellKey, SQUARE_M
} from './battlemap';

/** The area of a spell on the board, or null (a single-target spell). */
export const spellArea = spellId => SPELL_AREAS[spellId] || null;
/** The area comes out of the caster: no point to choose within a range. */
export const fromCaster = area => !area?.range;
/** The player has to pick a square (all but an emanation). */
export const needsAim = area => Boolean(area) && area.shape !== 'emanation';
/** Range of an area in squares (Infinity for one that comes out of the caster). */
export const areaRange = area => (area?.range ? Math.max(1, squaresOf(area.range)) : 0);

const metres = m => `${String(m).replace('.', ',')} m`;
/** "esfera de 6 m", "cono de 4,5 m"... */
export const describeArea = area => (area ? `${SHAPE_NAMES[area.shape]} de ${metres(area.size)}` : '');

const centreOf = c => ({ x: c.x + (extentOf(c) - 1) / 2, y: c.y + (extentOf(c) - 1) / 2 });

/** Squares of an area before obstacles (in bounds, never the caster for self shapes). */
function shapeCells(map, area, caster, aim) {
  const size = map.size;
  const cells = [];
  const casterKeys = new Set(caster ? footprint(caster).map(cellKey) : []);
  const push = (x, y) => { if (x >= 0 && y >= 0 && x < size && y < size) cells.push({ x, y }); };
  const n = Math.max(1, squaresOf(area.size));
  if (area.shape === 'sphere') {
    const r = n + 0.5;
    for (let y = aim.y - n; y <= aim.y + n; y++) for (let x = aim.x - n; x <= aim.x + n; x++) {
      if (Math.hypot(x - aim.x, y - aim.y) <= r + 1e-9) push(x, y);
    }
    return cells;
  }
  if (area.shape === 'cube') {
    let x0;
    let y0;
    if (fromCaster(area)) {
      // Right next to the caster, on the side of the chosen square
      const c = centreOf(caster);
      const k = extentOf(caster);
      const side = (v, lo) => (v > lo + k - 1 ? lo + k : v < lo ? lo - n : lo + Math.floor((k - n) / 2));
      x0 = side(aim.x, caster.x);
      y0 = side(aim.y, caster.y);
      if (aim.x === Math.round(c.x) && aim.y === Math.round(c.y)) return [];
    } else {
      x0 = aim.x - Math.floor((n - 1) / 2);
      y0 = aim.y - Math.floor((n - 1) / 2);
    }
    for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) if (!casterKeys.has(`${x},${y}`)) push(x, y);
    return cells;
  }
  if (area.shape === 'emanation') {
    const r = n + 0.5;
    for (let y = caster.y - n; y < caster.y + extentOf(caster) + n; y++) {
      for (let x = caster.x - n; x < caster.x + extentOf(caster) + n; x++) {
        if (casterKeys.has(`${x},${y}`)) continue;
        const dx = Math.max(0, caster.x - x, x - (caster.x + extentOf(caster) - 1));
        const dy = Math.max(0, caster.y - y, y - (caster.y + extentOf(caster) - 1));
        if (Math.hypot(dx, dy) <= r + 1e-9) push(x, y);
      }
    }
    return cells;
  }
  // Cone and line: from the caster towards the chosen square
  const o = centreOf(caster);
  const dx = aim.x - o.x;
  const dy = aim.y - o.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return [];
  const ux = dx / len;
  const uy = dy / len;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (casterKeys.has(`${x},${y}`) || distance(caster, { x, y }) > n) continue;
      const vx = x - o.x;
      const vy = y - o.y;
      const along = vx * ux + vy * uy;
      if (along <= 0) continue;
      const perp = Math.abs(vx * uy - vy * ux);
      if (area.shape === 'line' ? perp <= 0.5 + 1e-9 : perp <= along / 2 + 0.4) cells.push({ x, y });
    }
  }
  return cells;
}

/**
 * The squares an area covers when `caster` aims it at `aim`.
 * @param area  from spellArea()
 * @param {{ caster: {x,y,size?}, aim?: {x,y}, sight?: 'all'|'none' }} where
 *   sight 'all' leaves out the squares with total cover from the origin (the
 *   board shows them); 'none' skips that work (creaturesInArea checks it per creature)
 * @returns {{ ok: false, error } | { ok: true, cells: {x,y}[], origin: {x,y,size?} }}
 */
export function areaCells(map, area, { caster, aim = null, sight = 'all' } = {}) {
  if (!map || !area || !caster) return { ok: false, error: 'Este conjuro no tiene área en el tablero.' };
  const target = area.shape === 'emanation' ? caster : aim;
  if (!target || !inBounds(map, target)) return { ok: false, error: 'Elige en el tablero dónde lanzarlo.' };
  if (!fromCaster(area)) {
    const range = areaRange(area);
    const d = distance(caster, target);
    if (d > range) return { ok: false, error: `Ese punto está fuera del alcance del conjuro (${metres(area.range)}).` };
    if (obstacleAt(map, target)) return { ok: false, error: 'Elige una casilla libre de obstáculos.' };
    if (coverBetween(map, caster, target) === 'total') return { ok: false, error: 'No ves ese punto: los obstáculos lo tapan del todo.' };
  }
  const origin = fromCaster(area) ? caster : { x: target.x, y: target.y };
  let cells = shapeCells(map, area, caster, target).filter(c => !obstacleAt(map, c));
  if (sight === 'all') cells = cells.filter(c => coverBetween(map, origin, c) !== 'total');
  if (!cells.length) return { ok: false, error: 'Así el área no cubre ninguna casilla: apunta hacia otro lado.' };
  return { ok: true, cells, origin };
}

/**
 * Creatures caught in the squares of an area: any of their squares inside and
 * no total cover from the origin.
 * @returns {string[]} uids
 */
export function creaturesInArea(map, cells, origin, { exclude = [] } = {}) {
  const keys = new Set(cells.map(cellKey));
  return Object.entries(map?.tokens || {})
    .filter(([uid, t]) => !exclude.includes(uid) && footprint(t).some(c => keys.has(cellKey(c))))
    .filter(([uid]) => coverBetween(map, origin, positionOf(map, uid)) !== 'total')
    .map(([uid]) => uid);
}

/** The squares within range of a spell for the caster (to draw it), or null when it comes out of the caster. */
export function rangeCells(map, area, caster) {
  if (!map || !area || fromCaster(area) || !caster) return null;
  const range = areaRange(area);
  const cells = [];
  for (let y = 0; y < map.size; y++) for (let x = 0; x < map.size; x++) if (distance(caster, { x, y }) <= range) cells.push({ x, y });
  return cells;
}

/**
 * The squares worth trying as aims: those from which the area can reach a
 * creature (near one for a sphere or a cube on a point; for shapes that come
 * out of the caster, the squares of every creature and around the caster).
 */
function candidateAims(map, area, caster) {
  if (area.shape === 'emanation') return [{ x: caster.x, y: caster.y }];
  const tokens = Object.values(map.tokens || {});
  const seen = new Set();
  const list = [];
  const add = c => {
    const k = cellKey(c);
    if (!seen.has(k) && inBounds(map, c)) { seen.add(k); list.push({ x: c.x, y: c.y }); }
  };
  if (fromCaster(area)) {
    tokens.forEach(t => footprint(t).forEach(add));
    for (let dy = -1; dy <= extentOf(caster); dy++) for (let dx = -1; dx <= extentOf(caster); dx++) add({ x: caster.x + dx, y: caster.y + dy });
    return list.filter(c => distance(caster, c) >= 1);
  }
  const range = areaRange(area);
  const reach = Math.max(1, squaresOf(area.size));
  tokens.forEach(t => {
    for (let y = t.y - reach; y < t.y + extentOf(t) + reach; y++) {
      for (let x = t.x - reach; x < t.x + extentOf(t) + reach; x++) if (distance(caster, { x, y }) <= range) add({ x, y });
    }
  });
  return list;
}

/**
 * The best place to aim an area for `casterUid`: the aim with the highest
 * `score(uids)` (uids: the creatures it would catch, see creaturesInArea).
 * @returns {{ aim, cells, origin, uids, score } | null}  null if no aim scores above -Infinity
 */
export function bestAreaAim(map, area, casterUid, score, { exclude = [] } = {}) {
  const caster = positionOf(map, casterUid);
  if (!map || !area || !caster) return null;
  let best = null;
  const seen = new Set();
  for (const aim of candidateAims(map, area, caster)) {
    const res = areaCells(map, area, { caster, aim, sight: 'none' });
    if (!res.ok) continue;
    const uids = creaturesInArea(map, res.cells, res.origin, { exclude });
    const key = uids.slice().sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    const value = score(uids);
    if (value > -Infinity && (!best || value > best.score)) best = { aim, cells: res.cells, origin: res.origin, uids, score: value };
  }
  return best;
}

// ---------------------------------------------------------------------------
// Lasting zones
// ---------------------------------------------------------------------------

/** The squares of a zone now (a zone that follows its caster moves with it). */
export function zoneCells(map, zone) {
  if (!zone) return [];
  if (zone.follows) {
    const caster = positionOf(map, zone.casterUid);
    if (!caster) return [];
    const res = areaCells(map, SPELL_AREAS[zone.spellId] || { shape: 'emanation', size: zone.size || SQUARE_M }, { caster });
    return res.ok ? res.cells : [];
  }
  return (zone.cells || []).map(([x, y]) => ({ x, y }));
}

/**
 * Zones that catch the creature `uid` where it stands, or at `spot` ({ x, y, size? },
 * where it is stepping); its side is spared when the zone says so.
 */
export function zonesOn(map, zones, uid, spot = null) {
  const at = spot || positionOf(map, uid);
  if (!map?.tokens?.[uid]) return [];
  if (!at) return [];
  const mine = new Set(footprint(at).map(cellKey));
  const side = map.tokens[uid].side;
  return (zones || [])
    .filter(z => !(z.spares === 'allies' && z.side === side))
    .filter(z => zoneCells(map, z).some(c => mine.has(cellKey(c))));
}

/** Squares to avoid for a creature of `side` (cell keys of the zones that would hurt it). */
export function dangerCells(map, zones, side) {
  const keys = new Set();
  (zones || []).filter(z => !(z.spares === 'allies' && z.side === side))
    .forEach(z => zoneCells(map, z).forEach(c => keys.add(cellKey(c))));
  return keys;
}
