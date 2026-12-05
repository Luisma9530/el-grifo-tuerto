import { describe, it, expect } from 'vitest';
import { toLibraryRow, readLibraryItem, updateLibraryItem, LIBRARY_KINDS, MAX_LIBRARY_BYTES } from './library';
import { zoneFromData, ZONE_TEMPLATE_VERSION } from './zoneTemplate';
import { boardFromData, BOARD_TEMPLATE_VERSION } from './boardTemplate';
import { OBSTACLES } from '../utils/battlemap';
import { TRAP_CATALOG } from '../data/traps';

const KEY = 'AIzaSyD-una-clave-de-prueba-123456';
const zone = {
  name: 'Cripta de los Susurros', desc: 'Una cripta húmeda.', terrain: 'dungeon', hazards: ['Gas somnífero'],
  connections: [{ type: 'place', name: 'Viejo Molino Quebrado' }], board: { libraryId: 'b-1', name: 'Nichos' }
};

/** The biggest board the editor can make: 16×16, every square painted, 12 groups and 20 traps with long texts. */
function biggestBoard() {
  const kinds = Object.keys(OBSTACLES);
  const obstacles = [];
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) obstacles.push({ x, y, kind: kinds.sort((a, b) => b.length - a.length)[0] });
  const trap = { ...TRAP_CATALOG[0], text: 'x'.repeat(300), name: 'y'.repeat(60) };
  return {
    name: 'z'.repeat(60), note: 'n'.repeat(300), size: 16, terrain: 'dungeon',
    board: { size: 16, terrain: 'dungeon', obstacles, difficult: [] },
    groups: Array.from({ length: 12 }, (_, i) => ({ monsterId: `monster${i}withALongId`, count: 10, elite: true, name: 'g'.repeat(40) })),
    placements: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`monster${i % 12}withALongId-${i}`, { x: i % 16, y: Math.floor(i / 16) }])),
    traps: Array.from({ length: 20 }, (_, i) => ({ x: i % 16, y: 15, trap: { ...trap, id: `trap_${i}` } })),
    dmControlled: Array.from({ length: 120 }, (_, i) => `monster${i % 12}withALongId-${i}`)
  };
}

describe('zones and boards in the Library', () => {
  it('are new kinds that can be edited', () => {
    expect(LIBRARY_KINDS.zone.editable).toBe(true);
    expect(LIBRARY_KINDS.board.editable).toBe(true);
    expect(LIBRARY_KINDS.character.editable).toBeFalsy();
  });

  it('a zone row: versioned data, its line for the list, read back with the name of the list', () => {
    const row = toLibraryRow('zone', zone, { keys: [] });
    expect(row).toMatchObject({ kind: 'zone', name: 'Cripta de los Susurros' });
    expect(row.data.v).toBe(ZONE_TEMPLATE_VERSION);
    expect(row.summary.line).toMatch(/^Mazmorra · 1 peligro · conecta con Viejo Molino Quebrado/);
    const read = readLibraryItem({ ...row, name: 'Cripta (renombrada)' });
    expect(read.ok).toBe(true);
    expect(read.value.name).toBe('Cripta (renombrada)');
    expect(read.value.hazards).toEqual(['Gas somnífero']);
  });

  it('a zone without name, or from a newer version, is refused', () => {
    expect(() => toLibraryRow('zone', { desc: 'x' })).toThrow(/nombre/);
    expect(zoneFromData({ v: ZONE_TEMPLATE_VERSION + 1, zone }).ok).toBe(false);
    expect(zoneFromData(null).ok).toBe(false);
  });

  it('a board row and its size: even the biggest board fits well under the limits', () => {
    const row = toLibraryRow('board', biggestBoard(), { keys: [] });
    expect(row.data.v).toBe(BOARD_TEMPLATE_VERSION);
    const bytes = new Blob([JSON.stringify(row)]).size;
    expect(bytes).toBeLessThan(MAX_LIBRARY_BYTES);
    expect(bytes).toBeLessThan(64 * 1024 / 2);
    expect(boardFromData({ v: BOARD_TEMPLATE_VERSION + 1, board: biggestBoard() }).ok).toBe(false);
    expect(() => toLibraryRow('board', { name: 'x' })).toThrow();
  });

  it('never stores a Gemini key, in a zone or in a board', () => {
    expect(() => toLibraryRow('zone', { ...zone, desc: `mi clave ${KEY}` }, { keys: [KEY] })).toThrow(/clave/);
    expect(() => toLibraryRow('zone', { ...zone, hazards: [KEY] }, { keys: [KEY] })).toThrow(/clave/);
    const board = biggestBoard();
    expect(() => toLibraryRow('board', { ...board, note: KEY }, { keys: [KEY] })).toThrow(/clave/);
  });

  it('an update replaces the data, the summary and the name', async () => {
    const calls = [];
    const builder = {};
    ['update', 'eq', 'select'].forEach(n => { builder[n] = (...args) => { calls.push([n, ...args]); return builder; }; });
    builder.then = resolve => resolve({ data: [{ id: 'z1', kind: 'zone', name: 'Cripta nueva' }], error: null });
    const client = { from: () => builder };
    const row = await updateLibraryItem(client, { id: 'z1', kind: 'zone' }, { ...zone, name: 'Cripta nueva' });
    expect(row.name).toBe('Cripta nueva');
    const update = calls.find(c => c[0] === 'update')[1];
    expect(update.data.zone.name).toBe('Cripta nueva');
    expect(update.summary.line).toBeTruthy();
    expect(update).not.toHaveProperty('user_id');
    await expect(updateLibraryItem(client, { id: 'c', kind: 'character' }, {})).rejects.toThrow(/no se puede editar/);
  });
});
