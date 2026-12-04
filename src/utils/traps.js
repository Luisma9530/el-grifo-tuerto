// Traps and events of a human DM (phase 3 of the human DM; see dmTable.js).
//
// A trap (or an event: a rockfall, a storm...) is plain data:
//
//   { id, kind: 'trap' | 'event', name, text, save: 'fue'|'des'|'con'|'int'|'sab'|'car'|null,
//     dc, damage: '2d6' | '', damageType, half: boolean, condition: id | null, custom?: true }
//
// The catalog is data/traps.js; the DM edits the DC, the damage and the save
// before springing one, and may write a custom event (free text + effect) that is
// saved with the campaign (`dmTable.events`) and comes up in the search like
// the catalog.
//
// Rules (the game rolls, the DM decides what and to whom):
//  - With a save: each target rolls it against the DC (its sheet, conditions
//    included). A failure takes the damage and the condition; a success takes
//    half the damage when `half`, nothing otherwise. Without a save it just happens.
//  - Conditions: in a fight (encounter.js) prone, restrained (escape: the DC),
//    and the rest until the target passes the save at the end of its turns (at
//    most TRAP_CONDITION_ROUNDS). Out of a fight only the lasting ones count
//    (poisoned, blinded, frightened, deafened: until a short rest); prone and
//    restrained pass at once and are only told. They are plain conditions, so a
//    spell that ends them (Lesser Restoration on oneself or on an ally it touches,
//    see spellcasting.cureWithSpell) or a DM adjustment removes them too.
//  - Hidden traps on the battle map (encounter.traps, see encounter.js): any
//    creature that steps on the square springs them, heroes and enemies alike.
//
// Pure functions; dice come from a `rollDie(sides)` callback.

import { TRAP_CATALOG } from '../data/traps';
import { parseDice } from './spellcasting';
import { rollSave, poisonExtra, abilityName, conditionName } from './conditions';
import { clampDC, DEFAULT_DC } from './checks';

export const TRAP_ABILITIES = ['fue', 'des', 'con', 'int', 'sab', 'car'];
export const TRAP_CONDITIONS = ['derribado', 'apresado', 'envenenado', 'cegado', 'asustado', 'ensordecido'];
/** Conditions that last out of a fight (until a short rest). */
export const LASTING_TRAP_CONDITIONS = ['envenenado', 'cegado', 'asustado', 'ensordecido'];
export const DAMAGE_TYPES = ['contundente', 'cortante', 'perforante', 'fuego', 'frío', 'relámpago', 'trueno', 'veneno', 'ácido', 'necrótico', 'radiante', 'psíquico', 'fuerza'];
export const TRAP_CONDITION_ROUNDS = 10;
export const MAX_CUSTOM_EVENTS = 60;
export const MAX_TRAP_NAME = 60;
export const MAX_TRAP_TEXT = 300;
/** Largest damage a trap may roll: 20 dice of up to d12, +50. */
const MAX_DICE = 20;

// eslint-disable-next-line no-control-regex -- control characters are what it removes
const clean = (text, max) => (typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const fold = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** "2d6", "1d8+2" or '' (no damage); anything else → '' . */
export function cleanDamage(value) {
  const text = String(value || '').replace(/\s+/g, '').toLowerCase();
  const parsed = parseDice(text);
  if (!parsed || parsed.count < 1 || parsed.count > MAX_DICE || ![4, 6, 8, 10, 12, 20].includes(parsed.sides) || parsed.bonus > 50) return '';
  return text;
}

let seq = 0;

/** A trap as it should be (null when it is not one). */
export function normalizeTrap(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = clean(raw.name, MAX_TRAP_NAME);
  if (!name) return null;
  const save = TRAP_ABILITIES.includes(raw.save) ? raw.save : null;
  const damage = cleanDamage(raw.damage);
  const condition = TRAP_CONDITIONS.includes(raw.condition) ? raw.condition : null;
  return {
    id: typeof raw.id === 'string' && /^[\w:.-]{1,60}$/.test(raw.id) ? raw.id : `ev_${(seq++).toString(36)}`,
    kind: raw.kind === 'event' ? 'event' : 'trap',
    name,
    text: clean(raw.text, MAX_TRAP_TEXT),
    save,
    dc: clampDC(Number(raw.dc) || DEFAULT_DC),
    damage,
    damageType: damage ? (DAMAGE_TYPES.includes(raw.damageType) ? raw.damageType : 'contundente') : '',
    half: Boolean(save && damage && raw.half),
    condition,
    ...(raw.custom ? { custom: true } : {})
  };
}

/** The custom events saved with the campaign. */
export const normalizeEvents = list => (Array.isArray(list) ? list.map(e => normalizeTrap({ ...e, custom: true })).filter(Boolean).slice(-MAX_CUSTOM_EVENTS) : []);

/** The catalog and the campaign's own events whose name (or text) matches; custom ones first. */
export function searchTraps(query = '', custom = []) {
  const q = fold(query).trim();
  const all = [...normalizeEvents(custom), ...TRAP_CATALOG.map(normalizeTrap)];
  return q ? all.filter(t => fold(t.name).includes(q) || fold(t.text).includes(q)) : all;
}

/**
 * Save a custom event in the DM's table (a new one, or the same name replaced).
 * @returns {{ ok: true, table, event } | { ok: false, error }}
 */
export function saveCustomEvent(table, raw) {
  const event = normalizeTrap({ ...raw, id: `ev_${Date.now().toString(36)}${(seq++).toString(36)}`, custom: true });
  if (!event) return { ok: false, error: 'Ponle un nombre al evento.' };
  if (!event.damage && !event.condition && !event.text) return { ok: false, error: 'Describe lo que pasa o dale un efecto (daño o estado).' };
  const others = normalizeEvents(table?.events).filter(e => fold(e.name) !== fold(event.name));
  return { ok: true, event, table: { ...table, events: [...others, event].slice(-MAX_CUSTOM_EVENTS) } };
}

export const removeCustomEvent = (table, id) => ({ ...table, events: normalizeEvents(table?.events).filter(e => e.id !== id) });

/** "salvación de Destreza CD 13 · 2d6 perforante (mitad si la supera) · derribado" */
export function describeTrap(trap) {
  const t = normalizeTrap(trap);
  if (!t) return '';
  const parts = [];
  parts.push(t.save ? `salvación de ${abilityName(t.save)} CD ${t.dc}` : 'sin salvación');
  if (t.damage) parts.push(`${t.damage} ${t.damageType}${t.half ? ' (mitad si la supera)' : ''}`);
  if (t.condition) parts.push(conditionName(t.condition).toLowerCase());
  return parts.join(' · ');
}

/**
 * The condition a trap gives in a fight, as a spec of createCondition (conditions.js).
 */
export function trapConditionSpec(trap) {
  if (!trap?.condition) return null;
  if (trap.condition === 'derribado') return { id: 'derribado' };
  if (trap.condition === 'apresado') return { id: 'apresado', duration: { escape: trap.dc }, keepsWithoutSource: true };
  return { id: trap.condition, duration: { save: { ability: trap.save || 'con', dc: trap.dc }, maxRounds: TRAP_CONDITION_ROUNDS } };
}

/**
 * Roll a trap against one creature (no state changes).
 * @param saveBonus  its saving throw bonus for the trap's ability (with cover, if any)
 * @returns {{ save: object|null, saved: boolean, amount: number, rolled: number, conditionApplies: boolean, text: string }}
 *   text: "salvación de Destreza 14+2 = 16 vs CD 13 → la supera (3 de daño perforante)"
 */
export function rollTrap(creature, trap, saveBonus, rollDie) {
  const t = normalizeTrap(trap);
  const save = t.save ? rollSave(creature, t.save, saveBonus, t.dc, rollDie, poisonExtra({ conditions: [t.condition], damageTypes: [t.damageType] })) : null;
  const saved = Boolean(save?.success);
  const parsed = t.damage ? parseDice(t.damage) : null;
  const rolled = parsed ? Array.from({ length: parsed.count }, () => rollDie(parsed.sides)).reduce((a, b) => a + b, 0) + parsed.bonus : 0;
  const amount = saved ? (t.half ? Math.floor(rolled / 2) : 0) : rolled;
  const conditionApplies = Boolean(t.condition) && !saved;
  const verdict = save ? `salvación de ${abilityName(t.save)} ${save.text} → ${saved ? 'la supera' : 'falla'}` : '';
  const hurt = parsed ? `${amount} de daño ${t.damageType}` : '';
  const text = [verdict, hurt].filter(Boolean).join(' · ') || 'le alcanza';
  return { save, saved, amount, rolled, conditionApplies, text };
}
