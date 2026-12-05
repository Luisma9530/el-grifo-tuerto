// The tactical battle map of a fight: a small board of squares (1,5 m = 5 ft
// each) with obstacles and difficult terrain from the place, and where every
// creature stands. Pure functions on plain data (saved with the encounter);
// encounter.js applies the rules, battleAreas.js draws spell areas and zones,
// and enemyTactics.js / simulatorAI.js plan moves with these helpers. Nothing
// here knows who plays: a human DM can reuse every function (phase 3).
//
// Rules (D&D 2024, as the game uses them):
//  - Size: a creature fills 1 square (Tiny to Medium), 2×2 (Large), 3×3 (Huge)
//    or 4×4 (Gargantuan). Its token stands on its top-left square (`size` on the
//    token when bigger than 1). Distance is between the closest squares of the
//    two creatures, counting diagonals as one (5 ft), so "adjacent" includes
//    the diagonals and a big creature is adjacent to all the squares around it.
//  - Movement: speed in metres / 1,5 = squares per turn (half after standing up
//    from prone). Obstacles block; a creature may pass through its allies'
//    squares but never stop on them, and never through a hostile one. No
//    squeezing diagonally between two obstacles. Dash doubles the movement of
//    the turn. Difficult terrain (mud, rubble, undergrowth...) costs 2 squares
//    of movement per square (a big creature: when any of its squares is on it).
//  - Leaving the board: a hero on an edge square with movement left can leave
//    the fight (encounter.js); the usual opportunity attacks apply.
//  - Melee reach: 1 square, 2 with a reach weapon (Glaive, Halberd, Pike, Whip...).
//    Monsters use the reach of their stat block (`reach` on the action, in
//    squares: 10 ft = 2); without it, 2 for Huge and Gargantuan creatures and
//    for weapons with reach in their name.
//  - Ranged attacks: normal range, and up to the long range with Disadvantage;
//    Disadvantage too when a hostile creature that can act is adjacent to the
//    shooter. A thrown weapon attacks in melee when the target is in reach and is
//    thrown otherwise.
//  - Cover (only obstacles give it, never creatures): from the corner of the
//    attacker's square that sees best, lines to the four corners of the
//    target's square (the best pair of squares for big creatures). Lines through
//    a tall obstacle (tree, rock, wall, pillar...), or along the seam between two, are blocked: 1-2 blocked =
//    half cover (+2 AC and Dexterity saves), 3 = three-quarters (+5), all 4 =
//    total cover (it can't be targeted). A low obstacle (table, barrel, bush,
//    crate...) in the way gives half cover at most.
//  - Opportunity attack: leaving the reach of a hostile creature that still has
//    its Reaction (one per round, regained at the start of its turn) lets it
//    make one melee attack. Disengage avoids it for the rest of the turn.
//  - Flanking (the optional 2024 rule, on): a melee attacker has Advantage when
//    an ally that can act stands on the opposite side of the target (for a 1×1
//    target, the square right opposite).
//
// Data (encounter.map):
//   { v: 2, size, terrain, obstacles: [{ x, y, kind }], difficult: [{ x, y, kind }],
//     tokens: { [uid]: { x, y, side: 'hero'|'enemy', size? } } }
//   x: column 0..size-1 (left to right); y: row 0..size-1 (enemies start at the top, heroes at the bottom).
//   v 1 boards (no difficult terrain) load as they are.

export const MAP_SIZE = 12;
/** One square: 1,5 metres (5 feet). */
export const SQUARE_M = 1.5;
/** Rows the surprising side starts closer to the other one. */
export const SURPRISE_SHIFT = 3;

export const TERRAINS = {
  forest: { name: 'Bosque', kinds: ['tree', 'tree', 'tree', 'bush', 'rock'], difficult: ['undergrowth', 'undergrowth', 'mud'] },
  dungeon: { name: 'Mazmorra', kinds: ['wall', 'pillar'], difficult: ['rubble'] },
  cave: { name: 'Caverna', kinds: ['rock', 'rock', 'stalagmite'], difficult: ['rubble', 'rubble', 'water'] },
  tavern: { name: 'Taberna', kinds: ['table', 'table', 'barrel', 'bar'], difficult: ['debris'] },
  town: { name: 'Ciudad', kinds: ['crate', 'barrel', 'cart', 'well'], difficult: ['mud', 'debris'] },
  open: { name: 'Campo abierto', kinds: ['rock', 'bush'], difficult: ['mud', 'undergrowth'] }
};

/** How each obstacle looks on the board; `low` ones give half cover at most and never block the view. */
export const OBSTACLES = {
  tree: { name: 'Árbol', icon: '🌲' },
  bush: { name: 'Matorral espeso', icon: '🌿', low: true },
  rock: { name: 'Roca', icon: '⛰️' },
  stalagmite: { name: 'Estalagmita', icon: '🗻' },
  wall: { name: 'Muro', icon: '🧱' },
  pillar: { name: 'Columna', icon: '🏛️' },
  table: { name: 'Mesa', icon: '🪑', low: true },
  barrel: { name: 'Barril', icon: '🛢️', low: true },
  bar: { name: 'Barra', icon: '🍺', low: true },
  crate: { name: 'Cajas', icon: '📦', low: true },
  cart: { name: 'Carro', icon: '🛒', low: true },
  well: { name: 'Pozo', icon: '⛲', low: true }
};

/** Difficult terrain: moving onto it costs twice the movement. */
export const DIFFICULT = {
  mud: { name: 'Barro', icon: '🟤' },
  rubble: { name: 'Escombros', icon: '🪨' },
  undergrowth: { name: 'Maleza', icon: '🌾' },
  water: { name: 'Agua poco profunda', icon: '💧' },
  debris: { name: 'Astillas y muebles volcados', icon: '🪵' }
};

/** Cover from obstacles: what it adds to AC and Dexterity saving throws. */
export const COVER = {
  half: { name: 'media cobertura', bonus: 2 },
  threeQuarters: { name: 'cobertura de tres cuartos', bonus: 5 },
  total: { name: 'cobertura total', bonus: null }
};
export const coverBonus = cover => COVER[cover]?.bonus || 0;

/** Squares a side of a creature fills, by its size. */
export const SIZE_SQUARES = { Diminuto: 1, Pequeño: 1, Mediano: 1, Grande: 2, Enorme: 3, Gargantuesco: 4 };
export const squaresForSize = size => SIZE_SQUARES[size] || 1;

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

/** A seeded random number generator (mulberry32): the same seed, the same board. */
export function seededRng(seed) {
  let a = (Number(seed) >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A number from a text (to seed a board from the creatures of a fight). */
export function hashSeed(text) {
  let h = 2166136261;
  for (const ch of String(text)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Squares on a side of a position ({ x, y, size? }). */
export const extentOf = c => (c && c.size > 1 ? Math.floor(c.size) : 1);

/**
 * Squares between two creatures or cells: between their closest squares,
 * diagonals counting as one. A position may carry `size` (a big creature).
 */
export const distance = (a, b) => {
  if (!a || !b) return Infinity;
  if (!(a.size > 1) && !(b.size > 1)) return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const dx = Math.max(0, b.x - (a.x + extentOf(a) - 1), a.x - (b.x + extentOf(b) - 1));
  const dy = Math.max(0, b.y - (a.y + extentOf(a) - 1), a.y - (b.y + extentOf(b) - 1));
  return Math.max(dx, dy);
};
export const cellKey = c => `${c.x},${c.y}`;
export const sameCell = (a, b) => Boolean(a && b) && a.x === b.x && a.y === b.y;
export const squaresOf = metres => Math.max(0, Math.floor((Number(metres) || 0) / SQUARE_M + 1e-9));
export const inBounds = (map, c) => Boolean(c) && Number.isInteger(c.x) && Number.isInteger(c.y) && c.x >= 0 && c.y >= 0 && c.x < map.size && c.y < map.size;

/** Every square a position fills. */
export function footprint(c) {
  const n = extentOf(c);
  const cells = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) cells.push({ x: c.x + i, y: c.y + j });
  return cells;
}

const withSize = (x, y, n) => (n > 1 ? { x, y, size: n } : { x, y });

/** Where a creature stands ({ x, y, size? }: its top-left square), or null. */
export const positionOf = (map, uid) => {
  const t = map?.tokens?.[uid];
  return t ? withSize(t.x, t.y, extentOf(t)) : null;
};
export const sideOf = (map, uid) => map?.tokens?.[uid]?.side || null;
const covers = (t, c) => c.x >= t.x && c.y >= t.y && c.x < t.x + extentOf(t) && c.y < t.y + extentOf(t);
export const obstacleAt = (map, c) => (map?.obstacles || []).find(o => o.x === c.x && o.y === c.y) || null;
export const difficultAt = (map, c) => (map?.difficult || []).find(d => d.x === c.x && d.y === c.y) || null;
/** The creature on a square (any of the squares of a big one), or null. */
export const tokenAt = (map, c) => Object.entries(map?.tokens || {}).find(([, t]) => covers(t, c))?.[0] || null;
/** Every square of `c` (with its size) is on the board, with no obstacle and no creature (but `exceptUid`). */
export const isFree = (map, c, exceptUid = null) => footprint(c).every(f => inBounds(map, f) && !obstacleAt(map, f)
  && Object.entries(map?.tokens || {}).every(([u, t]) => u === exceptUid || !covers(t, f)));
/** A position touches the edge of the board (where a creature can leave it). */
export const onEdge = (map, c) => Boolean(c) && (c.x === 0 || c.y === 0 || c.x + extentOf(c) >= map.size || c.y + extentOf(c) >= map.size);

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

// Inside this file cells are also numbered (y * size + x) to keep the searches fast
const indexOf = (map, c) => c.y * map.size + c.x;
const obstacleKeys = map => new Set((map.obstacles || []).map(o => indexOf(map, o)));
const difficultKeys = map => new Set((map.difficult || []).map(d => indexOf(map, d)));

/** A creature `n` squares wide fits with its top-left square on (x, y). */
function fits(map, x, y, n, blocked) {
  if (x < 0 || y < 0 || x + n > map.size || y + n > map.size) return false;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (blocked.has((y + j) * map.size + x + i)) return false;
  return true;
}

/** Neighbours a creature `n` squares wide can step to from `c` (no diagonal squeeze between two obstacles). */
function steps(map, c, blocked, n = 1) {
  const list = [];
  for (const [dx, dy] of DIRS) {
    const x = c.x + dx;
    const y = c.y + dy;
    if (!fits(map, x, y, n, blocked)) continue;
    if (dx && dy && !fits(map, x, c.y, n, blocked) && !fits(map, c.x, y, n, blocked)) continue;
    list.push({ x, y });
  }
  return list;
}

/** Movement it costs to step onto `c` (2 when any of its squares is difficult terrain). */
function enterCost(map, c, n, rough) {
  if (!rough.size) return 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (rough.has((c.y + j) * map.size + c.x + i)) return 2;
  return 1;
}

// ---------------------------------------------------------------------------
// Cover
// ---------------------------------------------------------------------------

/** Whether the segment (x1,y1)-(x2,y2) goes through the inside of the square at (ox, oy). */
function crossesSquare(x1, y1, x2, y2, ox, oy) {
  const e = 0.001;
  const lo = [ox + e, oy + e];
  const hi = [ox + 1 - e, oy + 1 - e];
  const p = [x1, y1];
  const d = [x2 - x1, y2 - y1];
  let t0 = 0;
  let t1 = 1;
  for (let k = 0; k < 2; k++) {
    if (Math.abs(d[k]) < 1e-12) {
      if (p[k] < lo[k] || p[k] > hi[k]) return false;
    } else {
      let a = (lo[k] - p[k]) / d[k];
      let b = (hi[k] - p[k]) / d[k];
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, b);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/**
 * Whether a straight line along a grid line runs between two tall obstacles
 * (the seam of a wall): blocked, as if it went through them. Along the outer
 * side of a single obstacle it isn't.
 */
function alongSeam(x1, y1, x2, y2, tall) {
  if (x1 === x2) {
    for (let y = Math.min(y1, y2); y < Math.max(y1, y2); y++) if (tall.has(`${x1 - 1},${y}`) && tall.has(`${x1},${y}`)) return true;
  } else if (y1 === y2) {
    for (let x = Math.min(x1, x2); x < Math.max(x1, x2); x++) if (tall.has(`${x},${y1 - 1}`) && tall.has(`${x},${y1}`)) return true;
  }
  return false;
}

const CORNERS = [[0, 0], [1, 0], [0, 1], [1, 1]];
const COVER_RANK = [null, 'half', 'threeQuarters', 'total'];

/** Cover between two single squares (see the top of the file): rank 0 none .. 3 total. */
function squareCover(obstacles, a, t) {
  if (a.x === t.x && a.y === t.y) return 0;
  const minX = Math.min(a.x, t.x) - 1;
  const maxX = Math.max(a.x, t.x) + 1;
  const minY = Math.min(a.y, t.y) - 1;
  const maxY = Math.max(a.y, t.y) + 1;
  const near = obstacles.filter(o => o.x >= minX && o.x <= maxX && o.y >= minY && o.y <= maxY);
  if (!near.length) return 0;
  const tall = new Set(near.filter(o => !OBSTACLES[o.kind]?.low).map(cellKey));
  let best = 3;
  for (const [cx, cy] of CORNERS) {
    const x1 = a.x + cx;
    const y1 = a.y + cy;
    let blocked = 0;
    let low = false;
    for (const [tx, ty] of CORNERS) {
      const x2 = t.x + tx;
      const y2 = t.y + ty;
      let line = tall.size > 1 && alongSeam(x1, y1, x2, y2, tall);
      for (const o of line ? [] : near) {
        if (!crossesSquare(x1, y1, x2, y2, o.x, o.y)) continue;
        if (OBSTACLES[o.kind]?.low) low = true;
        else { line = true; break; }
      }
      if (line) blocked++;
    }
    const rank = blocked === 4 ? 3 : blocked === 3 ? 2 : blocked > 0 || low ? 1 : 0;
    best = Math.min(best, rank);
    if (!best) break;
  }
  return best;
}

/**
 * Cover that obstacles give a creature at `to` against one at `from` (positions
 * with their size): null, 'half', 'threeQuarters' or 'total'. Creatures in
 * between never give cover.
 */
// Obstacles never change during a fight: the answers are kept per obstacle list
const coverCache = new WeakMap();

export function coverBetween(map, from, to) {
  if (!map || !from || !to) return null;
  const obstacles = map.obstacles || [];
  if (!obstacles.length) return null;
  const fn = extentOf(from);
  const tn = extentOf(to);
  // Nothing between them: no cover
  const minX = Math.min(from.x, to.x);
  const maxX = Math.max(from.x + fn, to.x + tn) - 1;
  const minY = Math.min(from.y, to.y);
  const maxY = Math.max(from.y + fn, to.y + tn) - 1;
  if (!obstacles.some(o => o.x >= minX && o.x <= maxX && o.y >= minY && o.y <= maxY)) return null;
  let cache = coverCache.get(obstacles);
  if (!cache) { cache = new Map(); coverCache.set(obstacles, cache); }
  const key = ((((from.y * 64 + from.x) * 8 + fn) * 4096) + (to.y * 64 + to.x)) * 8 + tn;
  const known = cache.get(key);
  if (known !== undefined) return known;
  let best = 3;
  for (const a of footprint(from)) {
    for (const t of footprint(to)) {
      best = Math.min(best, squareCover(obstacles, a, t));
      if (!best) break;
    }
    if (!best) break;
  }
  const cover = COVER_RANK[best];
  cache.set(key, cover);
  return cover;
}

/** The cover of `targetUid` against `uid` (see coverBetween). */
export const coverOf = (map, uid, targetUid) => coverBetween(map, positionOf(map, uid), positionOf(map, targetUid));

// ---------------------------------------------------------------------------
// The place: terrain, obstacles and difficult terrain
// ---------------------------------------------------------------------------

const TERRAIN_WORDS = [
  ['tavern', /taberna|posada|mes[oó]n|cantina|tasca|figón/],
  ['dungeon', /mazmorra|cripta|catacumba|t[uú]mulo|templo|santuario|ruina|fortaleza|castillo|torre|sótano|sotano|alcantarilla|calabozo|prisi[oó]n|biblioteca|palacio/],
  ['cave', /cueva|caverna|gruta|mina|fosa|abismo|subterr[aá]ne|t[uú]nel|monta[nñ]a|risco|pe[nñ]a|desfiladero/],
  ['forest', /bosque|selva|arboleda|floresta|jungla|[aá]rbol|claro|robledal|pinar|espesura/],
  ['town', /ciudad|villa|aldea|pueblo|calle|plaza|mercado|puerto|muelle|embarcadero|barrio|puertas|muralla|granja|molino/]
];

/** Monster habitats (bestiary tags) and the terrain they suggest. */
const TAG_TERRAIN = { bosque: 'forest', pantano: 'forest', subterráneo: 'cave', montaña: 'cave', ruinas: 'dungeon', planos: 'dungeon', ciudad: 'town', taberna: 'tavern', costa: 'open', desierto: 'open', ártico: 'open', mar: 'open' };

/**
 * The kind of board for a place: its settlement, then words of its name and
 * description, then the habitats of the creatures; 'open' if nothing fits.
 * @param {{ place?: string, desc?: string, settlement?: string, tags?: string[] }} where
 */
export function terrainFor({ place = '', desc = '', settlement = null, tags = [] } = {}) {
  if (settlement === 'tavern') return 'tavern';
  const name = String(place || '').toLowerCase();
  for (const [terrain, re] of TERRAIN_WORDS) if (re.test(name)) return terrain;
  if (['city', 'port', 'village', 'town'].includes(settlement)) return 'town';
  const text = String(desc || '').toLowerCase();
  for (const [terrain, re] of TERRAIN_WORDS) if (re.test(text)) return terrain;
  const counts = {};
  (tags || []).forEach(t => { const k = TAG_TERRAIN[t]; if (k) counts[k] = (counts[k] || 0) + 1; });
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : 'open';
}

/** Columns for `n` creatures in a row, from the centre outwards (with a small random shift). */
function rowColumns(size, n, rng) {
  const centre = Math.floor(size / 2) - 1 + Math.floor(rng() * 2);
  const cols = [];
  for (let i = 0; cols.length < size; i++) {
    const c = centre + (i % 2 ? -Math.ceil(i / 2) : Math.ceil(i / 2));
    if (c >= 0 && c < size && !cols.includes(c)) cols.push(c);
    if (i > size * 3) break;
  }
  return cols.slice(0, n);
}

/** Where each side starts: rows (from its own edge) and the free cells of those rows in order. */
function startCells(size, side, shift) {
  const rows = side === 'enemy'
    ? [shift, shift + 1, shift + 2, shift + 3]
    : [size - 1 - shift, size - 2 - shift, size - 3 - shift, size - 4 - shift];
  return rows.filter(r => r >= 0 && r < size);
}

/** A big creature: the free spot closest to its side's edge (shifted) and to the centre. */
function placeBig(map, uid, n, side, shift) {
  const size = map.size;
  const centre = (size - n) / 2;
  const rank = (x, y) => {
    const row = side === 'enemy' ? y - shift : (size - 1 - shift) - (y + n - 1);
    return (row < 0 ? 100 - row : row) * 100 + Math.abs(x - centre);
  };
  const spots = [];
  for (let y = 0; y + n <= size; y++) for (let x = 0; x + n <= size; x++) spots.push({ x, y, r: rank(x, y) });
  spots.sort((a, b) => a.r - b.r);
  const spot = spots.find(s => isFree(map, withSize(s.x, s.y, n)));
  if (spot) map.tokens[uid] = { x: spot.x, y: spot.y, side, size: n };
  return Boolean(spot);
}

function placeSide(map, uids, side, shift, rng, sizes = {}) {
  const rows = startCells(map.size, side, shift);
  // Big creatures first: they need the room
  uids.filter(u => (sizes[u] || 1) > 1).forEach(u => placeBig(map, u, Math.min(sizes[u], map.size), side, shift));
  let left = uids.filter(u => (sizes[u] || 1) <= 1);
  for (const y of rows) {
    if (!left.length) break;
    const cols = rowColumns(map.size, map.size, rng).filter(x => !tokenAt(map, { x, y }) && !obstacleAt(map, { x, y }));
    // Fill from the centre: as many as fit in this row
    const take = left.slice(0, cols.length);
    take.forEach((uid, i) => { map.tokens[uid] = { x: cols[i], y, side }; });
    left = left.slice(take.length);
  }
  // Anything left over (a very big group): any free cell, from its own edge
  if (left.length) {
    const order = Array.from({ length: map.size * map.size }, (_, i) => ({ x: i % map.size, y: Math.floor(i / map.size) }));
    if (side === 'hero') order.reverse();
    for (const c of order) {
      if (!left.length) break;
      if (isFree(map, c)) { map.tokens[left.shift()] = { ...c, side }; }
    }
  }
}

const randInt = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

/** Obstacle cells for a terrain (before checking they leave room to fight). */
function obstaclesFor(terrain, size, rng) {
  const list = [];
  const add = (x, y, kind) => { if (x >= 0 && y >= 0 && x < size && y < size && !list.some(o => o.x === x && o.y === y)) list.push({ x, y, kind }); };
  const mid = () => ({ x: randInt(rng, 0, size - 1), y: randInt(rng, 2, size - 3) });
  if (terrain === 'forest') {
    const n = randInt(rng, 11, 15);
    for (let i = 0; i < n; i++) {
      const c = mid();
      const kind = rng() < 0.72 ? 'tree' : rng() < 0.6 ? 'bush' : 'rock';
      add(c.x, c.y, kind);
      if (kind === 'tree' && rng() < 0.3) add(c.x + (rng() < 0.5 ? 1 : -1), c.y, 'tree');
    }
  } else if (terrain === 'dungeon') {
    const walls = randInt(rng, 2, 3);
    for (let i = 0; i < walls; i++) {
      const c = mid();
      const len = randInt(rng, 3, 4);
      const vertical = rng() < 0.4;
      for (let k = 0; k < len; k++) add(c.x + (vertical ? 0 : k), c.y + (vertical ? k : 0), 'wall');
    }
    // Pillars in symmetric pairs
    const pairs = randInt(rng, 2, 3);
    for (let i = 0; i < pairs; i++) {
      const x = randInt(rng, 1, Math.floor(size / 2) - 2);
      const y = randInt(rng, 3, size - 4);
      add(x, y, 'pillar');
      add(size - 1 - x, y, 'pillar');
    }
  } else if (terrain === 'cave') {
    const n = randInt(rng, 7, 10);
    for (let i = 0; i < n; i++) {
      const c = mid();
      add(c.x, c.y, rng() < 0.7 ? 'rock' : 'stalagmite');
      if (rng() < 0.45) add(c.x + randInt(rng, -1, 1), c.y + (rng() < 0.5 ? 1 : -1), 'rock');
    }
  } else if (terrain === 'tavern') {
    // The bar along one wall, then tables (some of two squares) and barrels
    const barX = rng() < 0.5 ? 0 : size - 1;
    const barY = randInt(rng, 3, size - 8);
    for (let k = 0; k < 5; k++) add(barX, barY + k, 'bar');
    const tables = randInt(rng, 5, 7);
    for (let i = 0; i < tables; i++) {
      const c = { x: randInt(rng, 2, size - 3), y: randInt(rng, 2, size - 3) };
      add(c.x, c.y, 'table');
      if (rng() < 0.4) add(c.x + 1, c.y, 'table');
    }
    const barrels = randInt(rng, 2, 3);
    for (let i = 0; i < barrels; i++) add(barX === 0 ? 1 : size - 2, barY + randInt(rng, -2, 6), 'barrel');
  } else if (terrain === 'town') {
    const n = randInt(rng, 7, 10);
    for (let i = 0; i < n; i++) {
      const c = mid();
      const r = rng();
      const kind = r < 0.4 ? 'crate' : r < 0.75 ? 'barrel' : r < 0.92 ? 'cart' : 'well';
      add(c.x, c.y, kind);
      if (kind === 'cart') add(c.x + 1, c.y, 'cart');
      if (kind === 'crate' && rng() < 0.4) add(c.x, c.y + 1, 'crate');
    }
  } else {
    const n = randInt(rng, 5, 8);
    for (let i = 0; i < n; i++) {
      const c = mid();
      add(c.x, c.y, rng() < 0.55 ? 'rock' : 'bush');
    }
  }
  return list;
}

/**
 * Patches of difficult terrain for a place: a few blobs of 2-5 squares in the
 * middle of the board (never on an obstacle).
 */
function difficultFor(terrain, size, rng, obstacles) {
  const kinds = TERRAINS[terrain]?.difficult || ['mud'];
  const taken = new Set(obstacles.map(cellKey));
  const list = [];
  const add = (x, y, kind) => {
    const k = `${x},${y}`;
    if (x < 0 || y < 0 || x >= size || y >= size || taken.has(k)) return;
    taken.add(k);
    list.push({ x, y, kind });
  };
  const patches = randInt(rng, terrain === 'tavern' ? 1 : 2, terrain === 'tavern' ? 2 : 4);
  for (let p = 0; p < patches; p++) {
    const kind = kinds[Math.floor(rng() * kinds.length)];
    let c = { x: randInt(rng, 1, size - 2), y: randInt(rng, 3, size - 4) };
    const n = randInt(rng, 2, 5);
    for (let i = 0; i < n; i++) {
      add(c.x, c.y, kind);
      const [dx, dy] = DIRS[Math.floor(rng() * 4)];
      c = { x: c.x + dx, y: c.y + dy };
    }
  }
  return list;
}

/** Every token can reach every other (through free cells and other tokens). */
export function connected(map) {
  const uids = Object.keys(map.tokens);
  if (uids.length < 2) return true;
  const blocked = obstacleKeys(map);
  const start = map.tokens[uids[0]];
  const seen = new Set([indexOf(map, start)]);
  const queue = [start];
  while (queue.length) {
    const c = queue.shift();
    for (const n of steps(map, c, blocked)) {
      const k = indexOf(map, n);
      if (!seen.has(k)) { seen.add(k); queue.push(n); }
    }
  }
  return uids.every(u => seen.has(indexOf(map, map.tokens[u])));
}

/**
 * A new board for a fight.
 * @param {{ heroUids: string[], enemyUids: string[], terrain?: string, seed?: number,
 *           surprise?: 'enemies'|'heroes'|null, size?: number, sizes?: { [uid]: number } }} options
 *   surprise: the side caught off guard; the other one starts SURPRISE_SHIFT rows closer
 *   sizes: squares on a side of each big creature (squaresForSize); 1 if missing
 *   layout: { obstacles, difficult, avoid? } a board drawn by hand (see mapOnLayout): no squares at random
 * @returns the map (see the top of the file)
 */
export function createBattleMap({ heroUids = [], enemyUids = [], terrain = 'open', seed = 1, surprise = null, size = MAP_SIZE, sizes = {}, layout = null } = {}) {
  const rng = seededRng(seed);
  const kind = TERRAINS[terrain] ? terrain : 'open';
  if (layout) return mapOnLayout({ heroUids, enemyUids, kind, size, surprise, sizes, layout, rng });
  const map = { v: 2, size, terrain: kind, obstacles: [], difficult: [], tokens: {} };
  placeSide(map, enemyUids, 'enemy', surprise === 'heroes' ? SURPRISE_SHIFT : 0, rng, sizes);
  placeSide(map, heroUids, 'hero', surprise === 'enemies' ? SURPRISE_SHIFT : 0, rng, sizes);
  const taken = new Set(Object.values(map.tokens).flatMap(t => footprint(t).map(cellKey)));
  map.obstacles = obstaclesFor(kind, size, rng).filter(o => !taken.has(cellKey(o)));
  // Never a board where someone is walled in: drop obstacles until everyone can meet
  let guard = 0;
  while (!connected(map) && map.obstacles.length && guard++ < 200) {
    map.obstacles.splice(Math.floor(rng() * map.obstacles.length), 1);
  }
  map.difficult = difficultFor(kind, size, rng, map.obstacles);
  return map;
}

/**
 * A fight on a board drawn by hand (a custom board, customBoard.js): its squares as
 * they are, each side placed at its own edge on the free squares (`layout.avoid`:
 * squares nobody may start on, such as hidden traps), the surprising side closer as
 * usual. If the surprise leaves somebody walled in, both sides start at their edges.
 */
function mapOnLayout({ heroUids, enemyUids, kind, size, surprise, sizes, layout, rng }) {
  const inside = c => c && Number.isInteger(c.x) && Number.isInteger(c.y) && c.x >= 0 && c.y >= 0 && c.x < size && c.y < size;
  const obstacles = (layout.obstacles || []).filter(o => inside(o) && OBSTACLES[o.kind]).map(o => ({ x: o.x, y: o.y, kind: o.kind }));
  const taken = new Set(obstacles.map(cellKey));
  const difficult = (layout.difficult || []).filter(d => inside(d) && DIFFICULT[d.kind] && !taken.has(cellKey(d))).map(d => ({ x: d.x, y: d.y, kind: d.kind }));
  const avoid = (layout.avoid || []).filter(inside).map(c => ({ x: c.x, y: c.y, kind: 'rock' }));
  const place = shift => {
    const map = { v: 2, size, terrain: kind, obstacles: [...obstacles, ...avoid], difficult, tokens: {} };
    placeSide(map, enemyUids, 'enemy', shift === 'heroes' ? SURPRISE_SHIFT : 0, rng, sizes);
    placeSide(map, heroUids, 'hero', shift === 'enemies' ? SURPRISE_SHIFT : 0, rng, sizes);
    return { ...map, obstacles };
  };
  const map = place(surprise);
  return surprise && !connected(map) ? place(null) : map;
}

/**
 * Bring a saved board up to date: drop tokens of creatures that left, place the
 * missing ones (heroes at the bottom, enemies at the top). Returns null when there is no valid board.
 * @param {{ heroUids, enemyUids, sizes? }} creatures  sizes: see createBattleMap
 */
export function normalizeBattleMap(map, { heroUids = [], enemyUids = [], sizes = {} } = {}) {
  if (!map || typeof map !== 'object' || !Number.isInteger(map.size) || map.size < 4 || map.size > 32) return null;
  const next = {
    v: 2,
    size: map.size,
    terrain: TERRAINS[map.terrain] ? map.terrain : 'open',
    obstacles: (Array.isArray(map.obstacles) ? map.obstacles : []).filter(o => inBounds(map, o) && OBSTACLES[o.kind]).map(o => ({ x: o.x, y: o.y, kind: o.kind })),
    difficult: (Array.isArray(map.difficult) ? map.difficult : []).filter(d => inBounds(map, d) && DIFFICULT[d.kind]).map(d => ({ x: d.x, y: d.y, kind: d.kind })),
    tokens: {}
  };
  const keep = new Map([...heroUids.map(u => [u, 'hero']), ...enemyUids.map(u => [u, 'enemy'])]);
  const sizeOf = (uid, t) => Math.min(next.size, Math.max(1, Math.floor(Number(sizes[uid] || t?.size) || 1)));
  Object.entries(map.tokens || {}).forEach(([uid, t]) => {
    if (!keep.has(uid) || !t || !inBounds(next, t)) return;
    const n = sizeOf(uid, t);
    if (isFree(next, withSize(t.x, t.y, n))) next.tokens[uid] = { x: t.x, y: t.y, side: keep.get(uid), ...(n > 1 ? { size: n } : {}) };
  });
  const missing = side => [...keep].filter(([u, s]) => s === side && !next.tokens[u]).map(([u]) => u);
  const rng = seededRng(hashSeed([...keep.keys()].join('|')));
  const sizesNow = Object.fromEntries([...keep.keys()].map(u => [u, sizeOf(u, map.tokens?.[u])]));
  placeSide(next, missing('enemy'), 'enemy', 0, rng, sizesNow);
  placeSide(next, missing('hero'), 'hero', 0, rng, sizesNow);
  return next;
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

export const moveToken = (map, uid, cell) => (map?.tokens?.[uid] ? { ...map, tokens: { ...map.tokens, [uid]: { ...map.tokens[uid], x: cell.x, y: cell.y } } } : map);

export function removeToken(map, uid) {
  if (!map?.tokens?.[uid]) return map;
  const tokens = { ...map.tokens };
  delete tokens[uid];
  return { ...map, tokens };
}

/** The free spot next to `targetUid` closest to where `uid` stands (null if there is none). */
export function cellNextTo(map, uid, targetUid) {
  const target = positionOf(map, targetUid);
  const from = positionOf(map, uid);
  if (!target) return null;
  const n = extentOf(from);
  const spots = [];
  for (let y = target.y - n; y <= target.y + extentOf(target); y++) {
    for (let x = target.x - n; x <= target.x + extentOf(target); x++) {
      const spot = withSize(x, y, n);
      if (distance(spot, target) === 1 && (sameCell(spot, from) || isFree(map, spot, uid))) spots.push(spot);
    }
  }
  return spots.sort((a, b) => distance(a, from) - distance(b, from))[0] || null;
}

/** Put `uid` next to `targetUid` (the opening strike: the attacker is already there). */
export function placeNextTo(map, uid, targetUid) {
  const from = positionOf(map, uid);
  const target = positionOf(map, targetUid);
  if (!from || !target || distance(from, target) <= 1) return map;
  const cell = cellNextTo(map, uid, targetUid);
  return cell ? moveToken(map, uid, cell) : map;
}

/** Hostile tokens adjacent to `uid` that pass `canAct`. */
export function adjacentHostiles(map, uid, canAct = () => true) {
  const me = map?.tokens?.[uid];
  if (!me) return [];
  return Object.entries(map.tokens)
    .filter(([u, t]) => u !== uid && t.side !== me.side && distance(t, me) <= 1 && canAct(u))
    .map(([u]) => u);
}

/** On which side of `target` a position is: -1, 0 or 1 on each axis. */
const sideAround = (c, target) => [
  c.x + extentOf(c) - 1 < target.x ? -1 : c.x > target.x + extentOf(target) - 1 ? 1 : 0,
  c.y + extentOf(c) - 1 < target.y ? -1 : c.y > target.y + extentOf(target) - 1 ? 1 : 0
];

/**
 * The ally that flanks `targetUid` with `uid`: both next to the target, on
 * opposite sides (for a 1×1 target, the square right opposite), or null.
 * @param at  where `uid` would stand (planning a move); its own square if missing
 */
export function flankingAlly(map, uid, targetUid, canAct = () => true, at = null) {
  const me = map?.tokens?.[uid];
  const target = positionOf(map, targetUid);
  const here = at ? withSize(at.x, at.y, extentOf(me)) : positionOf(map, uid);
  if (!me || !target || distance(here, target) !== 1) return null;
  const [sx, sy] = sideAround(here, target);
  const ally = Object.entries(map.tokens).find(([u, t]) => u !== uid && u !== targetUid && t.side === me.side
    && distance(t, target) === 1 && canAct(u) && (([ax, ay]) => ax === -sx && ay === -sy)(sideAround(t, target)));
  return ally ? ally[0] : null;
}

// ---------------------------------------------------------------------------
// Movement
// ---------------------------------------------------------------------------

/**
 * Hostile creatures that would leave an opportunity attack when `path` leaves
 * their reach. Each one at most once (one Reaction).
 * @param {{x,y,size?}[]} path  positions from the start to the end
 * @param {{ uid, cell, reach }[]} threats  cell: where the threat stands (with its size)
 * @returns {{ uid, step }[]}  step: index of the cell the mover leaves
 */
export function provokedAlong(path, threats) {
  const out = [];
  threats.forEach(t => {
    for (let i = 0; i + 1 < path.length; i++) {
      if (distance(path[i], t.cell) <= t.reach && distance(path[i + 1], t.cell) > t.reach) {
        out.push({ uid: t.uid, step: i });
        return;
      }
    }
  });
  return out.sort((a, b) => a.step - b.step);
}

/**
 * Every spot `uid` can end its move on with `steps` squares of movement: the
 * cheapest path that provokes the fewest opportunity attacks (among `threats`).
 * Difficult terrain costs 2 squares; a big creature needs room for all its squares.
 * @param {{ steps: number, threats?: { uid, cell, reach }[], canPass?: (uid) => boolean }} options
 *   canPass: hostile creatures it may walk through (an incapacitated one); allies always
 * @returns {Map<string, { cell, steps, path, provokes: string[] }>}  includes the start (steps 0);
 *   steps: movement spent; cells and path carry `size` for a big creature
 */
export function movementOptions(map, uid, { steps: budget = 0, threats = [], canPass = () => false } = {}) {
  const me = map?.tokens?.[uid];
  const result = new Map();
  if (!me) return result;
  const n = extentOf(me);
  const start = { x: me.x, y: me.y };
  const blocked = obstacleKeys(map);
  const rough = difficultKeys(map);
  const occupied = new Set();
  Object.entries(map.tokens).forEach(([u, t]) => {
    if (u === uid) return;
    footprint(t).forEach(c => {
      const k = indexOf(map, c);
      occupied.add(k);
      if (t.side !== me.side && !canPass(u)) blocked.add(k);
    });
  });
  const standsFree = c => {
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (occupied.has((c.y + j) * map.size + c.x + i)) return false;
    return true;
  };
  const leaves = (from, to) => {
    let list = null;
    for (const t of threats) {
      if (distance(withSize(from.x, from.y, n), t.cell) <= t.reach && distance(withSize(to.x, to.y, n), t.cell) > t.reach) (list ||= []).push(t.uid);
    }
    return list;
  };
  const pathOf = state => {
    const path = [];
    for (let s = state; s; s = s.prev) path.push(withSize(s.cell.x, s.cell.y, n));
    return path.reverse();
  };
  // Layer by layer of movement spent: the best (fewest provocations) way to stand on each spot
  const best = new Map();
  const limit = Math.max(0, Math.floor(budget));
  const layers = [new Map([[indexOf(map, start), { cell: start, prev: null, provokes: [] }]])];
  // A spot already expanded (at a lower cost) with as few provocations needs no costlier way
  const expanded = new Map();
  for (let s = 0; s <= limit; s++) {
    const layer = layers[s];
    if (!layer) continue;
    layer.forEach((state, k) => {
      const before = expanded.get(k);
      if (before !== undefined && before <= state.provokes.length) return;
      expanded.set(k, state.provokes.length);
      if (standsFree(state.cell)) {
        const old = best.get(k);
        if (!old || state.provokes.length < old.state.provokes.length) best.set(k, { steps: s, state });
      }
      for (const c of steps(map, state.cell, blocked, n)) {
        const t = s + enterCost(map, c, n, rough);
        if (t > limit) continue;
        const nk = indexOf(map, c);
        const extra = leaves(state.cell, c);
        const provokes = extra ? [...new Set([...state.provokes, ...extra])] : state.provokes;
        const seen = expanded.get(nk);
        if (seen !== undefined && seen <= provokes.length) continue;
        const bucket = (layers[t] ||= new Map());
        const old = bucket.get(nk);
        if (old && old.provokes.length <= provokes.length) continue;
        bucket.set(nk, { cell: c, prev: state, provokes });
      }
    });
  }
  best.forEach(({ steps: s, state }) => result.set(cellKey(state.cell), { cell: withSize(state.cell.x, state.cell.y, n), steps: s, path: pathOf(state), provokes: state.provokes }));
  return result;
}

/** Movement a path costs (from its first position; difficult terrain counts 2). */
export function pathCost(map, path) {
  const rough = difficultKeys(map);
  let cost = 0;
  for (let i = 1; i < (path || []).length; i++) cost += enterCost(map, path[i], extentOf(path[i]), rough);
  return cost;
}

/**
 * Movement from every spot to the nearest spot that satisfies `goal` (walking
 * through creatures, around obstacles, difficult terrain costing 2): how far
 * something is for real.
 * @param {(spot: {x,y,size?}) => boolean} goal
 * @param {{ size?: number }} [options]  squares on a side of the walker
 * @returns {{ at: (cell) => number }}  Infinity where it can't get
 */
export function distanceField(map, goal, { size: n = 1 } = {}) {
  const blocked = obstacleKeys(map);
  const rough = difficultKeys(map);
  const field = new Array(map.size * map.size).fill(Infinity);
  const buckets = [[]];
  for (let y = 0; y < map.size; y++) {
    for (let x = 0; x < map.size; x++) {
      if (fits(map, x, y, n, blocked) && goal(withSize(x, y, n))) { field[y * map.size + x] = 0; buckets[0].push({ x, y }); }
    }
  }
  for (let d = 0; d < buckets.length; d++) {
    for (const c of buckets[d] || []) {
      if (field[indexOf(map, c)] !== d) continue;
      // The walker comes from a neighbour onto `c`: that step costs what `c` costs
      const cost = d + enterCost(map, c, n, rough);
      for (const nb of steps(map, c, blocked, n)) {
        const k = indexOf(map, nb);
        if (cost < field[k]) { field[k] = cost; (buckets[cost] ||= []).push(nb); }
      }
    }
  }
  return { at: c => (c && inBounds(map, c) ? field[indexOf(map, c)] : Infinity) };
}

// ---------------------------------------------------------------------------
// Reach and range
// ---------------------------------------------------------------------------

/**
 * How far a hero's attack option reaches, in squares.
 * @param option  from attackOptions (combat.js)
 * @returns {{ reach: number, normal: number, long: number }}  reach 0: no melee; long 0: can't be shot or thrown
 */
export function optionRange(option) {
  const w = option?.weapon;
  if (!w) return { reach: 1, normal: 0, long: 0 };
  const props = w.properties || [];
  const range = Array.isArray(w.range) ? w.range : null;
  if (w.kind === 'ranged') return { reach: 0, normal: range ? squaresOf(range[0]) : 16, long: range ? squaresOf(range[1]) : 64 };
  return {
    reach: props.includes('reach') ? 2 : 1,
    normal: props.includes('thrown') && range ? squaresOf(range[0]) : 0,
    long: props.includes('thrown') && range ? squaresOf(range[1]) : 0
  };
}

const HUGE_SIZES = ['Enorme', 'Gargantuesco'];
const REACH_NAMES = /guja|alabarda|pica|l[aá]tigo|tent[aá]culo|lanza de caballer/i;
/** Ranges of monster ranged attacks by name, in squares [normal, long]; the rest use DEFAULT_SHOT. */
const SHOT_RANGES = [
  [/ballesta de mano|honda|jabalina|dardo|cerbatana/i, [6, 24]],
  [/daga|hacha de mano|martillo ligero|lanza|tridente|roca|piedra/i, [4, 12]],
  [/arco largo/i, [30, 120]],
  [/ballesta pesada/i, [20, 80]]
];
const DEFAULT_SHOT = [16, 64];
/** Abilities with a saving throw (breath, gaze, spray...) reach this far; Huge and bigger creatures, twice. */
export const SAVE_ACTION_RANGE = 6;

/**
 * How far one action of a monster reaches: { reach } for melee, { normal, long } for the rest.
 * Melee: the `reach` of the action (its stat block, in squares); without it
 * (custom creatures, fights saved before) 2 for Huge creatures and reach weapons.
 */
export function monsterActionRange(enemy, action) {
  const big = HUGE_SIZES.includes(enemy?.size);
  if (action?.kind === 'melee') {
    const listed = Number(action.reach);
    return { reach: listed >= 1 ? Math.floor(listed) : big || REACH_NAMES.test(action.name || '') ? 2 : 1, normal: 0, long: 0 };
  }
  if (action?.kind === 'save') {
    const r = SAVE_ACTION_RANGE * (big ? 2 : 1);
    return { reach: 0, normal: r, long: r };
  }
  const [normal, long] = (SHOT_RANGES.find(([re]) => re.test(action?.name || '')) || [null, DEFAULT_SHOT])[1];
  return { reach: 0, normal, long };
}

/** The longest melee reach of a monster (0 if it has no melee attack). */
export const monsterReach = enemy => (enemy?.actions || []).filter(a => a.kind === 'melee')
  .reduce((r, a) => Math.max(r, monsterActionRange(enemy, a).reach), 0);

const feet = n => `${String(n * SQUARE_M).replace('.', ',')} m`;

/**
 * Whether an attack can be made from where the attacker stands, and what the
 * positions add to it.
 * @param {{ reach, normal, long }} range  see optionRange / monsterActionRange
 * @param {(uid) => boolean} canAct  creatures that count for flanking and for "a hostile at your side"
 * @returns {{ ok: false, error, distance, cover? } | { ok: true, ranged, adjacent, distance, advantage: string[], disadvantage: string[], flankedWith, cover }}
 *   ranged: the attack is made at range (shot or thrown);
 *   cover: what obstacles give the target (null, 'half', 'threeQuarters'; 'total' is never ok)
 */
export function attackGeometry(map, attackerUid, targetUid, range, canAct = () => true) {
  const a = positionOf(map, attackerUid);
  const t = positionOf(map, targetUid);
  if (!a || !t) return { ok: true, ranged: !range.reach, adjacent: false, distance: null, advantage: [], disadvantage: [], flankedWith: null, cover: null };
  const d = distance(a, t);
  const advantage = [];
  const disadvantage = [];
  const inReach = range.reach && d <= range.reach;
  const inRange = range.long && d <= range.long;
  if (!inReach && !inRange) {
    const error = range.reach && !range.long
      ? `Está fuera de tu alcance (a ${feet(d)}; llegas a ${feet(range.reach)}): acércate primero.`
      : `Está demasiado lejos (a ${feet(d)}; alcance máximo ${feet(range.long)}).`;
    return { ok: false, error, distance: d };
  }
  const cover = coverBetween(map, a, t);
  if (cover === 'total') return { ok: false, error: 'Tiene cobertura total tras los obstáculos: desde aquí no hay línea de visión.', distance: d, cover };
  if (inReach) {
    const ally = flankingAlly(map, attackerUid, targetUid, canAct);
    if (ally) advantage.push('flanqueo');
    return { ok: true, ranged: false, adjacent: d <= 1, distance: d, advantage, disadvantage, flankedWith: ally, cover };
  }
  if (d > range.normal) disadvantage.push('a largo alcance');
  if (adjacentHostiles(map, attackerUid, canAct).length) disadvantage.push('enemigo al lado');
  return { ok: true, ranged: true, adjacent: d <= 1, distance: d, advantage, disadvantage, flankedWith: null, cover };
}
