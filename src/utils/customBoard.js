// Custom battle boards: made square by square in the board editor (DmFightSetup
// with mode 'board'), kept in the account's Library (library/boardTemplate.js,
// kind 'board') and copied into a campaign to fight on them.
//
// A board is the board of a prepared fight of a human DM (dmPrep.js) with its own
// size and, maybe, no creatures: the same rules of the tactical board apply
// (battlemap.js); nothing here adds a new one.
//
//   board = {
//     name, note,
//     size,                               // squares on a side (BOARD_SIZES)
//     terrain,                            // battlemap TERRAINS: how it looks, and the board the game would make
//     board: { size, terrain, obstacles: [{ x, y, kind }], difficult: [{ x, y, kind }] },
//     groups: [{ monsterId, count, elite, name }],   // may be empty: the creatures are chosen when it is used
//     placements: { [enemyUid]: { x, y } },          // uids as createEncounter makes them
//     traps: [{ x, y, trap }],                       // hidden traps (traps.js)
//     dmControlled: [enemyUid]                       // creatures a human DM plays
//   }
//
// The editor paints on a draft (an encounter of DmFightSetup) with the same
// obstacles and difficult terrain the game already knows (OBSTACLES, DIFFICULT):
// a square holds one obstacle or one kind of difficult terrain, never both; an
// obstacle never goes on a creature or a trap. The heroes are not saved: they
// start on the bottom rows (as on every board) and may leave by any edge.
// A board is only saved when it can be played (`boardProblem`): everyone on it
// can reach everyone else.
//
// In a campaign (campaign.boards, see `normalizeCampaignBoards`) each board is a
// copy with its own id: editing the Library later does not change it. The
// campaign never shares it with the players (the hidden traps are the DM's).
//
// A fight of Duncan or of the local engine in a custom zone with a board is played
// on that board (`boardBattlefield`, `withBoardTraps`): its squares and its hidden
// traps; Duncan still chooses the creatures.
//
// No bestiary: campaignStorage loads it.

import {
  OBSTACLES, DIFFICULT, TERRAINS, inBounds, obstacleAt, difficultAt, tokenAt, normalizeBattleMap,
  connected, squaresForSize, createBattleMap, footprint
} from './battlemap';
import { normalizeLayout } from './dmPrep';
import { placeTrap } from './encounter';

export const BOARD_SIZES = [8, 10, 12, 14, 16];
export const DEFAULT_BOARD_SIZE = 12;
export const MAX_BOARD_NAME = 60;
export const MAX_BOARD_NOTE = 300;
export const MAX_CAMPAIGN_BOARDS = 30;
export const ERASE = 'erase';

// eslint-disable-next-line no-control-regex -- control characters are what it removes
const clean = (text, max) => (typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const ID = /^[\w:.-]{1,60}$/;
const sameAt = c => o => o.x === c.x && o.y === c.y;

/** The brushes of the editor: every obstacle and difficult terrain of the rules, and the eraser. */
export const BRUSHES = [
  ...Object.entries(OBSTACLES).map(([id, o]) => ({ id: `obstacle:${id}`, layer: 'obstacle', kind: id, name: o.name, icon: o.icon, note: o.low ? 'bajo: media cobertura como mucho' : 'alto: tapa la vista y da cobertura' })),
  ...Object.entries(DIFFICULT).map(([id, d]) => ({ id: `difficult:${id}`, layer: 'difficult', kind: id, name: d.name, icon: d.icon, note: 'terreno difícil: cuesta el doble' })),
  { id: ERASE, layer: ERASE, kind: null, name: 'Borrar', icon: '🧽', note: 'deja la casilla libre' }
];
export const brushById = id => BRUSHES.find(b => b.id === id) || null;

/** A board as it should be (null when it is not one: it needs a name and a board of an allowed size). */
export function normalizeCustomBoard(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = clean(raw.name, MAX_BOARD_NAME);
  const layout = normalizeLayout(raw);
  if (!name || !layout.board || !BOARD_SIZES.includes(layout.board.size)) return null;
  // One thing per square: an obstacle wins over difficult terrain
  const taken = new Set(layout.board.obstacles.map(o => `${o.x},${o.y}`));
  const board = { ...layout.board, difficult: layout.board.difficult.filter(d => !taken.has(`${d.x},${d.y}`)) };
  const inside = c => inBounds(board, c);
  const placements = Object.fromEntries(Object.entries(layout.placements).filter(([, c]) => inside(c)));
  return {
    name,
    note: clean(raw.note, MAX_BOARD_NOTE),
    size: board.size,
    terrain: board.terrain,
    board,
    groups: layout.groups,
    placements,
    traps: layout.traps.filter(t => inside(t) && !taken.has(`${t.x},${t.y}`)),
    dmControlled: layout.dmControlled
  };
}

/**
 * The board of the editor's draft, to save (see DmFightSetup).
 * @param groups  the EncounterBuilder groups of the draft (maybe none)
 */
export function boardFromDraft(draft, groups, { name = '', note = '' } = {}) {
  const map = draft?.map;
  const placements = {};
  Object.entries(map?.tokens || {}).forEach(([uid, t]) => { if (t.side === 'enemy') placements[uid] = { x: t.x, y: t.y }; });
  return {
    name,
    note,
    size: map?.size,
    terrain: map?.terrain || 'open',
    board: map ? { size: map.size, terrain: map.terrain, obstacles: map.obstacles, difficult: map.difficult || [] } : null,
    // (the name of each group is the one the fight uses: the Library's list reads it without the bestiary)
    groups: (groups || []).filter(g => g?.monster?.id).map(g => ({ monsterId: g.monster.id, count: g.count || 1, elite: Boolean(g.elite), name: g.name || g.monster.name || '' })),
    placements,
    traps: (draft?.traps || []).filter(t => !t.sprung).map(t => ({ x: t.x, y: t.y, trap: t.trap })),
    dmControlled: [...(draft?.dmControlled || [])]
  };
}

const heroUidsOf = map => Object.keys(map?.tokens || {}).filter(u => map.tokens[u].side === 'hero');
const enemySizes = draft => Object.fromEntries((draft?.enemies || []).map(e => [e.uid, squaresForSize(e.size)]).filter(([, n]) => n > 1));

/** The heroes go back to their free squares at the bottom (after painting over them or resizing). */
function replaceHeroes(draft, map, heroUids) {
  const enemyUids = Object.keys(map.tokens).filter(u => map.tokens[u].side === 'enemy');
  const traps = (draft.traps || []).filter(t => !t.sprung && inBounds(map, t));
  const blocked = { ...map, obstacles: [...map.obstacles, ...traps.map(t => ({ x: t.x, y: t.y, kind: 'rock' }))] };
  const placed = normalizeBattleMap(blocked, { heroUids, enemyUids, sizes: enemySizes(draft) });
  return placed ? { ...placed, obstacles: map.obstacles } : map;
}

/**
 * Paint a square of the draft with a brush (BRUSHES). The same brush on a square
 * that already has it clears it. An obstacle never goes on a creature or a hidden
 * trap; on a hero (who is not saved) it sends the hero to another free square.
 * `toggle: false` (the rest of a stroke dragged over the board): the same brush leaves it as it is.
 * @returns {{ ok: true, draft } | { ok: false, error }}
 */
export function paintCell(draft, cell, brushId, { toggle = true } = {}) {
  const brush = brushById(brushId);
  const map = draft?.map;
  if (!brush) return { ok: false, error: 'Elige qué pintar.' };
  if (!map || !inBounds(map, cell)) return { ok: false, error: 'Esa casilla no está en el tablero.' };
  const at = { x: cell.x, y: cell.y };
  const obstacles = map.obstacles.filter(o => !sameAt(at)(o));
  const difficult = (map.difficult || []).filter(d => !sameAt(at)(d));
  if (brush.layer === ERASE) return { ok: true, draft: { ...draft, map: { ...map, obstacles, difficult } } };
  const current = brush.layer === 'obstacle' ? obstacleAt(map, at) : difficultAt(map, at);
  if (current?.kind === brush.kind) {
    return toggle ? { ok: true, draft: { ...draft, map: { ...map, obstacles, difficult } } } : { ok: true, draft };
  }
  if (brush.layer === 'difficult') {
    return { ok: true, draft: { ...draft, map: { ...map, obstacles, difficult: [...difficult, { ...at, kind: brush.kind }] } } };
  }
  const uid = tokenAt(map, at);
  if (uid && map.tokens[uid].side === 'enemy') {
    const name = draft.enemies?.find(e => e.uid === uid)?.name || 'una criatura';
    return { ok: false, error: `Ahí está ${name}: quítala antes de poner un obstáculo.` };
  }
  if ((draft.traps || []).some(t => !t.sprung && sameAt(at)(t))) return { ok: false, error: 'Ahí hay una trampa oculta: quítala antes.' };
  let next = { ...map, obstacles: [...obstacles, { ...at, kind: brush.kind }], difficult };
  if (uid) {
    const tokens = { ...next.tokens };
    delete tokens[uid];
    next = replaceHeroes(draft, { ...next, tokens }, heroUidsOf(map));
  }
  return { ok: true, draft: { ...draft, map: next } };
}

/**
 * The squares the game would draw for this terrain and size (a start to touch up):
 * none on a creature or a hidden trap; the heroes go back to free squares.
 */
export function randomTerrain(draft, seed = 1) {
  const map = draft?.map;
  if (!map) return draft;
  const made = createBattleMap({ terrain: map.terrain, seed, size: map.size });
  const busy = new Set([
    ...Object.values(map.tokens).filter(t => t.side === 'enemy').flatMap(t => footprint(t).map(c => `${c.x},${c.y}`)),
    ...(draft.traps || []).filter(t => !t.sprung).map(t => `${t.x},${t.y}`)
  ]);
  const free = c => !busy.has(`${c.x},${c.y}`);
  const next = { ...map, obstacles: made.obstacles.filter(free), difficult: made.difficult };
  const heroes = heroUidsOf(map);
  const tokens = Object.fromEntries(Object.entries(map.tokens).filter(([, t]) => t.side === 'enemy'));
  return { ...draft, map: replaceHeroes(draft, { ...next, tokens }, heroes) };
}

/**
 * What a stroke dragged from `cell` does with this brush: the same brush on a square
 * that already has it starts an erasing stroke (as a tap clears it), otherwise a painting one.
 */
export function strokeBrush(draft, cell, brushId) {
  const brush = brushById(brushId);
  const map = draft?.map;
  if (!brush || brush.layer === ERASE || !map) return brushId;
  const current = brush.layer === 'obstacle' ? obstacleAt(map, cell) : difficultAt(map, cell);
  return current?.kind === brush.kind ? ERASE : brushId;
}

/** An empty board: no obstacles nor difficult terrain (creatures and traps stay). */
export const clearTerrain = draft => ({ ...draft, map: { ...draft.map, obstacles: [], difficult: [] } });

/**
 * The same board with another size: what falls outside is dropped (creatures
 * outside go back to the list, to place them again), the heroes go to the bottom.
 */
export function resizeDraft(draft, size) {
  if (!BOARD_SIZES.includes(size) || !draft?.map) return draft;
  const fits = c => c.x >= 0 && c.y >= 0 && c.x + (c.size || 1) <= size && c.y + (c.size || 1) <= size;
  const map = draft.map;
  const tokens = Object.fromEntries(Object.entries(map.tokens).filter(([, t]) => t.side === 'enemy' && fits(t)));
  const traps = (draft.traps || []).filter(t => fits(t));
  const resized = {
    ...map,
    size,
    obstacles: map.obstacles.filter(fits),
    difficult: (map.difficult || []).filter(fits),
    tokens
  };
  const next = { ...draft, traps };
  return { ...next, map: replaceHeroes(next, resized, heroUidsOf(map)) };
}

/** Why a board can't be saved as it is, or null: it must be playable. */
export function boardProblem(draft) {
  const map = draft?.map;
  if (!map) return 'No hay tablero.';
  const heroes = heroUidsOf(map);
  if (!heroes.length) return 'Los héroes no caben en su lado del tablero (las filas de abajo): deja sitio libre.';
  if (!connected(map)) return 'Alguien queda encerrado: abre un paso para que todos puedan llegar hasta los demás.';
  return null;
}

/** "Tablero de 12×12 · mazmorra · 3 criaturas · 2 trampas ocultas" */
export function describeCustomBoard(raw, nameOf = id => id) {
  const b = normalizeCustomBoard(raw);
  if (!b) return '';
  const parts = [`Tablero de ${b.size}×${b.size}`, (TERRAINS[b.terrain]?.name || '').toLowerCase()];
  const total = b.groups.reduce((n, g) => n + g.count, 0);
  if (total) parts.push(`${total} ${total === 1 ? 'criatura' : 'criaturas'} (${b.groups.map(g => `${g.count > 1 ? `${g.count} ` : ''}${g.name || nameOf(g.monsterId)}${g.elite ? ' élite' : ''}`).join(', ')})`);
  else parts.push('sin criaturas');
  if (b.traps.length) parts.push(`${b.traps.length} ${b.traps.length === 1 ? 'trampa oculta' : 'trampas ocultas'}`);
  return parts.filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------------------
// The boards of a campaign (copies)
// ---------------------------------------------------------------------------

const normalizeCampaignBoard = raw => {
  const board = normalizeCustomBoard(raw);
  if (!board || typeof raw.id !== 'string' || !ID.test(raw.id)) return null;
  const libraryId = typeof raw.libraryId === 'string' && ID.test(raw.libraryId) ? raw.libraryId : null;
  return { id: raw.id, ...board, ...(libraryId ? { libraryId } : {}), savedAt: Number(raw.savedAt) || 0 };
};

/** campaign.boards as it should be ([] for older campaigns). */
export const normalizeCampaignBoards = list => (Array.isArray(list) ? list.map(normalizeCampaignBoard).filter(Boolean).slice(-MAX_CAMPAIGN_BOARDS) : []);

let seq = 0;

/**
 * Copy a board into the campaign's list (a new id each time: the copy is the campaign's own).
 * @param libraryId  the Library item it comes from (only to tell it apart), or null
 * @returns {{ ok: true, boards, board } | { ok: false, error }}
 */
export function addCampaignBoard(boards, raw, { libraryId = null, at = Date.now() } = {}) {
  const list = normalizeCampaignBoards(boards);
  if (list.length >= MAX_CAMPAIGN_BOARDS) return { ok: false, error: `Como mucho ${MAX_CAMPAIGN_BOARDS} tableros en una campaña: quita alguno.` };
  const id = `board_${at.toString(36)}${(seq++).toString(36)}`;
  const board = normalizeCampaignBoard({ ...raw, id, libraryId, savedAt: at });
  if (!board) return { ok: false, error: 'Ese tablero está dañado.' };
  return { ok: true, board, boards: [...list, board] };
}

export const removeCampaignBoard = (boards, id) => normalizeCampaignBoards(boards).filter(b => b.id !== id);

export const campaignBoardById = (boards, id) => normalizeCampaignBoards(boards).find(b => b.id === id) || null;

// ---------------------------------------------------------------------------
// A fight of Duncan (or of the local engine) on a custom board
// ---------------------------------------------------------------------------

/** The campaign's copy of the board of a custom zone (customZones.js), or null. */
export const boardOfNode = (node, boards) => (node?.zone?.boardId ? campaignBoardById(boards, node.zone.boardId) : null);

/**
 * The battlefield of createEncounter for a fight on a custom board: its size and
 * squares as they are (no squares at random), nobody starting on a hidden trap.
 * Its creatures are not used: Duncan chooses who fights (only a human DM launches
 * a board with its own creatures).
 */
export function boardBattlefield(raw, seed = null) {
  const b = normalizeCustomBoard(raw);
  if (!b) return null;
  return {
    terrain: b.terrain,
    size: b.size,
    ...(Number.isFinite(seed) ? { seed } : {}),
    layout: { obstacles: b.board.obstacles, difficult: b.board.difficult, avoid: b.traps.map(t => ({ x: t.x, y: t.y })) }
  };
}

/** Hide the board's traps in a fight just made on it (see boardBattlefield). */
export function withBoardTraps(encounter, raw) {
  const b = normalizeCustomBoard(raw);
  if (!b || !encounter?.map) return encounter;
  return b.traps.reduce((fight, t) => {
    const res = placeTrap(fight, { x: t.x, y: t.y }, t.trap);
    return res.ok ? res.encounter : fight;
  }, encounter);
}
