// What a human DM prepares before the session (phase 4 of the human DM; see dmTable.js).
//
// Prepared fights are saved with the DM's campaign (`dmTable.prepared`, never shared
// with the room) and launched with one click during the game: the fight setup of
// phase 3 (DmFightSetup) opens already filled in (creatures, board, places, hidden
// traps, which ones the DM plays) for the DM to touch up and start
// (dmCombat.draftFromPrepared). Prepared traps and events are the campaign's own
// events (`dmTable.events`, traps.js): the catalog changed and saved, or written
// from scratch; the DM springs them in one click from the same list.
//
//   dmTable.prepared = [{
//     id, name, note,                       // note: the DM's own reminder (when, where...)
//     groups: [{ monsterId, count, elite, name }],
//     terrain,                              // see battlemap TERRAINS
//     board: { size, terrain, obstacles, difficult } | null,   // the board as the DM left it
//     placements: { [enemyUid]: { x, y } }, // where each creature stands (uids as createEncounter makes them)
//     traps: [{ x, y, trap }],              // hidden traps (trap: see traps.js)
//     dmControlled: [enemyUid],             // creatures the DM will play
//     savedAt
//   }]
//
// The heroes are not saved: at launch the party of the moment takes its side of
// the board (places that a hero now fills are left for the DM or the game).
//
// Light on purpose (no bestiary, no combat engine): campaignStorage loads it.

import { normalizeTrap } from './traps';
import { normalizeBattleMap, TERRAINS } from './battlemap';

export const MAX_PREPARED = 30;
export const MAX_PREPARED_NAME = 60;
export const MAX_PREPARED_NOTE = 300;
export const MAX_GROUPS = 12;
const MAX_COUNT = 10;
export const MAX_TRAPS = 20;

// eslint-disable-next-line no-control-regex -- control characters are what it removes
const clean = (text, max) => (typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const ID = /^[\w:.-]{1,60}$/;
const isCell = c => c && Number.isInteger(c.x) && Number.isInteger(c.y);

export const normalizeGroup = g => {
  if (!g || typeof g !== 'object' || typeof g.monsterId !== 'string' || !ID.test(g.monsterId)) return null;
  const count = Math.max(1, Math.min(MAX_COUNT, Math.round(Number(g.count) || 1)));
  return { monsterId: g.monsterId, count, elite: Boolean(g.elite), name: clean(g.name, 40) };
};

const normalizeBoard = (board, terrain) => {
  if (!board || typeof board !== 'object') return null;
  const map = normalizeBattleMap({ ...board, terrain: board.terrain || terrain, tokens: {} });
  return map ? { size: map.size, terrain: map.terrain, obstacles: map.obstacles, difficult: map.difficult } : null;
};

/**
 * What a prepared fight and a board of the Library (customBoard.js) share: the
 * creatures (maybe none), the board, the places, the hidden traps and the
 * creatures the DM plays. Never null.
 */
export function normalizeLayout(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const groups = (Array.isArray(src.groups) ? src.groups : []).map(normalizeGroup).filter(Boolean).slice(0, MAX_GROUPS);
  const terrain = TERRAINS[src.terrain] ? src.terrain : 'open';
  const board = normalizeBoard(src.board, terrain);
  const placements = {};
  Object.entries(src.placements && typeof src.placements === 'object' ? src.placements : {}).forEach(([uid, cell]) => {
    if (ID.test(uid) && isCell(cell)) placements[uid] = { x: cell.x, y: cell.y };
  });
  const traps = (Array.isArray(src.traps) ? src.traps : [])
    .map(t => (isCell(t) && normalizeTrap(t.trap) ? { x: t.x, y: t.y, trap: normalizeTrap(t.trap) } : null))
    .filter(Boolean).slice(0, MAX_TRAPS);
  return {
    groups,
    terrain: board?.terrain || terrain,
    board,
    placements,
    traps,
    dmControlled: [...new Set((Array.isArray(src.dmControlled) ? src.dmControlled : []).filter(u => typeof u === 'string' && ID.test(u)))]
  };
}

/** A prepared fight as it should be (null when it is not one). */
export function normalizePrepared(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = clean(raw.name, MAX_PREPARED_NAME);
  const layout = normalizeLayout(raw);
  if (!name || !layout.groups.length) return null;
  return {
    id: typeof raw.id === 'string' && ID.test(raw.id) ? raw.id : `prep_${Number(raw.savedAt) || 0}`,
    name,
    note: clean(raw.note, MAX_PREPARED_NOTE),
    ...layout,
    savedAt: Number(raw.savedAt) || 0
  };
}

export const normalizePreparedList = list => (Array.isArray(list) ? list.map(normalizePrepared).filter(Boolean).slice(-MAX_PREPARED) : []);

let seq = 0;

/**
 * Save a prepared fight in the DM's table: a new one, or the one with the same id replaced.
 * @returns {{ ok: true, table, prepared } | { ok: false, error }}
 */
export function savePrepared(table, raw, at = Date.now()) {
  const id = typeof raw?.id === 'string' && ID.test(raw.id) ? raw.id : `prep_${at.toString(36)}${(seq++).toString(36)}`;
  const prepared = normalizePrepared({ ...raw, id, savedAt: at });
  if (!clean(raw?.name, MAX_PREPARED_NAME)) return { ok: false, error: 'Ponle un nombre al encuentro.' };
  if (!prepared) return { ok: false, error: 'El encuentro no tiene criaturas.' };
  const list = normalizePreparedList(table?.prepared);
  const exists = list.some(p => p.id === id);
  if (!exists && list.length >= MAX_PREPARED) return { ok: false, error: `Como mucho ${MAX_PREPARED} encuentros preparados: borra alguno.` };
  const next = exists ? list.map(p => (p.id === id ? prepared : p)) : [...list, prepared];
  return { ok: true, prepared, table: { ...table, prepared: next } };
}

export const removePrepared = (table, id) => ({ ...table, prepared: normalizePreparedList(table?.prepared).filter(p => p.id !== id) });

export const preparedById = (table, id) => normalizePreparedList(table?.prepared).find(p => p.id === id) || null;

/** "3 criaturas (2 Goblin, Jefe goblin élite) · bosque · 2 trampas" */
export function describePrepared(prep, nameOf = id => id) {
  const p = normalizePrepared(prep);
  if (!p) return '';
  const total = p.groups.reduce((n, g) => n + g.count, 0);
  const list = p.groups.map(g => `${g.count > 1 ? `${g.count} ` : ''}${g.name || nameOf(g.monsterId)}${g.elite ? ' élite' : ''}`).join(', ');
  const parts = [`${total} ${total === 1 ? 'criatura' : 'criaturas'} (${list})`, (TERRAINS[p.terrain]?.name || '').toLowerCase()];
  if (p.traps.length) parts.push(`${p.traps.length} ${p.traps.length === 1 ? 'trampa oculta' : 'trampas ocultas'}`);
  if (p.dmControlled.length) parts.push(`llevas ${p.dmControlled.length}`);
  return parts.filter(Boolean).join(' · ');
}
