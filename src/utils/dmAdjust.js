// What a human DM may change by hand (see dmTable.js), to fix a mistake or because
// the story says so: the party's gold, items, experience, hit points and
// conditions. Never the base statistics (abilities, AC, maximum HP, level...):
// those are the player's and the rules'.
//
//   { type: 'gold', amount }                          + gives, − takes (the common purse, never below 0)
//   { type: 'xp', targets, amount }                   + gives, − takes (never below 0; nobody loses a level)
//   { type: 'hp', targets, amount }                   + heals (up to the maximum), − hurts (down to 0)
//   { type: 'condition', targets, id, action: 'add' | 'remove', duration?: 'long' | 'permanent' }
//   { type: 'giveItem', targets, key?, name? }        an SRD item ("weapon:longsword") or a made-up one (a name)
//   { type: 'takeItem', targets: [memberId], itemId } one unit (a potion of a stack) or the whole item
//
// targets: member ids. A member brought to 0 HP falls unconscious (as in a fight,
// see encounter.js) until someone heals them; the DM decides what happens next.
// Pure functions: they return a new party and the line for the chronicle.

import { WEAPONS } from '../data/weapons';
import { ARMORS } from '../data/armor';
import { POTIONS, GEAR } from '../data/gear';
import { memberById, updateMember } from './party';
import { roundCoins, formatCoins, makeItem, addItem } from './items';
import { addXp, xpOf, canLevelUp } from './leveling';
import {
  CONDITIONS, STORY_CONDITION_IDS, applyConditionChanges, describeConditionChange, addCondition, createCondition, removeConditions, conditionsOf
} from './conditions';
import { normalizeEquipment } from './equipment';

export const MAX_GOLD_CHANGE = 100000;
export const MAX_XP_CHANGE = 400000;
export const MAX_HP_CHANGE = 999;
export const MAX_ITEM_NAME = 60;
/** Conditions the DM may give outside a fight (those that only make sense turn by turn are the fights'). */
export const DM_CONDITION_IDS = STORY_CONDITION_IDS;

// eslint-disable-next-line no-control-regex -- control characters are what it removes
const clean = (text, max) => (typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const names = list => (list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list[list.length - 1]}` : list[0] || '');
const isDown = c => c?.id === 'inconsciente' && c.duration?.type === 'down';

/** The SRD items the DM may hand out, by kind: [{ kind, label, items: [{ key, name }] }]. */
export function itemCatalog() {
  return [
    { kind: 'potion', label: 'Pociones', items: POTIONS.map(p => ({ key: `potion:${p.id}`, name: p.name })) },
    { kind: 'weapon', label: 'Armas', items: WEAPONS.map(w => ({ key: `weapon:${w.id}`, name: w.name })) },
    { kind: 'armor', label: 'Armaduras y escudos', items: ARMORS.map(a => ({ key: `armor:${a.id}`, name: a.name })) },
    { kind: 'gear', label: 'Equipo', items: GEAR.map(g => ({ key: `gear:${g.id}`, name: g.name })) }
  ];
}

const amountOf = (value, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-max, Math.min(max, n));
};

const validTargets = (party, targets) => [...new Set(Array.isArray(targets) ? targets : [])].filter(id => memberById(party, id));

let itemSeq = 0;

/**
 * Apply a change of the DM to the party.
 * @returns {{ ok: true, party, text, ready?: string[] } | { ok: false, error }}
 *   text: the line for the chronicle; ready: who may level up now
 */
export function applyDmAdjustment(party, adj = {}) {
  if (!party) return { ok: false, error: 'No hay grupo.' };
  if (adj.type === 'gold') {
    const amount = roundCoins(amountOf(adj.amount, MAX_GOLD_CHANGE));
    if (!amount) return { ok: false, error: 'Escribe cuánto oro.' };
    const before = roundCoins(Number(party.gold) || 0);
    const gold = roundCoins(Math.max(0, before + amount));
    if (gold === before) return { ok: false, error: 'La bolsa ya está vacía.' };
    const text = amount > 0
      ? `💰 El grupo recibe ${formatCoins(amount)}. Bolsa común: ${formatCoins(gold)}.`
      : `💰 El grupo pierde ${formatCoins(before - gold)}. Bolsa común: ${formatCoins(gold)}.`;
    return { ok: true, party: { ...party, gold }, text };
  }

  const ids = validTargets(party, adj.targets);
  if (!ids.length) return { ok: false, error: 'Elige a quién.' };
  const who = names(ids.map(id => memberById(party, id).name));

  if (adj.type === 'xp') {
    const amount = Math.round(amountOf(adj.amount, MAX_XP_CHANGE));
    if (!amount) return { ok: false, error: 'Escribe cuánta experiencia.' };
    let next = party;
    ids.forEach(id => {
      next = updateMember(next, id, sheet => (amount > 0 ? addXp(sheet, amount) : { ...sheet, xp: Math.max(0, xpOf(sheet) + amount) }));
    });
    const ready = ids.map(id => memberById(next, id)).filter(canLevelUp).map(m => m.name);
    const text = `${amount > 0 ? `⭐ ${who} ${ids.length > 1 ? 'reciben' : 'recibe'} ${amount} PX.` : `⭐ ${who} ${ids.length > 1 ? 'pierden' : 'pierde'} ${-amount} PX.`}${ready.length ? ` ${names(ready)} ya ${ready.length > 1 ? 'pueden' : 'puede'} subir de nivel.` : ''}`;
    return { ok: true, party: next, text, ready };
  }

  if (adj.type === 'hp') {
    const amount = Math.round(amountOf(adj.amount, MAX_HP_CHANGE));
    if (!amount) return { ok: false, error: 'Escribe cuántos puntos de golpe.' };
    let next = party;
    const lines = [];
    ids.forEach(id => {
      next = updateMember(next, id, sheet => {
        const maxHp = Math.max(1, Number(sheet.maxHp) || 1);
        const before = Math.min(maxHp, Math.max(0, Number(sheet.hp) || 0));
        const hp = Math.min(maxHp, Math.max(0, before + amount));
        let out = { ...sheet, hp };
        if (amount > 0 && hp > 0) out = removeConditions(out, isDown).creature;
        const falls = amount < 0 && hp === 0 && !conditionsOf(out).some(isDown);
        if (falls) out = addCondition(out, createCondition({ id: 'inconsciente', duration: { type: 'down' } }, { targetUid: id })).creature;
        lines.push(amount > 0
          ? `${sheet.name} recupera ${hp - before} PG (${hp}/${maxHp})${before === 0 && hp > 0 ? ' y vuelve en sí' : ''}`
          : `${sheet.name} pierde ${before - hp} PG (${hp}/${maxHp})${falls ? ' y cae inconsciente' : ''}`);
        return out;
      });
    });
    return { ok: true, party: next, text: `${amount > 0 ? '❤️' : '💥'} ${lines.join('; ')}.` };
  }

  if (adj.type === 'condition') {
    const info = CONDITIONS[adj.id];
    if (!info) return { ok: false, error: 'Elige un estado.' };
    const add = adj.action !== 'remove';
    if (add && !DM_CONDITION_IDS.includes(adj.id)) return { ok: false, error: `${info.name} solo se aplica en combate.` };
    let next = party;
    const lines = [];
    ids.forEach(id => {
      const sheet = memberById(next, id);
      let result;
      if (add) {
        result = applyConditionChanges(sheet, [{ id: adj.id, action: 'add', duration: adj.duration === 'permanent' ? 'permanent' : { rest: 'long' }, level: 1 }]);
      } else if (adj.id === 'agotamiento') {
        result = applyConditionChanges(sheet, [{ id: 'agotamiento', action: 'remove', level: 1 }]);
      } else {
        // Any condition may be removed (prone, grappled, unconscious... too)
        const { creature, removed } = removeConditions(sheet, c => c.id === adj.id);
        const awake = adj.id === 'inconsciente' && removed.length && !(Number(creature.hp) > 0) ? { ...creature, hp: 1 } : creature;
        result = { character: awake, applied: removed.length ? [{ id: adj.id, action: 'remove', level: null, condition: removed[0] }] : [] };
      }
      if (!result.applied.length) return;
      next = updateMember(next, id, { ...result.character, gold: next.gold });
      result.applied.forEach(change => lines.push(describeConditionChange(sheet.name, change)));
    });
    if (!lines.length) return { ok: false, error: add ? `Ya ${ids.length > 1 ? 'lo tienen' : 'lo tiene'} (o no le afecta).` : `${who} no ${ids.length > 1 ? 'están' : 'está'} así.` };
    return { ok: true, party: next, text: lines.join(' ') };
  }

  if (adj.type === 'giveItem') {
    const name = clean(adj.name, MAX_ITEM_NAME);
    const sample = adj.key ? makeItem(adj.key) : null;
    if (!sample && !name) return { ok: false, error: 'Elige un objeto o escribe su nombre.' };
    let next = party;
    ids.forEach(id => {
      const item = sample
        ? makeItem(adj.key, { id: `item_dm${Date.now().toString(36)}${(itemSeq++).toString(36)}` })
        : { id: `item_dm${Date.now().toString(36)}${(itemSeq++).toString(36)}`, name, type: 'gear', desc: 'Lo entregó el DM.' };
      next = updateMember(next, id, sheet => ({ ...sheet, inventory: addItem(sheet.inventory, item) }));
    });
    const itemName = sample?.name || name;
    return { ok: true, party: next, text: `🎁 ${who} ${ids.length > 1 ? 'reciben' : 'recibe'}: ${itemName}.` };
  }

  if (adj.type === 'takeItem') {
    const id = ids[0];
    const sheet = memberById(party, id);
    const item = (sheet.inventory || []).find(i => i?.id === adj.itemId);
    if (!item) return { ok: false, error: 'Ese objeto ya no está en su inventario.' };
    const stacked = item.potionId && (Number(item.uses) || 0) > 1;
    const inventory = stacked
      ? sheet.inventory.map(i => (i === item ? { ...i, uses: Number(i.uses) - 1 } : i))
      : sheet.inventory.filter(i => i !== item);
    // (whatever was held or worn and is gone leaves the hands: see normalizeEquipment)
    const next = updateMember(party, id, s => normalizeEquipment({ ...s, inventory }));
    return { ok: true, party: next, text: `📦 ${sheet.name} pierde: ${item.name}${stacked ? ' (una)' : ''}.` };
  }

  return { ok: false, error: 'Cambio no válido.' };
}
