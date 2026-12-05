// Launching a prepared fight of a human DM (phase 4; see dmPrep.js and dmCombat.js),
// or a fight on a custom board of the Library (customBoard.js).
// Apart from dmCombat.js because it needs the bestiary (big), which only the DM's
// setup screens load.
//
// Pure functions; dice come from a `rollDie(sides)` callback.

import { getMonster, eliteVersion } from './bestiary';
import { normalizePrepared } from './dmPrep';
import { normalizeCustomBoard } from './customBoard';
import { draftFight, placeInDraft } from './dmCombat';
import { placeTrap } from './encounter';
import { normalizeBattleMap, squaresForSize } from './battlemap';

/** The EncounterBuilder groups of a prepared fight or a board (creatures no longer in the bestiary are left out). */
export function layoutGroups(groups) {
  return (groups || []).map(g => {
    const monster = getMonster(g.monsterId);
    if (!monster) return null;
    return { monster: g.elite ? eliteVersion(monster) : monster, count: g.count, ...(g.elite ? { elite: true } : {}), ...(g.name ? { name: g.name } : {}) };
  }).filter(Boolean);
}

/** The EncounterBuilder groups of a prepared fight (creatures no longer in the bestiary are left out). */
export function preparedGroups(prep) {
  const p = normalizePrepared(prep);
  return p ? layoutGroups(p.groups) : [];
}

/**
 * The draft of a layout (normalized: see dmPrep.normalizeLayout) with these groups:
 * its board, its creatures where the DM left them, its hidden traps and the
 * creatures the DM plays. The party of the moment takes its side of the board.
 */
function draftOnLayout(p, groups, heroes, rollDie, seed) {
  let draft = draftFight(groups, heroes, { terrain: p.terrain, seed, ...(p.board ? { size: p.board.size } : {}) }, rollDie);
  let missing = 0;
  if (p.board) {
    // The creatures first on their squares, the heroes on the free side (never on a trap)
    const sizes = Object.fromEntries(draft.enemies.map(e => [e.uid, squaresForSize(e.size)]).filter(([, n]) => n > 1));
    const enemyUids = draft.enemies.map(e => e.uid).filter(uid => p.placements[uid]);
    const tokens = Object.fromEntries(enemyUids.map(uid => [uid, { ...p.placements[uid], side: 'enemy', ...(sizes[uid] ? { size: sizes[uid] } : {}) }]));
    const trapRocks = p.traps.map(t => ({ x: t.x, y: t.y, kind: 'rock' }));
    const map = normalizeBattleMap({ ...p.board, obstacles: [...p.board.obstacles, ...trapRocks], tokens }, {
      heroUids: (draft.heroIds || []), enemyUids, sizes
    });
    // (the traps were rocks only while placing)
    if (map) draft = { ...draft, map: { ...map, obstacles: p.board.obstacles } };
    missing += enemyUids.filter(uid => !draft.map.tokens[uid]).length;
  } else {
    Object.entries(p.placements).forEach(([uid, cell]) => {
      const res = placeInDraft(draft, uid, cell);
      if (res.ok) draft = res.draft; else if (draft.enemies.some(e => e.uid === uid)) missing++;
    });
  }
  p.traps.forEach(t => {
    const res = placeTrap(draft, { x: t.x, y: t.y }, t.trap);
    if (res.ok) draft = res.encounter; else missing++;
  });
  const uids = new Set(draft.enemies.map(e => e.uid));
  draft = { ...draft, dmControlled: p.dmControlled.filter(u => uids.has(u)) };
  return { draft, groups, missing };
}

/**
 * Launch a prepared fight: the draft of DmFightSetup with its board, its creatures
 * where the DM left them, its hidden traps and the creatures the DM plays. The
 * party of the moment takes its side of the board; a place a hero now fills (or a
 * creature that is not in the bestiary any more) is left for the DM to fix.
 * @returns {{ draft, groups, missing: number }}  missing: creatures and traps that could not be put back
 */
export function draftFromPrepared(prep, heroes, rollDie, seed = 1) {
  const p = normalizePrepared(prep);
  const groups = p ? layoutGroups(p.groups) : [];
  if (!p || !groups.length) return { draft: null, groups: [], missing: 0 };
  return draftOnLayout(p, groups, heroes, rollDie, seed);
}

/**
 * A fight on a custom board (customBoard.js): with its own creatures, or with
 * `groups` chosen now (EncounterBuilder groups): then only the board and its
 * hidden traps are used (the board's places and the creatures it says the DM
 * plays were for its own creatures). A board without creatures and no `groups`
 * gives a board with only the heroes (the editor).
 * @returns {{ draft, groups, missing }} (draft null if it is not a board)
 */
export function draftFromBoard(raw, heroes, rollDie, seed = 1, { groups: chosen = null } = {}) {
  const b = normalizeCustomBoard(raw);
  if (!b) return { draft: null, groups: [], missing: 0 };
  if (chosen) return draftOnLayout({ ...b, placements: {}, dmControlled: [] }, chosen, heroes, rollDie, seed);
  return draftOnLayout(b, layoutGroups(b.groups), heroes, rollDie, seed);
}
