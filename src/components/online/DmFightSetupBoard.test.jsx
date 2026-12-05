import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, afterEach, vi } from 'vitest';
import DmFightSetup from './DmFightSetup';
import ZoneEditor from '../library/ZoneEditor';
import { placeholderHeroes } from '../../utils/dmCombat';
import { normalizeCustomBoard, boardFromDraft, addCampaignBoard, clearTerrain } from '../../utils/customBoard';
import { draftFight } from '../../utils/dmCombat';
import { getMonster } from '../../utils/bestiary';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root = null;
let host = null;
function render(element) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(element));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});
const ten = () => 10;
const byText = (el, text, tag = 'button') => [...el.querySelectorAll(tag)].find(b => b.textContent.includes(text));
const cell = (el, x, y, size = 12) => el.querySelectorAll('[role="gridcell"]')[y * size + x];
const type = (input, value) => {
  const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : input.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value);
  input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
};

describe('the board editor', () => {
  it('paints squares, changes the size and saves a playable board', async () => {
    const onSaveBoard = vi.fn(async () => ({ ok: true }));
    const onClose = vi.fn();
    const el = render(<DmFightSetup mode="board" heroes={placeholderHeroes(4, 3)} world={null} rollDie={ten} onStart={() => {}} onSaveBoard={onSaveBoard} onClose={onClose} />);
    expect(el.textContent).toContain('Dibuja el tablero');
    act(() => byText(el, 'Muro').click());
    act(() => cell(el, 3, 3).click());
    act(() => cell(el, 4, 3).click());
    act(() => byText(el, 'Barro').click());
    act(() => cell(el, 5, 5).click());
    act(() => type(el.querySelector('select[aria-label="Tamaño del tablero"]'), '10'));
    expect(el.querySelectorAll('[role="gridcell"]')).toHaveLength(100);
    // Without a name it is not saved
    await act(async () => byText(el, 'Guardar en mi Biblioteca').click());
    expect(onSaveBoard).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Ponle un nombre');
    act(() => type(el.querySelector('input[aria-label="Nombre del tablero"]'), 'Pasillo'));
    await act(async () => byText(el, 'Guardar en mi Biblioteca').click());
    expect(onSaveBoard).toHaveBeenCalledTimes(1);
    const board = normalizeCustomBoard(onSaveBoard.mock.calls[0][0]);
    expect(board.size).toBe(10);
    expect(board.board.obstacles).toEqual([{ x: 3, y: 3, kind: 'wall' }, { x: 4, y: 3, kind: 'wall' }]);
    expect(board.board.difficult).toEqual([{ x: 5, y: 5, kind: 'mud' }]);
    expect(board.groups).toEqual([]);
    expect(onClose).toHaveBeenCalled();
  });

  it('paints dragging the pointer over the squares; starting on one that has it, the stroke clears', () => {
    const el = render(<DmFightSetup mode="board" heroes={placeholderHeroes(4, 3)} world={null} rollDie={ten} onStart={() => {}} onSaveBoard={async () => ({ ok: true })} onClose={() => {}} />);
    act(() => byText(el, 'Muro').click());
    const pointer = (x, y, type) => act(() => cell(el, x, y).dispatchEvent(new MouseEvent(type, { bubbles: true, buttons: 1 })));
    const walls = () => [...el.querySelectorAll('[role="gridcell"]')].filter(c => /^Muro/.test(c.title)).length;
    pointer(1, 2, 'pointerdown');
    pointer(2, 2, 'pointerover');
    pointer(3, 2, 'pointerover');
    pointer(3, 2, 'pointerover'); // the same square again: still a wall
    pointer(4, 2, 'pointerover');
    // the click that ends the stroke does not undo the first square
    act(() => cell(el, 4, 2).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    act(() => el.querySelector('[role="grid"]').dispatchEvent(new MouseEvent('pointerup', { bubbles: true })));
    expect(walls()).toBe(4);
    // Moving without the button down paints nothing
    pointer(6, 2, 'pointerover');
    expect(walls()).toBe(4);
    // A stroke that starts on a wall clears
    pointer(2, 2, 'pointerdown');
    pointer(3, 2, 'pointerover');
    act(() => el.querySelector('[role="grid"]').dispatchEvent(new MouseEvent('pointerup', { bubbles: true })));
    expect(walls()).toBe(2);
    // The keyboard (a click without a pointer) still paints one square
    act(() => cell(el, 8, 2).click());
    expect(walls()).toBe(3);
  });

  it('a DM plays on a board of the campaign: the zone\'s one comes chosen', () => {
    let draft = clearTerrain(draftFight([], placeholderHeroes(4, 1), { terrain: 'dungeon', seed: 1, size: 8 }, ten));
    draft = { ...draft, map: { ...draft.map, obstacles: [{ x: 2, y: 2, kind: 'pillar' }] } };
    const copy = addCampaignBoard([], boardFromDraft(draft, [], { name: 'Capilla' }), { at: 5 });
    const onStart = vi.fn();
    const heroes = placeholderHeroes(2, 1);
    const el = render(<DmFightSetup heroes={heroes} world={null} rollDie={ten} onStart={onStart} onClose={() => {}} boards={copy.boards} defaultBoardId={copy.board.id} />);
    expect(el.textContent).toContain('«Capilla»');
    // The bestiary step: start with what it suggests
    act(() => byText(el, 'Colocar en el tablero').click());
    expect(el.querySelectorAll('[role="gridcell"]')).toHaveLength(64);
    act(() => byText(el, '¡Empezar combate!').click());
    const { draft: started } = onStart.mock.calls[0][0];
    expect(started.map.obstacles).toEqual([{ x: 2, y: 2, kind: 'pillar' }]);
    expect(started.enemies.length).toBeGreaterThan(0);
  });

  it('a board with its own creatures opens with them in place', () => {
    let draft = clearTerrain(draftFight([{ monster: getMonster('wolf'), count: 1 }], placeholderHeroes(4, 1), { terrain: 'forest', seed: 1, size: 10 }, ten));
    draft = { ...draft, map: { ...draft.map, tokens: { ...draft.map.tokens, [draft.enemies[0].uid]: { x: 4, y: 0, side: 'enemy' } } } };
    const copy = addCampaignBoard([], boardFromDraft(draft, [{ monster: getMonster('wolf'), count: 1 }], { name: 'Claro' }), { at: 5 });
    const el = render(<DmFightSetup heroes={placeholderHeroes(1, 1)} world={null} rollDie={ten} onStart={() => {}} onClose={() => {}} boards={copy.boards} board={copy.board} />);
    expect(el.textContent).toContain('Tablero · Claro');
    expect(el.textContent).toContain('en el tablero');
    expect(el.querySelectorAll('[role="gridcell"]')).toHaveLength(100);
  });
});

describe('the zone editor', () => {
  it('saves name, description, terrain, dangers, connections and its board', async () => {
    const onSave = vi.fn(async () => true);
    const onClose = vi.fn();
    const el = render(<ZoneEditor zones={[{ id: 'z2', name: 'Ciénaga Negra' }]} boards={[{ id: 'b1', name: 'Nichos' }]} onSave={onSave} onClose={onClose} />);
    act(() => type(el.querySelector('input[placeholder="Cripta de los Susurros"]'), 'Cripta'));
    act(() => type(el.querySelector('textarea'), 'Húmeda y oscura.'));
    act(() => type(el.querySelectorAll('select')[0], 'dungeon'));
    act(() => type(el.querySelector('input[aria-label="Nuevo peligro"]'), 'Gas somnífero'));
    act(() => el.querySelector('button[aria-label="Añadir el peligro"]').click());
    act(() => type(el.querySelector('select[aria-label="Conectar con otra zona de tu Biblioteca"]'), 'z2'));
    act(() => type(el.querySelector('input[aria-label="Conectar con un lugar del mundo"]'), 'Viejo Molino Quebrado'));
    act(() => el.querySelector('button[aria-label="Añadir la conexión"]').click());
    act(() => type(el.querySelectorAll('select')[2], 'b1'));
    await act(async () => byText(el, 'Guardar en mi Biblioteca').click());
    expect(onSave).toHaveBeenCalledWith({
      name: 'Cripta', desc: 'Húmeda y oscura.', terrain: 'dungeon', hazards: ['Gas somnífero'],
      connections: [{ type: 'zone', libraryId: 'z2', name: 'Ciénaga Negra' }, { type: 'place', name: 'Viejo Molino Quebrado' }],
      board: { libraryId: 'b1', name: 'Nichos' }
    });
    expect(onClose).toHaveBeenCalled();
  });
});
