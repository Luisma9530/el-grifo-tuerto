import { describe, it, expect } from 'vitest';
import { makeItem, catalogEntry, curingEffect, applyCuringItem, describeCuringEffect, drinkPotion } from './items';
import { createCondition, addCondition, hasCondition, endCombatConditions, restConditions, rollSave, saveModifiers, isPoisonSave } from './conditions';
import { cureWithSpell } from './spellcasting';
import { rollTrap } from './traps';

const dice = (...values) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
};

const poisoned = creature => addCondition(creature, createCondition({ id: 'envenenado', duration: { rest: 'short' } }, { targetUid: creature.id })).creature;
const hero = (id = 'a', name = 'Brega', inventory = []) => ({ id, name, hp: 10, maxHp: 10, conditions: [], inventory });

describe('the Antidote (not SRD): it cures Poisoned', () => {
  it('is a consumable with `cures`, the shape of the spells, and costs twice the Antitoxin', () => {
    const antidote = makeItem('gear:antidote', { id: 'x' });
    expect(antidote).toMatchObject({ type: 'consumable', gearId: 'antidote', uses: 1, cures: { ids: ['envenenado'] } });
    expect(catalogEntry(antidote).price).toBe(100);
    expect(catalogEntry(makeItem('gear:antitoxin')).price).toBe(50);
    expect(describeCuringEffect(antidote)).toBe('cura envenenado');
  });

  it('ends Poisoned and is spent; with nothing to cure it is refused and kept', () => {
    const me = poisoned(hero('a', 'Brega', [makeItem('gear:antidote', { id: 'x' })]));
    const used = applyCuringItem(me, 'x');
    expect(used.ok).toBe(true);
    expect(used.cured).toEqual(['Envenenado']);
    expect(hasCondition(used.character, 'envenenado')).toBe(false);
    expect(used.character.inventory).toEqual([]);
    const healthy = hero('a', 'Brega', [makeItem('gear:antidote', { id: 'x' })]);
    const refused = applyCuringItem(healthy, 'x');
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain('no está envenenado');
    expect(applyCuringItem(healthy, 'nope').ok).toBe(false);
  });

  it('given to an ally: the ally is cured, the owner spends it', () => {
    const me = hero('a', 'Brega', [makeItem('gear:antidote', { id: 'x' })]);
    const ally = poisoned(hero('b', 'Tora'));
    const used = applyCuringItem(me, 'x', { on: ally });
    expect(used.ok).toBe(true);
    expect(hasCondition(used.ally, 'envenenado')).toBe(false);
    expect(used.ally.id).toBe('b');
    expect(used.character.inventory).toEqual([]);
    expect(used.character.conditions).toEqual([]);
  });

  it('is not a healing potion', () => {
    const me = hero('a', 'Brega', [makeItem('gear:antidote', { id: 'x' })]);
    expect(drinkPotion(me, 'x', dice(4)).ok).toBe(false);
  });

  it('spells still cure through the same logic', () => {
    const { creature, cured } = cureWithSpell(poisoned(hero()), 'lesserRestoration');
    expect(cured).toEqual(['Envenenado']);
    expect(hasCondition(creature, 'envenenado')).toBe(false);
  });
});

describe('the Antitoxin (SRD): Advantage on saves against poison until a short rest, it cures nothing', () => {
  it('gives the benefit and does not end Poisoned', () => {
    const me = poisoned(hero('a', 'Brega', [makeItem('gear:antitoxin', { id: 't' })]));
    const used = applyCuringItem(me, 't');
    expect(used.ok).toBe(true);
    expect(used.cured).toEqual([]);
    expect(used.granted).toBe('Antitoxina');
    expect(hasCondition(used.character, 'antitoxina')).toBe(true);
    expect(hasCondition(used.character, 'envenenado')).toBe(true);
    expect(used.character.inventory).toEqual([]);
  });

  it('drinking another starts it over instead of stacking', () => {
    const me = hero('a', 'Brega', [makeItem('gear:antitoxin', { id: 't1' }), makeItem('gear:antitoxin', { id: 't2' })]);
    const once = applyCuringItem(me, 't1');
    const twice = applyCuringItem(once.character, 't2');
    expect(twice.character.conditions.filter(c => c.id === 'antitoxina')).toHaveLength(1);
  });

  it('lasts past the end of a fight and ends with a short rest', () => {
    const { character } = applyCuringItem(hero('a', 'Brega', [makeItem('gear:antitoxin', { id: 't' })]), 't');
    expect(hasCondition(endCombatConditions(character).creature, 'antitoxina')).toBe(true);
    expect(hasCondition(restConditions(character, 'short').creature, 'antitoxina')).toBe(false);
  });

  it('older saves: an Antitoxin bought as plain gear works too', () => {
    const old = { id: 'o', name: 'Antitoxina', type: 'gear', gearId: 'antitoxin', desc: 'Ventaja contra el veneno durante 1 hora' };
    expect(curingEffect(old)?.grants?.id).toBe('antitoxina');
    expect(applyCuringItem(hero('a', 'Brega', [old]), 'o').ok).toBe(true);
    expect(curingEffect({ id: 'n', name: 'Antitoxina', type: 'gear' })).toBeTruthy();
    expect(curingEffect({ id: 'r', name: 'Cuerda', type: 'gear' })).toBeNull();
  });

  it('gives Advantage only on saves against poison', () => {
    const { character } = applyCuringItem(hero('a', 'Brega', [makeItem('gear:antitoxin', { id: 't' })]), 't');
    expect(saveModifiers(character, 'con', { poison: true }).advantage).toEqual(['antitoxina']);
    expect(saveModifiers(character, 'con').advantage).toEqual([]);
    expect(saveModifiers(hero(), 'con', { poison: true }).advantage).toEqual([]);
    const save = rollSave(character, 'con', 0, 15, dice(3, 18), { poison: true });
    expect(save.success).toBe(true);
    expect(save.rolls).toEqual([3, 18]);
  });

  it('a save against poison: keeping off or ending Poisoned, or poison damage', () => {
    expect(isPoisonSave({ conditions: ['envenenado'] })).toBe(true);
    expect(isPoisonSave({ conditions: [{ id: 'envenenado' }] })).toBe(true);
    expect(isPoisonSave({ damageTypes: ['perforante', 'veneno'] })).toBe(true);
    expect(isPoisonSave({ conditions: ['asustado'], damageTypes: ['fuego'] })).toBe(false);
  });

  it('works against a poison trap', () => {
    const { character } = applyCuringItem(hero('a', 'Brega', [makeItem('gear:antitoxin', { id: 't' })]), 't');
    const trap = { name: 'Aguja envenenada', save: 'con', dc: 15, damage: '1d4', damageType: 'veneno', condition: 'envenenado' };
    expect(rollTrap(character, trap, 0, dice(3, 18, 2)).saved).toBe(true);
    expect(rollTrap(hero(), trap, 0, dice(3, 18, 2)).saved).toBe(false);
  });
});
