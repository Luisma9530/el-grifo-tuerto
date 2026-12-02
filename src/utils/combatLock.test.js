import { describe, it, expect } from 'vitest';
import { fightOpen, outOfCombatBlock, LOCKED_ACTIONS } from './combatLock';

describe('out-of-combat actions while a fight is open', () => {
  it('everything is allowed without a fight', () => {
    expect(fightOpen(null)).toBe(false);
    Object.keys(LOCKED_ACTIONS).forEach(kind => expect(outOfCombatBlock(null, kind)).toBeNull());
  });

  it('an active fight closes rests, the tavern, shops, travel and the sheet', () => {
    const fight = { status: 'active' };
    expect(fightOpen(fight)).toBe(true);
    ['rest', 'drink', 'item', 'spell', 'check', 'attack', 'text', 'shop', 'travel', 'equip', 'transfer', 'party']
      .forEach(kind => expect(outOfCombatBlock(fight, kind)).toBe(LOCKED_ACTIONS[kind]));
    expect(outOfCombatBlock(fight, 'rest')).toContain('descansar');
  });

  it('a lost fight still on screen keeps them closed until it is closed (the rescue is applied then)', () => {
    const lost = { status: 'defeat' };
    expect(fightOpen(lost)).toBe(true);
    expect(outOfCombatBlock(lost, 'rest')).toContain('Volver a la crónica');
    expect(outOfCombatBlock({ status: 'victory' }, 'shop')).toContain('ciérralo antes');
  });

  it('unknown actions are not blocked', () => {
    expect(outOfCombatBlock({ status: 'active' }, 'chat')).toBeNull();
  });
});
