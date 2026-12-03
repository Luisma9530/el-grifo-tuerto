// Combat and traps of a human DM (phase 3 of the human DM; see dmTable.js).
//
// The DM sets up a fight with creatures of the bestiary (EncounterBuilder): the
// game makes the board of the place and rolls the initiative (a draft only the
// DM sees), the DM places each creature on a free square of the board (or lets
// the game do it: «Colocar solos»), may mark which ones they will play and hide
// traps on squares, and starts it. During the fight (encounter.js, «The fight of
// a human DM»): the DM takes and gives back creatures, plays their turns, adds
// reinforcements, takes a creature out, changes its hit points, springs traps
// and events on the heroes and ends the fight when the story says so.
//
// The DM sees everything; the players get the fight through `publicFight`
// (dmFightView.js, small so the players' screen doesn't load the combat engine).
//
// Out of a fight the DM springs a trap or an event on one or more characters
// (`springTrapOutside`): each rolls their save with their sheet; the damage and
// the lasting conditions go to the party (as the DM's changes by hand: at 0 HP,
// unconscious until somebody heals them).
//
// Prepared fights (phase 4, dmPrep.js): a draft is saved as a prepared fight
// (`preparedFromDraft`) and turned back into a draft at launch with the party of
// the moment (dmPrepLaunch.js: it needs the bestiary, which this file doesn't load).
//
// Pure functions; dice come from a `rollDie(sides)` callback.

import {
  createEncounter, runEnemyTurns, playerSaveBonus, hiddenTrapOn
} from './encounter';
import { normalizeBattleMap, isFree, squaresForSize, footprint, inBounds } from './battlemap';
import { normalizeTrap, rollTrap, LASTING_TRAP_CONDITIONS } from './traps';
import { applyDmAdjustment } from './dmAdjust';
import { memberById, updateMember } from './party';
import { applyConditionChanges, conditionName } from './conditions';

const names = list => (list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list[list.length - 1]}` : list[0] || '');

// ---------------------------------------------------------------------------
// Setting up a fight
// ---------------------------------------------------------------------------

/**
 * A fight the DM is setting up: the board and the initiative are ready, the
 * creatures still off the board (`unplacedEnemies`).
 * @param groups  [{ monster, count, name?, elite? }] (EncounterBuilder, elite stat blocks applied)
 * @param heroes  the party's sheets
 * @param {{ terrain, seed }} battlefield  see createBattleMap
 */
export function draftFight(groups, heroes, battlefield, rollDie) {
  const encounter = createEncounter(groups, heroes, rollDie, { battlefield });
  const tokens = Object.fromEntries(Object.entries(encounter.map.tokens).filter(([, t]) => t.side === 'hero'));
  return { ...encounter, byDm: true, dmControlled: [], traps: [], map: { ...encounter.map, tokens } };
}

/** The creatures of a draft that are not on the board yet. */
export const unplacedEnemies = draft => (draft?.enemies || []).filter(e => !draft.map?.tokens?.[e.uid]);

const spotFor = (enemy, cell) => {
  const n = squaresForSize(enemy.size);
  return n > 1 ? { x: cell.x, y: cell.y, size: n } : { x: cell.x, y: cell.y };
};
const onTrap = (draft, spot) => footprint(spot).some(c => hiddenTrapOn(draft, c));

/**
 * Put (or move) a creature on a square of the draft: every square it fills must be
 * on the board and free (no obstacle, creature or trap).
 * @returns {{ ok: true, draft } | { ok: false, error }}
 */
export function placeInDraft(draft, uid, cell) {
  const enemy = draft?.enemies?.find(e => e.uid === uid);
  if (!enemy) return { ok: false, error: 'Elige una criatura.' };
  if (!cell || !inBounds(draft.map, cell)) return { ok: false, error: 'Esa casilla no está en el tablero.' };
  const spot = spotFor(enemy, cell);
  if (!isFree(draft.map, spot, uid) || onTrap(draft, spot)) return { ok: false, error: `${enemy.name} no cabe ahí.` };
  const token = { x: spot.x, y: spot.y, side: 'enemy', ...(spot.size ? { size: spot.size } : {}) };
  return { ok: true, draft: { ...draft, map: { ...draft.map, tokens: { ...draft.map.tokens, [uid]: token } } } };
}

/** Take a creature off the board of the draft. */
export function unplaceInDraft(draft, uid) {
  if (!draft?.map?.tokens?.[uid] || draft.map.tokens[uid].side !== 'enemy') return draft;
  const tokens = { ...draft.map.tokens };
  delete tokens[uid];
  return { ...draft, map: { ...draft.map, tokens } };
}

/**
 * «Colocar solos»: the game places the creatures at their side of the board
 * (`all`: every one again; otherwise only those still off the board).
 */
export function autoPlace(draft, { all = false } = {}) {
  let map = draft.map;
  if (all) map = { ...map, tokens: Object.fromEntries(Object.entries(map.tokens).filter(([, t]) => t.side === 'hero')) };
  const heroUids = Object.keys(map.tokens).filter(u => map.tokens[u].side === 'hero');
  const sizes = Object.fromEntries(draft.enemies.map(e => [e.uid, squaresForSize(e.size)]).filter(([, n]) => n > 1));
  // (a creature never lands on a hidden trap: those squares count as taken while placing)
  const traps = (draft.traps || []).filter(t => !t.sprung);
  const blocked = { ...map, obstacles: [...map.obstacles, ...traps.map(t => ({ x: t.x, y: t.y, kind: 'rock' }))] };
  const placed = normalizeBattleMap(blocked, { heroUids, enemyUids: draft.enemies.map(e => e.uid), sizes });
  if (!placed) return draft;
  return { ...draft, map: { ...placed, obstacles: map.obstacles } };
}

/** The DM will play this creature of the draft (or the AI will). */
export const toggleDraftControl = (draft, uid) => ({
  ...draft,
  dmControlled: (draft.dmControlled || []).includes(uid) ? draft.dmControlled.filter(u => u !== uid) : [...(draft.dmControlled || []), uid]
});

/**
 * Start the fight of a draft: the creatures still off the board are placed by the
 * game and the turns run until a hero (or a creature the DM plays) has to act.
 * @param heroes  the party's sheets now
 * @returns {{ encounter, heroes }}
 */
export function startDraft(draft, heroes, rollDie) {
  const ready = unplacedEnemies(draft).length ? autoPlace(draft) : draft;
  const encounter = {
    ...ready,
    log: [...ready.log, { round: 1, kind: 'info', text: '🎭 Este combate lo ha preparado el DM.' }]
  };
  const after = runEnemyTurns(encounter, heroes, rollDie);
  return { encounter: after.encounter, heroes: after.heroes };
}

// ---------------------------------------------------------------------------
// Traps and events out of a fight
// ---------------------------------------------------------------------------

/**
 * The DM springs a trap or an event on some characters (out of a fight).
 * @returns {{ ok: true, party, text } | { ok: false, error }}  text: the line for the chronicle
 */
export function springTrapOutside(party, trapData, targetIds, rollDie) {
  const trap = normalizeTrap(trapData);
  if (!trap) return { ok: false, error: 'Elige una trampa o un evento.' };
  const ids = [...new Set(Array.isArray(targetIds) ? targetIds : [])].filter(id => memberById(party, id));
  if (!ids.length) return { ok: false, error: 'Elige a quién le pasa.' };
  let next = party;
  const lines = [];
  ids.forEach(id => {
    const sheet = memberById(next, id);
    const result = rollTrap(sheet, trap, trap.save ? playerSaveBonus(sheet, trap.save) : 0, rollDie);
    const extra = [];
    if (result.amount > 0) {
      const hurt = applyDmAdjustment(next, { type: 'hp', targets: [id], amount: -result.amount });
      if (hurt.ok) {
        next = hurt.party;
        if (!(Number(memberById(next, id).hp) > 0)) extra.push('cae inconsciente');
      }
    }
    if (result.conditionApplies && Number(memberById(next, id).hp) > 0) {
      if (LASTING_TRAP_CONDITIONS.includes(trap.condition)) {
        const changed = applyConditionChanges(memberById(next, id), [{ id: trap.condition, action: 'add', duration: { rest: 'short' } }]);
        if (changed.applied.length) {
          next = updateMember(next, id, { ...changed.character, gold: next.gold });
          extra.push(`queda ${conditionName(trap.condition).toLowerCase()} hasta un descanso`);
        }
      } else {
        extra.push(trap.condition === 'derribado' ? 'acaba en el suelo' : 'queda atrapado un momento');
      }
    }
    lines.push(`${sheet.name}: ${result.text}${extra.length ? ` y ${names(extra)}` : ''}`);
  });
  const text = `⚙️ ${trap.name}${trap.text ? ` — ${trap.text}` : ''} ${lines.join('; ')}.`;
  return { ok: true, party: next, text };
}


// ---------------------------------------------------------------------------
// In the middle of a fight
// ---------------------------------------------------------------------------

/**
 * The DM puts a creature somewhere else on the board (reinforcements that came
 * in at the wrong side, a creature the story moves): no movement spent and no
 * opportunity attacks. Only on free squares without a hidden trap.
 * @returns {{ ok: true, encounter } | { ok: false, error }}
 */
export function moveEnemyByDm(encounter, uid, cell) {
  const enemy = encounter?.enemies?.find(e => e.uid === uid && e.status === 'active');
  if (!enemy || !encounter.map?.tokens?.[uid]) return { ok: false, error: 'Elige una criatura en pie.' };
  const res = placeInDraft(encounter, uid, cell);
  if (!res.ok) return res;
  return { ok: true, encounter: { ...res.draft, log: [...encounter.log, { round: encounter.round, kind: 'info', text: `🎭 El DM coloca a ${enemy.name} en otro sitio del tablero.` }] } };
}

// ---------------------------------------------------------------------------
// Prepared fights (phase 4)
// ---------------------------------------------------------------------------

/**
 * A draft (DmFightSetup) as a prepared fight to save (see dmPrep.js).
 * @param groups  the EncounterBuilder groups of the draft (elite stat blocks applied)
 * @param {{ id?, name, note? }} meta
 */
export function preparedFromDraft(draft, groups, { id = null, name = '', note = '' } = {}) {
  const placements = {};
  Object.entries(draft?.map?.tokens || {}).forEach(([uid, t]) => { if (t.side === 'enemy') placements[uid] = { x: t.x, y: t.y }; });
  const map = draft?.map;
  return {
    ...(id ? { id } : {}),
    name,
    note,
    groups: (groups || []).filter(g => g?.monster?.id).map(g => ({ monsterId: g.monster.id, count: g.count || 1, elite: Boolean(g.elite), name: g.name || '' })),
    terrain: map?.terrain || 'open',
    board: map ? { size: map.size, terrain: map.terrain, obstacles: map.obstacles, difficult: map.difficult } : null,
    placements,
    traps: (draft?.traps || []).filter(t => !t.sprung).map(t => ({ x: t.x, y: t.y, trap: t.trap })),
    dmControlled: [...(draft?.dmControlled || [])]
  };
}

/**
 * Stand-in heroes to prepare a fight before anybody has a character (a new table):
 * `count` heroes of `level`, only to pick the creatures for that level and to see
 * their side of the board. They are never saved.
 */
export function placeholderHeroes(count = 4, level = 1) {
  const n = Math.max(1, Math.min(4, Math.round(Number(count) || 4)));
  const lvl = Math.max(1, Math.min(20, Math.round(Number(level) || 1)));
  return Array.from({ length: n }, (_, i) => ({
    id: `prep-hero-${i + 1}`, name: `Héroe ${i + 1}`, level: lvl, hp: 10, maxHp: 10, ac: 14,
    stats: { fue: 10, des: 10, con: 10, int: 10, sab: 10, car: 10 }, conditions: [], inventory: [], spells: [], placeholder: true
  }));
}
