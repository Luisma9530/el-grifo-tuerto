// The rolls a human DM asks for (see dmTable.js). The DM picks one or more
// characters, what they roll (a skill, an ability check or a saving throw), the
// DC (the scale of checks.js, 5-30) and, if they want, Advantage or Disadvantage.
//
// · Asked rolls wait in `dmTable.asks` until the player taps «Tirar» (or the DM
//   rolls them: «Tirar ya», for a player who is away). The game rolls the d20 with
//   the sheet (conditions and armor apply as in every other check) and the line
//   goes to the chronicle that everybody reads.
// · The DM may decide the outcome beforehand (`forced: 'success' | 'fail'`). The
//   dice are rolled again until they give that outcome, so the player sees an
//   ordinary roll. `forced` is the DM's alone: the players get the asks without it
//   (publicAsks).
// · A secret roll is rolled at once for the DM (Perception, Insight...): it never
//   reaches the chronicle; the DM reads it in their private log (`dmTable.log`).
//
// Data saved with the campaign (inside dmTable):
//
//   asks: [{ id, characterId, kind: 'skill' | 'ability' | 'save', key, dc,
//            mode: 'normal' | 'advantage' | 'disadvantage', forced: null | 'success' | 'fail', at }]
//   log:  [{ id, kind: 'secret' | 'adjust', text, at }]      the DM's private log, newest last
//
// key: the skill id (SKILLS of srd.js) or the ability id ('fue', 'des'...).
// Pure functions: the dice come as `rollDie(sides)`.

import { SKILLS, ABILITIES } from '../data/srd';
import { clampDC, dcBand, DEFAULT_DC } from './checks';
import { checkModifiers, saveModifiers, rollD20 } from './conditions';
import { skillModifier, abilityModifier } from './characterBuilder';

export const ROLL_KINDS = ['skill', 'ability', 'save'];
export const ROLL_MODES = ['normal', 'advantage', 'disadvantage'];
export const FORCED_OUTCOMES = ['success', 'fail'];
export const MAX_ASKS = 24;
export const MAX_LOG = 100;
/** Rolls tried to reach the outcome the DM decided before building one by hand. */
const FORCE_TRIES = 60;
/** Why the roll has Advantage or Disadvantage, when the DM gives it. */
export const DM_REASON = 'la da el DM';

const ABILITY_IDS = ABILITIES.map(a => a.id);
const abilityLabel = id => ABILITIES.find(a => a.id === id)?.name || id;

/** What is rolled: { kind, skillId, ability, label } or null when it makes no sense. */
export function rollSpec({ kind, key } = {}) {
  if (kind === 'skill') {
    const skill = SKILLS.find(s => s.id === key);
    return skill ? { kind, skillId: skill.id, ability: skill.ability, label: skill.name } : null;
  }
  if ((kind === 'ability' || kind === 'save') && ABILITY_IDS.includes(key)) {
    return { kind, skillId: null, ability: key, label: kind === 'save' ? `salvación de ${abilityLabel(key)}` : abilityLabel(key) };
  }
  return null;
}

let seq = 0;
const nextId = (prefix, at) => `${prefix}_${Number(at || 0).toString(36)}${(seq++).toString(36)}`;

const normalizeAsk = a => {
  if (!a || typeof a !== 'object' || typeof a.characterId !== 'string' || !a.characterId) return null;
  if (!rollSpec(a)) return null;
  return {
    id: String(a.id || nextId('a', a.at)),
    characterId: a.characterId,
    kind: a.kind,
    key: a.key,
    dc: clampDC(a.dc) ?? DEFAULT_DC,
    mode: ROLL_MODES.includes(a.mode) ? a.mode : 'normal',
    forced: FORCED_OUTCOMES.includes(a.forced) ? a.forced : null,
    at: Number(a.at) || 0
  };
};

const normalizeEntry = e => {
  if (!e || typeof e !== 'object' || typeof e.text !== 'string' || !e.text.trim()) return null;
  return { id: String(e.id || nextId('l', e.at)), kind: e.kind === 'secret' ? 'secret' : 'adjust', text: e.text.slice(0, 400), at: Number(e.at) || 0 };
};

export const normalizeAsks = list => (Array.isArray(list) ? list.map(normalizeAsk).filter(Boolean).slice(-MAX_ASKS) : []);
export const normalizeLog = list => (Array.isArray(list) ? list.map(normalizeEntry).filter(Boolean).slice(-MAX_LOG) : []);

/** A line in the DM's private log. */
export function addLogEntry(table, kind, text, at = Date.now()) {
  const entry = normalizeEntry({ id: nextId('l', at), kind, text, at });
  if (!entry) return table;
  return { ...table, log: [...normalizeLog(table?.log), entry].slice(-MAX_LOG) };
}

/**
 * The DM asks one or more characters for a roll.
 * @returns {{ ok: true, table, asks } | { ok: false, error }}
 */
export function createAsks(table, { characterIds = [], kind, key, dc = DEFAULT_DC, mode = 'normal', forced = null }, at = Date.now()) {
  const ids = [...new Set((characterIds || []).filter(id => typeof id === 'string' && id))];
  if (!ids.length) return { ok: false, error: 'Elige a quién le pides la tirada.' };
  if (!rollSpec({ kind, key })) return { ok: false, error: 'Elige qué tiene que tirar.' };
  const current = normalizeAsks(table?.asks);
  if (current.length + ids.length > MAX_ASKS) return { ok: false, error: 'Hay demasiadas tiradas pendientes: resuelve o anula alguna antes.' };
  const asks = ids.map(characterId => normalizeAsk({ id: nextId('a', at), characterId, kind, key, dc, mode, forced, at }));
  return { ok: true, asks, table: { ...table, asks: [...current, ...asks] } };
}

/** The pending ask with that id, or null. */
export const askById = (table, askId) => normalizeAsks(table?.asks).find(a => a.id === askId) || null;

/** The DM changes their mind about the outcome of a pending roll (null: the dice decide). */
export function setAskForced(table, askId, forced) {
  const value = FORCED_OUTCOMES.includes(forced) ? forced : null;
  return { ...table, asks: normalizeAsks(table?.asks).map(a => (a.id === askId ? { ...a, forced: value } : a)) };
}

/** The DM withdraws a pending roll. */
export const cancelAsk = (table, askId) => ({ ...table, asks: normalizeAsks(table?.asks).filter(a => a.id !== askId) });

/** The asks as the players get them: who, what, the DC and the mode (never `forced`). */
export const publicAsks = table => normalizeAsks(table?.asks).map(({ id, characterId, kind, key, dc, mode }) => ({ id, characterId, kind, key, dc, mode, label: rollSpec({ kind, key }).label }));

const saveBonus = (character, ability) => abilityModifier(character?.stats?.[ability] ?? 10)
  + ((character?.savingThrows || []).includes(ability) ? Number(character.proficiencyBonus) || 2 : 0);

/**
 * Roll once with the sheet: conditions and armor give Advantage / Disadvantage as
 * everywhere else, plus the DM's. A natural 20 always succeeds and a natural 1 always
 * fails (as every other d20 test of the game).
 * @returns {{ label, rolls, natural, modifier, total, dc, success, advantage, disadvantage, autoFail }}
 */
export function rollWithSheet(character, { kind, key, dc = DEFAULT_DC, mode = 'normal' }, rollDie, { ignoreAutoFail = false } = {}) {
  const spec = rollSpec({ kind, key });
  if (!spec) return null;
  const target = clampDC(dc) ?? DEFAULT_DC;
  const mods = kind === 'save' ? saveModifiers(character || {}, spec.ability) : checkModifiers(character || {}, { ability: spec.ability, skillId: spec.skillId });
  const advantage = [...mods.advantage, ...(mode === 'advantage' ? [DM_REASON] : [])];
  const disadvantage = [...mods.disadvantage, ...(mode === 'disadvantage' ? [DM_REASON] : [])];
  const base = { label: spec.label, dc: target, advantage, disadvantage };
  if (mods.autoFail && !ignoreAutoFail) return { ...base, rolls: [], natural: null, modifier: 0, total: null, success: false, autoFail: mods.autoFail };
  const bonus = kind === 'save' ? saveBonus(character, spec.ability) : kind === 'skill' ? skillModifier(character, spec.skillId) : abilityModifier(character?.stats?.[spec.ability] ?? 10);
  const roll = rollD20(rollDie, { advantage, disadvantage });
  const modifier = bonus - (mods.penalty || 0);
  const total = roll.raw + modifier;
  const success = roll.raw === 20 || (roll.raw !== 1 && total >= target);
  return { ...base, rolls: roll.rolls, natural: roll.raw, mode: roll.mode, modifier, total, success, autoFail: null };
}

/**
 * Roll for an ask, with the outcome the DM decided if they did: the dice are rolled
 * until they give it (so it looks like any roll); if luck never gets there, a natural
 * 20 (success) or 1 (failure) is used, which always do.
 */
export function rollAsk(character, ask, rollDie) {
  const forced = FORCED_OUTCOMES.includes(ask.forced) ? ask.forced === 'success' : null;
  if (forced === null) return rollWithSheet(character, ask, rollDie);
  for (let i = 0; i < FORCE_TRIES; i++) {
    const result = rollWithSheet(character, ask, rollDie, { ignoreAutoFail: forced });
    if (result.success === forced) return result;
  }
  const result = rollWithSheet(character, ask, () => (forced ? 20 : 1), { ignoreAutoFail: forced });
  return { ...result, success: forced };
}

/** "Percepción", "salvación de Destreza"... */
export const askLabel = ask => rollSpec(ask)?.label || 'una prueba';

const listNames = list => (list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list[list.length - 1]}` : list[0] || 'nadie');

/** The chronicle line when the DM asks: "🎲 El DM pide una tirada de Percepción con ventaja (CD 15) a Brena y Tor." */
export function describeAsks(asks, nameOf = id => id) {
  const ask = asks?.[0];
  if (!ask) return '';
  const how = ask.mode === 'advantage' ? ' con ventaja' : ask.mode === 'disadvantage' ? ' con desventaja' : '';
  return `🎲 El DM pide una tirada de ${askLabel(ask)}${how} (CD ${ask.dc}) a ${listNames(asks.map(a => nameOf(a.characterId)).filter(Boolean))}.`;
}

const signed = n => (n >= 0 ? `+ ${n}` : `− ${Math.abs(n)}`);

/** "🎲 Brena tira Percepción con ventaja (la da el DM): 14 y 9 → 14 + 3 = 17 contra CD 15 (media): ¡éxito!" */
export function describeDmRoll(name, result) {
  if (!result) return '';
  const against = `CD ${result.dc} (${dcBand(result.dc)})`;
  if (result.autoFail) return `🎲 ${name} tira ${result.label} contra ${against}: falla automáticamente (${result.autoFail}).`;
  const how = result.mode === 'advantage' ? ` con ventaja (${result.advantage.join(', ')})`
    : result.mode === 'disadvantage' ? ` con desventaja (${result.disadvantage.join(', ')})`
      : result.advantage.length && result.disadvantage.length ? ' (ventaja y desventaja se anulan)' : '';
  const dice = result.rolls.length > 1 ? `${result.rolls.join(' y ')} → ` : '';
  const shown = result.modifier ? `${result.natural} ${signed(result.modifier)} = ${result.total}` : `${result.total}`;
  const crit = result.natural === 20 ? ' ¡20 natural!' : result.natural === 1 ? ' ¡1 natural!' : '';
  return `🎲 ${name} tira ${result.label}${how}: ${dice}${shown} contra ${against}: ${result.success ? '¡éxito!' : 'fallo.'}${crit}`;
}

/**
 * A pending ask is rolled (by its player or by the DM): it leaves the list.
 * @param character the sheet of `ask.characterId`
 * @returns {{ ok: true, table, result, text } | { ok: false, error }}
 */
export function answerAsk(table, askId, character, rollDie) {
  const ask = askById(table, askId);
  if (!ask) return { ok: false, error: 'Esa tirada ya no está pendiente.' };
  if (!character || character.id !== ask.characterId) return { ok: false, error: 'Esa tirada es de otro personaje.' };
  const result = rollAsk(character, ask, rollDie);
  return { ok: true, result, text: describeDmRoll(character.name, result), table: cancelAsk(table, askId) };
}

/**
 * A secret roll: the game rolls it now for the DM and only their log keeps it.
 * @returns {{ ok: true, table, result, text } | { ok: false, error }}
 */
export function secretRoll(table, character, { kind, key, dc = DEFAULT_DC, mode = 'normal' }, rollDie, at = Date.now()) {
  if (!character) return { ok: false, error: 'Elige por quién tiras.' };
  const result = rollWithSheet(character, { kind, key, dc, mode }, rollDie);
  if (!result) return { ok: false, error: 'Elige qué tiras.' };
  const text = `🤫 ${describeDmRoll(character.name, result).replace(/^🎲 /, '')}`;
  return { ok: true, result, text, table: addLogEntry(table, 'secret', text, at) };
}
