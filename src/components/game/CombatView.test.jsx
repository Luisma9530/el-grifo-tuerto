import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, afterEach, vi } from 'vitest';
import CombatView from './CombatView';
import { createEncounter, addOpening } from '../../utils/encounter';
import { detectOpeningStrike } from '../../utils/surprise';
import { isAggressive } from '../../utils/combatNarration';
import { quickHero } from '../../utils/simulator';
import { getMonster } from '../../utils/bestiary';
import { attackOptions } from '../../utils/combat';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView || (() => {});

let root;
let container;
const render = element => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(element));
};
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const dice = (...values) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
};
const seeded = seed => {
  let a = seed;
  return () => { a = (a * 9301 + 49297) % 233280; return a / 233280; };
};
const button = text => [...container.querySelectorAll('button')].find(b => b.textContent.includes(text));

describe('CombatView: the opening strike', () => {
  const hero = { ...quickHero({ classId: 'fighter', level: 2, rng: seeded(5) }), id: 'brena' };
  const start = (text, surprise = { side: 'enemies' }) => {
    const enc = createEncounter([{ monster: getMonster('bandit') }, { monster: getMonster('cultist') }], [hero], dice(10), { surprise });
    return addOpening(enc, [hero], detectOpeningStrike(text, hero, enc.enemies));
  };

  it('asks for the target when the words did not name one, and plays the weapon on it', () => {
    const onAction = vi.fn();
    render(<CombatView encounter={start('¡Ataco!')} heroes={[hero]} onAction={onAction} busy={false} />);
    expect(container.textContent).toContain('Golpe de apertura');
    expect(container.textContent).toContain('Elige a qué enemigo atacas');
    expect(container.textContent).toContain('Contra un enemigo sorprendido tiene ventaja');
    expect(container.textContent).toContain('Sorprendido');
    // Only attacks and spells: no gear, potions or fleeing before the initiative
    expect(button('Equipo')).toBeUndefined();
    expect(button('Otras')).toBeUndefined();
    const weapon = attackOptions(hero).find(o => o.weapon);
    const attack = button(weapon.itemName);
    expect(attack.disabled).toBe(true);
    act(() => button('Sectario').click());
    expect(attack.disabled).toBe(false);
    act(() => attack.click());
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ type: 'attack', optionId: weapon.id, targetUid: 'cultist-2' }));
  });

  it('a target named is already selected; the player may give the strike up', () => {
    const onAction = vi.fn();
    render(<CombatView encounter={start('Ataco al bandido', null)} heroes={[hero]} onAction={onAction} busy={false} />);
    expect(container.textContent).not.toContain('Elige a qué enemigo');
    expect(container.textContent).not.toContain('ventaja');
    act(() => button('No atacar').click());
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ type: 'endTurn' }));
  });

  it('an online guest watching sees whose strike it is', () => {
    render(<CombatView encounter={start('Ataco al bandido')} heroes={[hero]} onAction={vi.fn()} busy={false} waitingFor="Ana" />);
    expect(container.textContent).toContain('lo juega Ana');
    expect(button('No atacar')).toBeUndefined();
  });
});

describe('aggressive words start a fight', () => {
  it('weapons and spells thrown at someone', () => {
    ['le clavo la daga al tabernero', 'le lanzo un rayo de escarcha al guardia', 'le doy un tajo', 'le asesto un puñetazo'].forEach(t => expect(isAggressive(t)).toBe(true));
    ['clavo un cartel en la puerta', 'le tiro una moneda al mendigo', 'pido una cerveza'].forEach(t => expect(isAggressive(t)).toBe(false));
  });
});

describe('CombatView: the battle map', () => {
  const hero = { ...quickHero({ classId: 'fighter', level: 2, rng: seeded(5) }), id: 'brena' };
  const onMap = () => {
    // The hero wins the initiative (20) on a board
    const enc = createEncounter([{ monster: getMonster('ogre') }], [hero], dice(1, 20), { battlefield: { terrain: 'forest', seed: 3 } });
    return { ...enc, turnStarted: null };
  };

  it('shows the board and moves the token with a tap on a green square', () => {
    const onAction = vi.fn();
    const enc = onMap();
    // The movement of the turn starts with the hero's first action: start it with an empty move
    enc.move = { uid: 'brena', key: `${enc.round}:${enc.turn}`, left: 6, speed: 6, dashed: false, disengaged: false };
    render(<CombatView encounter={enc} heroes={[hero]} onAction={onAction} busy={false} />);
    const grid = container.querySelector('[role="grid"]');
    expect(grid).toBeTruthy();
    expect(grid.querySelectorAll('[role="gridcell"]').length).toBe(144);
    const green = [...grid.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || '').startsWith('Moverte aquí'));
    expect(green).toBeTruthy();
    act(() => green.click());
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ type: 'move', to: expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }) }));
    // Out of reach: the attack is marked and disabled
    expect(container.textContent).toContain('fuera de alcance');
    act(() => button('Otras').click());
    expect(button('Correr')).toBeTruthy();
    expect(button('Retirada')).toBeTruthy();
  });
});

describe('CombatView: the screen of a fight', () => {
  const hero = { ...quickHero({ classId: 'fighter', level: 2, rng: seeded(5) }), id: 'brena' };
  const fight = () => {
    const enc = createEncounter([{ monster: getMonster('ogre') }], [hero], dice(1, 20), { battlefield: { terrain: 'forest', seed: 3 } });
    return { ...enc, turnStarted: null };
  };
  const line = (enc, text) => ({ ...enc, log: [...enc.log, { round: 1, kind: 'info', text }] });

  it('a new line of the log scrolls only the log box, never the page', () => {
    const intoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    let enc = fight();
    render(<CombatView encounter={enc} heroes={[hero]} onAction={() => {}} busy={false} />);
    const log = container.querySelector('[aria-label="Registro del combate"]');
    const scrolls = [];
    log.scrollTo = ({ top }) => scrolls.push(top);
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => 900 });
    enc = line(enc, 'El ogro ruge.');
    act(() => root.render(<CombatView encounter={enc} heroes={[hero]} onAction={() => {}} busy={false} />));
    expect(scrolls).toEqual([900]);
    expect(log.textContent).toContain('El ogro ruge.');
    expect(intoView).not.toHaveBeenCalled();
    intoView.mockRestore();
  });

  it('with room, the board, the log and the actions go side by side', () => {
    let notify = null;
    const Observer = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class { constructor(cb) { notify = cb; } observe() {} disconnect() {} };
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
    try {
      render(<CombatView encounter={fight()} heroes={[hero]} onAction={() => {}} busy={false} />);
      expect(notify).toBeTruthy();
      // Side by side: the log and the actions share the right-hand column, nothing fixed at the bottom
      const log = container.querySelector('[aria-label="Registro del combate"]');
      expect(log.className).toContain('flex-1');
      expect(log.parentElement.contains(button('Atacar'))).toBe(true);
      // A small box: one under the other again
      height.mockReturnValue(300);
      act(() => notify());
      expect(container.querySelector('[aria-label="Registro del combate"]').className).toContain('max-h-56');
    } finally {
      width.mockRestore();
      height.mockRestore();
      globalThis.ResizeObserver = Observer;
    }
  });
});
