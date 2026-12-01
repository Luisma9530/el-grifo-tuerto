// The tactical battle map of a fight: a small board of squares (1,5 m = 5 ft
// each) with obstacles from the place, and where every creature stands. Pure
// functions on plain data (saved with the encounter); encounter.js applies the
// rules and enemyTactics.js / simulatorAI.js plan moves with these helpers.
//
// Rules (D&D 2024, as the game uses them):
//  - Distance: squares between two creatures counting diagonals as one (5 ft),
//    so "adjacent" includes the diagonals. Every creature fills one square in
//    this first version, whatever its size.
//  - Movement: speed in metres / 1,5 = squares per turn (half after standing up
//    from prone). Obstacles block; a creature may pass through its allies'
//    squares but never stop on them, and never through a hostile one. No
//    squeezing diagonally between two obstacles. Dash doubles the movement of the turn.
//  - Melee reach: 1 square, 2 with a reach weapon (Glaive, Halberd, Pike, Whip...)
//    and for the melee attacks of Huge and Gargantuan creatures.
//  - Ranged attacks: normal range, and up to the long range with Disadvantage;
//    Disadvantage too when a hostile creature that can act is adjacent to the
//    shooter. A thrown weapon attacks in melee when the target is in reach and is
//    thrown otherwise.
//  - Opportunity attack: leaving the reach of a hostile creature that still has
//    its Reaction (one per round, regained at the start of its turn) lets it
//    make one melee attack. Disengage avoids it for the rest of the turn.
//  - Flanking (the optional 2024 rule, on): a melee attacker has Advantage when
//    an ally that can act stands on the square right opposite, across the target.
//  - Obstacles don't block sight in this version (only movement), and area
//    spells are not drawn on the board yet: they still hit the chosen targets.
//
// Data (encounter.map):
//   { v: 1, size, terrain, obstacles: [{ x, y, kind }], tokens: { [uid]: { x, y, side: 'hero'|'enemy' } } }
//   x: column 0..size-1 (left to right); y: row 0..size-1 (enemies start at the top, heroes at the bottom).

export const MAP_SIZE = 12;
/** One square: 1,5 metres (5 feet). */
export const SQUARE_M = 1.5;
/** Rows the surprising side starts closer to the other one. */
export const SURPRISE_SHIFT = 3;

export const TERRAINS = {
  forest: { name: 'Bosque', kinds: ['tree', 'tree', 'tree', 'bush', 'rock'] },
  dungeon: { name: 'Mazmorra', kinds: ['wall', 'pillar'] },
  cave: { name: 'Caverna', kinds: ['rock', 'rock', 'stalagmite'] },
  tavern: { name: 'Taberna', kinds: ['table', 'table', 'barrel', 'bar'] },
  town: { name: 'Ciudad', kinds: ['crate', 'barrel', 'cart', 'well'] },
  open: { name: 'Campo abierto', kinds: ['rock', 'bush'] }
};

/** How each obstacle looks on the board. */
export const OBSTACLES = {
  tree: { name: 'Árbol', icon: '🌲' },
  bush: { name: 'Matorral espeso', icon: '🌿' },
  rock: { name: 'Roca', icon: '⛰️' },
  stalagmite: { name: 'Estalagmita', icon: '🗻' },
  wall: { name: 'Muro', icon: '🧱' },
  pillar: { name: 'Columna', icon: '🏛️' },
  table: { name: 'Mesa', icon: '🪑' },
  barrel: { name: 'Barril', icon: '🛢️' },
  bar: { name: 'Barra', icon: '🍺' },
  crate: { name: 'Cajas', icon: '📦' },
  cart: { name: 'Carro', icon: '🛒' },
  well: { name: 'Pozo', icon: '⛲' }
};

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

/** Squares between two cells (diagonals count as one). */
export const distance = (a, b) => (a && b ? Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) : Infinity);
export const cellKey = c => `${c.x},${c.y}`;
export const sameCell = (a, b) => Boolean(a && b) && a.x === b.x && a.y === b.y;
export const squaresOf = metres => Math.max(0, Math.floor((Number(metres) || 0) / SQUARE_M + 1e-9));
export const inBounds = (map, c) => Boolean(c) && Number.isInteger(c.x) && Number.isInteger(c.y) && c.x >= 0 && c.y >= 0 && c.x < map.size && c.y < map.size;

export const positionOf = (map, uid) => {
  const t = map?.tokens?.[uid];
  return t ? { x: t.x, y: t.y } : null;
};
export const sideOf = (map, uid) => map?.tokens?.[uid]?.side || null;
export const obstacleAt = (map, c) => (map?.obstacles || []).find(o => o.x === c.x && o.y === c.y) || null;
export const tokenAt = (map, c) => Object.entries(map?.tokens || {}).find(([, t]) => t.x === c.x && t.y === c.y)?.[0] || null;
export const isFree = (map, c) => inBounds(map, c) && !obstacleAt(map, c) && !tokenAt(map, c);

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** Neighbours a creature can step to from `c` (no diagonal squeeze between two obstacles). */
// Inside this file cells are also numbered (y * size + x) to keep the searches fast
function steps(map, c, blocked) {
  const list = [];
  const size = map.size;
  for (const [dx, dy] of DIRS) {
    const x = c.x + dx;
    const y = c.y + dy;
    if (x < 0 || y < 0 || x >= size || y >= size || blocked.has(y * size + x)) continue;
    if (dx && dy && blocked.has(c.y * size + x) && blocked.has(y * size + c.x)) continue;
    list.push({ x, y });
  }
  return list;
}

const indexOf = (map, c) => c.y * map.size + c.x;
const obstacleKeys = map => new Set((map.obstacles || []).map(o => indexOf(map, o)));

// ---------------------------------------------------------------------------
// The place: terrain and obstacles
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

function placeSide(map, uids, side, shift, rng) {
  const rows = startCells(map.size, side, shift);
  let left = [...uids];
  for (const y of rows) {
    if (!left.length) break;
    const cols = rowColumns(map.size, map.size, rng).filter(x => !map.tokens[tokenAt(map, { x, y })] && !obstacleAt(map, { x, y }));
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

/** Every token can reach every other (through free cells and other tokens). */
function connected(map) {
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
 *           surprise?: 'enemies'|'heroes'|null, size?: number }} options
 *   surprise: the side caught off guard; the other one starts SURPRISE_SHIFT rows closer
 * @returns the map (see the top of the file)
 */
export function createBattleMap({ heroUids = [], enemyUids = [], terrain = 'open', seed = 1, surprise = null, size = MAP_SIZE } = {}) {
  const rng = seededRng(seed);
  const kind = TERRAINS[terrain] ? terrain : 'open';
  const map = { v: 1, size, terrain: kind, obstacles: [], tokens: {} };
  placeSide(map, enemyUids, 'enemy', surprise === 'heroes' ? SURPRISE_SHIFT : 0, rng);
  placeSide(map, heroUids, 'hero', surprise === 'enemies' ? SURPRISE_SHIFT : 0, rng);
  const taken = new Set(Object.values(map.tokens).map(cellKey));
  map.obstacles = obstaclesFor(kind, size, rng).filter(o => !taken.has(cellKey(o)));
  // Never a board where someone is walled in: drop obstacles until everyone can meet
  let guard = 0;
  while (!connected(map) && map.obstacles.length && guard++ < 200) {
    map.obstacles.splice(Math.floor(rng() * map.obstacles.length), 1);
  }
  return map;
}

/**
 * Bring a saved board up to date: drop tokens of creatures that left, place the
 * missing ones (heroes at the bottom, enemies at the top). Returns null when there is no valid board.
 */
export function normalizeBattleMap(map, { heroUids = [], enemyUids = [] } = {}) {
  if (!map || typeof map !== 'object' || !Number.isInteger(map.size) || map.size < 4 || map.size > 32) return null;
  const next = {
    v: 1,
    size: map.size,
    terrain: TERRAINS[map.terrain] ? map.terrain : 'open',
    obstacles: (Array.isArray(map.obstacles) ? map.obstacles : []).filter(o => inBounds(map, o) && OBSTACLES[o.kind]).map(o => ({ x: o.x, y: o.y, kind: o.kind })),
    tokens: {}
  };
  const keep = new Map([...heroUids.map(u => [u, 'hero']), ...enemyUids.map(u => [u, 'enemy'])]);
  Object.entries(map.tokens || {}).forEach(([uid, t]) => {
    if (keep.has(uid) && t && inBounds(next, t) && isFree(next, t)) next.tokens[uid] = { x: t.x, y: t.y, side: keep.get(uid) };
  });
  const missing = side => [...keep].filter(([u, s]) => s === side && !next.tokens[u]).map(([u]) => u);
  const rng = seededRng(hashSeed([...keep.keys()].join('|')));
  placeSide(next, missing('enemy'), 'enemy', 0, rng);
  placeSide(next, missing('hero'), 'hero', 0, rng);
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

/** The free cell next to `targetUid` closest to where `uid` stands (null if there is none). */
export function cellNextTo(map, uid, targetUid) {
  const target = positionOf(map, targetUid);
  const from = positionOf(map, uid);
  if (!target) return null;
  return DIRS.map(([dx, dy]) => ({ x: target.x + dx, y: target.y + dy }))
    .filter(c => isFree(map, c) || sameCell(c, from))
    .sort((a, b) => distance(a, from) - distance(b, from))[0] || null;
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

/**
 * The ally that flanks `targetUid` with `uid` (the square right opposite across
 * the target, see the top of the file), or null. Only for an adjacent attacker.
 */
export function flankingAlly(map, uid, targetUid, canAct = () => true) {
  const me = map?.tokens?.[uid];
  const target = map?.tokens?.[targetUid];
  if (!me || !target || distance(me, target) !== 1) return null;
  const opposite = { x: 2 * target.x - me.x, y: 2 * target.y - me.y };
  const ally = tokenAt(map, opposite);
  return ally && ally !== uid && map.tokens[ally].side === me.side && canAct(ally) ? ally : null;
}

// ---------------------------------------------------------------------------
// Movement
// ---------------------------------------------------------------------------

/**
 * Hostile creatures that would leave an opportunity attack when `path` leaves
 * their reach. Each one at most once (one Reaction).
 * @param {{x,y}[]} path  cells from the start to the end
 * @param {{ uid, cell, reach }[]} threats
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
 * Every cell `uid` can end its move on with `steps` squares: the shortest path
 * that provokes the fewest opportunity attacks (among `threats`).
 * @param {{ steps: number, threats?: { uid, cell, reach }[], canPass?: (uid) => boolean }} options
 *   canPass: hostile creatures it may walk through (an incapacitated one); allies always
 * @returns {Map<string, { cell, steps, path, provokes: string[] }>}  includes the start (steps 0)
 */
export function movementOptions(map, uid, { steps: budget = 0, threats = [], canPass = () => false } = {}) {
  const me = map?.tokens?.[uid];
  const result = new Map();
  if (!me) return result;
  const start = { x: me.x, y: me.y };
  const blocked = obstacleKeys(map);
  Object.entries(map.tokens).forEach(([u, t]) => { if (u !== uid && t.side !== me.side && !canPass(u)) blocked.add(indexOf(map, t)); });
  const occupied = new Set(Object.entries(map.tokens).filter(([u]) => u !== uid).map(([, t]) => indexOf(map, t)));
  // Layer by layer: the best (fewest provocations) way to stand on each cell after s steps
  const leaves = (from, to) => {
    let list = null;
    for (const t of threats) {
      if (distance(from, t.cell) <= t.reach && distance(to, t.cell) > t.reach) (list ||= []).push(t.uid);
    }
    return list;
  };
  const pathOf = state => {
    const path = [];
    for (let s = state; s; s = s.prev) path.push(s.cell);
    return path.reverse();
  };
  const best = new Map();
  let layer = new Map([[indexOf(map, start), { cell: start, prev: null, provokes: [] }]]);
  const record = (k, s, state) => {
    if (occupied.has(k)) return;
    const old = best.get(k);
    if (!old || state.provokes.length < old.state.provokes.length) best.set(k, { steps: s, state });
  };
  record(indexOf(map, start), 0, layer.get(indexOf(map, start)));
  // Once no threat is left to provoke, later layers can't improve a cell already reached
  const limit = Math.max(0, Math.floor(budget));
  for (let s = 1; s <= limit; s++) {
    const next = new Map();
    layer.forEach(state => {
      for (const n of steps(map, state.cell, blocked)) {
        const k = indexOf(map, n);
        const extra = leaves(state.cell, n);
        const provokes = extra ? [...new Set([...state.provokes, ...extra])] : state.provokes;
        const old = next.get(k);
        if (old && old.provokes.length <= provokes.length) continue;
        // A cell reached earlier with as few provocations needs no longer way
        const seen = best.get(k);
        if (seen && seen.state.provokes.length <= provokes.length) continue;
        next.set(k, { cell: n, prev: state, provokes });
      }
    });
    next.forEach((state, k) => record(k, s, state));
    layer = next;
    if (!layer.size) break;
  }
  best.forEach(({ steps: s, state }) => result.set(cellKey(state.cell), { cell: state.cell, steps: s, path: pathOf(state), provokes: state.provokes }));
  return result;
}

/**
 * Steps from every cell to the nearest cell that satisfies `goal` (walking
 * through creatures, around obstacles): how far something is for real.
 * @returns {{ at: (cell) => number }}  Infinity where it can't get
 */
export function distanceField(map, goal) {
  const blocked = obstacleKeys(map);
  const field = new Array(map.size * map.size).fill(Infinity);
  const queue = [];
  for (let y = 0; y < map.size; y++) {
    for (let x = 0; x < map.size; x++) {
      const c = { x, y };
      if (!blocked.has(indexOf(map, c)) && goal(c)) { field[indexOf(map, c)] = 0; queue.push(c); }
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const c = queue[head];
    const d = field[indexOf(map, c)];
    for (const n of steps(map, c, blocked)) {
      const k = indexOf(map, n);
      if (field[k] === Infinity) { field[k] = d + 1; queue.push(n); }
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

/** How far one action of a monster reaches: { reach } for melee, { normal, long } for the rest. */
export function monsterActionRange(enemy, action) {
  const big = HUGE_SIZES.includes(enemy?.size);
  if (action?.kind === 'melee') return { reach: big || REACH_NAMES.test(action.name || '') ? 2 : 1, normal: 0, long: 0 };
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

/**
 * Whether an attack can be made from where the attacker stands, and what the
 * positions add to it.
 * @param {{ reach, normal, long }} range  see optionRange / monsterActionRange
 * @param {(uid) => boolean} canAct  creatures that count for flanking and for "a hostile at your side"
 * @param {{ ranged?: boolean }} [opts]  ranged: a ranged spell attack or weapon (always shot)
 * @returns {{ ok: false, error, distance } | { ok: true, ranged, adjacent, distance, advantage: string[], disadvantage: string[], flankedWith }}
 *   ranged: the attack is made at range (shot or thrown)
 */
export function attackGeometry(map, attackerUid, targetUid, range, canAct = () => true) {
  const a = positionOf(map, attackerUid);
  const t = positionOf(map, targetUid);
  if (!a || !t) return { ok: true, ranged: !range.reach, adjacent: false, distance: null, advantage: [], disadvantage: [], flankedWith: null };
  const d = distance(a, t);
  const advantage = [];
  const disadvantage = [];
  if (range.reach && d <= range.reach) {
    const ally = flankingAlly(map, attackerUid, targetUid, canAct);
    if (ally) advantage.push('flanqueo');
    return { ok: true, ranged: false, adjacent: d <= 1, distance: d, advantage, disadvantage, flankedWith: ally };
  }
  if (range.long && d <= range.long) {
    if (d > range.normal) disadvantage.push('a largo alcance');
    if (adjacentHostiles(map, attackerUid, canAct).length) disadvantage.push('enemigo al lado');
    return { ok: true, ranged: true, adjacent: d <= 1, distance: d, advantage, disadvantage, flankedWith: null };
  }
  const feet = n => `${String(n * SQUARE_M).replace('.', ',')} m`;
  const error = range.reach && !range.long
    ? `Está fuera de tu alcance (a ${feet(d)}; llegas a ${feet(range.reach)}): acércate primero.`
    : `Está demasiado lejos (a ${feet(d)}; alcance máximo ${feet(range.long)}).`;
  return { ok: false, error, distance: d };
}
