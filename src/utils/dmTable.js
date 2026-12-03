// The table of a human DM: a campaign that a player directs online instead of
// Duncan (the AI). The host of the room is the DM: they have no character, they
// see everything, they narrate, whisper to one player and keep private notes.
// Duncan is off in these campaigns: the players' actions reach the chronicle as
// they are and the DM narrates what happens (the game still rolls the dice).
//
// Saved with the campaign (only in the DM's browser and their cloud copy; the
// notes and the whispers are never shared with the room as they are):
//
//   campaign.dmTable = {
//     enabled: true,              // a campaign "with a human DM"
//     notes: '',                  // the DM's private notes
//     whispers: [{ id, to, toName, text, at }],  // private messages to one player (to: player id)
//     asks: [...],                // rolls the DM asked for, waiting for their players (see dmRolls.js)
//     log: [...],                 // the DM's private log: secret rolls and hand-made changes (dmRolls.js, dmAdjust.js)
//     events: [...],              // the DM's own traps and events, for the search (traps.js; phase 3)
//     prepared: [...]             // fights prepared before the session (dmPrep.js; phase 4)
//   }
//
// The players get the pending asks without the outcome the DM may have decided
// (publicAsks); the notes, the log and the whispers stay with the DM.
// Each phase keeps its data here, in its own field with its own normalizer.
// Duncan as the DM's helper (phase 4, dmAssistant.js) is off unless the DM asks
// him something: what he writes only the DM sees, and it reaches the chronicle
// only if the DM publishes it (they may edit it first).

import { normalizeAsks, normalizeLog } from './dmRolls';
import { normalizeEvents } from './traps';
import { normalizePreparedList } from './dmPrep';

export const MAX_DM_NOTES = 20000;
export const MAX_NARRATION = 4000;
export const MAX_WHISPER = 500;
export const MAX_WHISPERS = 200;

// eslint-disable-next-line no-control-regex -- control characters (but new lines) are what it removes
const clean = (text, max) => (typeof text === 'string' ? text.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

const normalizeWhisper = w => {
  if (!w || typeof w !== 'object' || typeof w.to !== 'string' || !w.to) return null;
  const text = clean(w.text, MAX_WHISPER);
  if (!text) return null;
  return { id: String(w.id || `w_${Number(w.at) || 0}`), to: w.to, toName: clean(w.toName, 40), text, at: Number(w.at) || 0 };
};

/** A saved table as it should be (older campaigns: no human DM). */
export function normalizeDmTable(raw) {
  const table = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: table.enabled === true,
    notes: typeof table.notes === 'string' ? table.notes.slice(0, MAX_DM_NOTES) : '',
    whispers: Array.isArray(table.whispers) ? table.whispers.map(normalizeWhisper).filter(Boolean).slice(-MAX_WHISPERS) : [],
    asks: normalizeAsks(table.asks),
    log: normalizeLog(table.log),
    events: normalizeEvents(table.events),
    prepared: normalizePreparedList(table.prepared)
  };
}

/** Whether a campaign is played with a human DM. */
export const isHumanDm = campaign => campaign?.dmTable?.enabled === true;

export const setDmEnabled = (table, enabled) => ({ ...normalizeDmTable(table), enabled: Boolean(enabled) });

export const setDmNotes = (table, text) => ({ ...normalizeDmTable(table), notes: String(text || '').slice(0, MAX_DM_NOTES) });

let seq = 0;

/**
 * The DM whispers to one player.
 * @returns {{ ok: true, table, whisper } | { ok: false, error }}
 */
export function addWhisper(table, { to, toName = '', text, at = Date.now() }) {
  const body = clean(text, MAX_WHISPER);
  if (!to || typeof to !== 'string') return { ok: false, error: 'Elige a qué jugador le susurras.' };
  if (!body) return { ok: false, error: 'El susurro está vacío.' };
  const whisper = { id: `w_${at.toString(36)}${(seq++).toString(36)}`, to, toName: clean(toName, 40), text: body, at };
  const current = normalizeDmTable(table);
  return { ok: true, whisper, table: { ...current, whispers: [...current.whispers, whisper].slice(-MAX_WHISPERS) } };
}

/** A player's whispers, oldest first, as the session sends them ({ id, at, text }). */
export const whispersFor = (table, playerId) => normalizeDmTable(table).whispers
  .filter(w => w.to === playerId)
  .map(({ id, at, text }) => ({ id, at, text }));

/**
 * A line of the DM's narration for the chronicle (narrator style, see StoryStream).
 * @returns {object|null} null when there is nothing to say
 */
export function narrationMessage(text, dmName, timestamp) {
  const body = clean(text, MAX_NARRATION);
  if (!body) return null;
  return { sender: 'dm', by: clean(dmName, 40) || 'El DM', text: body, timestamp };
}

/**
 * A check rolled without a DC: the game rolls the d20 (with advantage or disadvantage
 * when the sheet says so) and the DM decides what it achieves.
 * @param rollDie (sides) => number
 * @returns {{ rolls: number[], natural, total, modifier }}
 */
export function rollOpenCheck({ modifier = 0, advantage = false, disadvantage = false, penalty = 0 }, rollDie) {
  const twice = Boolean(advantage) !== Boolean(disadvantage);
  const rolls = twice ? [rollDie(20), rollDie(20)] : [rollDie(20)];
  const natural = twice ? (advantage ? Math.max(...rolls) : Math.min(...rolls)) : rolls[0];
  const mod = (Number(modifier) || 0) - (Number(penalty) || 0);
  return { rolls, natural, modifier: mod, total: natural + mod };
}

const signed = n => (n >= 0 ? `+ ${n}` : `− ${Math.abs(n)}`);

/** "🎲 Brena tira Percepción: 14 + 3 = 17 (decide el DM)". */
export function describeOpenCheck(name, label, roll, { advantage = false } = {}) {
  const how = roll.rolls.length > 1 ? ` (${advantage ? 'ventaja' : 'desventaja'}: ${roll.rolls.join(' y ')})` : '';
  const crit = roll.natural === 20 ? ' ¡20 natural!' : roll.natural === 1 ? ' ¡1 natural!' : '';
  const shown = roll.modifier ? `${roll.natural} ${signed(roll.modifier)} = ${roll.total}` : `${roll.total}`;
  return `🎲 ${name} tira ${label}${how}: ${shown}.${crit} El DM decide qué consigue.`;
}

/** The places the players have not discovered yet (the DM sees them marked on their map). */
export function undiscoveredIds(world) {
  if (!world || !Array.isArray(world.knownNodeIds)) return [];
  return (world.mapNodes || []).filter(n => !world.knownNodeIds.includes(n.id)).map(n => n.id);
}

/** The DM sees the whole map: the world without the fog of war (see mapFog.js). */
export function dmMapView(world) {
  if (!world || !Array.isArray(world.knownNodeIds)) return world;
  const rest = { ...world };
  delete rest.knownNodeIds;
  delete rest.knownBy;
  return rest;
}

/**
 * A new campaign directed by a human DM: nobody in the party yet (the players create
 * their characters when they come into the room), Duncan off from the start.
 * @returns the fields for createNewCampaign (campaignStorage.js)
 */
export function dmCampaignStart(world, { title = '' } = {}) {
  return {
    world,
    party: { members: [], activeId: null, gold: 0, acquaintances: [] },
    dmTable: { ...normalizeDmTable(null), enabled: true },
    title: String(title || '').trim() || `${world?.name || 'Nueva aventura'} — con DM humano`,
    messages: [{
      sender: 'system',
      text: `🎭 Mesa con DM humano en ${world?.name || 'este mundo'}. Abre la sala online y comparte el código: cada jugador crea su personaje al entrar.`,
      timestamp: 'Inicio de campaña'
    }],
    suggestedActions: []
  };
}
