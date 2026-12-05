import { describe, it, expect } from 'vitest';
import {
  toLibraryRow, readLibraryItem, cleanItemName, copyName, isLibraryLimitError, libraryLimitMessage,
  listLibraryItems, fetchLibraryItem, saveLibraryItem, renameLibraryItem, duplicateLibraryItem, deleteLibraryItem,
  LIBRARY_TABLE, LIBRARY_LIMIT, LIBRARY_KINDS, MAX_LIBRARY_BYTES
} from './library';
import { emptyDraft, sanitizeDraft } from '../utils/characterBuilder';

const KEY = 'AIzaSyD-una-clave-de-prueba-123456';
const draft = (extra = {}) => sanitizeDraft({
  ...emptyDraft(),
  classId: 'fighter', backgroundId: 'soldier', speciesId: 'dwarf',
  baseScores: { fue: 15, des: 14, con: 13, int: 8, sab: 10, car: 12 },
  bonus: { mode: 'twoOne', plus2: 'fue', plus1: 'con' },
  classSkills: ['acrobatics', 'survival'],
  name: 'Durgan', languages: ['Enano', 'Élfico'],
  ...extra
});

/** A fake Supabase query builder that records the calls and answers the next result. */
function fakeClient(...results) {
  const calls = [];
  const queue = [...results];
  const builder = {};
  ['select', 'order', 'eq', 'update', 'insert', 'delete'].forEach(name => {
    builder[name] = (...args) => { calls.push([name, ...args]); return builder; };
  });
  builder.maybeSingle = () => { calls.push(['maybeSingle']); return builder; };
  builder.single = () => { calls.push(['single']); return builder; };
  builder.then = (resolve, reject) => Promise.resolve(queue.shift() || { data: null, error: null }).then(resolve, reject);
  return { calls, from(table) { calls.push(['from', table]); return builder; } };
}

describe('library rows', () => {
  it('a character template row: kind, name, summary and versioned data, without user_id', () => {
    const row = toLibraryRow('character', draft(), { keys: [] });
    expect(row.kind).toBe('character');
    expect(row.name).toBe('Durgan');
    expect(row.summary.heroName).toBe('Durgan');
    expect(row.data.v).toBe(1);
    expect(row.data.draft.classId).toBe('fighter');
    expect(row).not.toHaveProperty('user_id');
    expect(row).not.toHaveProperty('id');
  });

  it('uses the given name, cleaned', () => {
    expect(toLibraryRow('character', draft(), { name: '  Mi\nenano  ', keys: [] }).name).toBe('Mi enano');
    expect(cleanItemName('x'.repeat(200))).toHaveLength(80);
    expect(copyName('x'.repeat(200))).toHaveLength(80);
    expect(copyName('Durgan')).toBe('Durgan (copia)');
  });

  it('never stores a Gemini key', () => {
    expect(() => toLibraryRow('character', draft({ backstory: `Mi clave es ${KEY}` }), { keys: [KEY] })).toThrow(/clave de Gemini/);
    expect(() => toLibraryRow('character', draft(), { name: KEY, keys: [KEY] })).toThrow(/clave de Gemini/);
  });

  it('refuses unknown kinds', () => {
    expect(() => toLibraryRow('spaceship', draft(), { keys: [] })).toThrow();
    expect(readLibraryItem({ kind: 'spaceship', data: {} }).ok).toBe(false);
  });

  it('reads a stored row back into a draft for the wizard', () => {
    const row = JSON.parse(JSON.stringify(toLibraryRow('character', draft(), { keys: [] })));
    const read = readLibraryItem(row);
    expect(read.ok).toBe(true);
    expect(read.value).toEqual(draft());
  });

  it('stays well under the table limits', () => {
    expect(MAX_LIBRARY_BYTES).toBeLessThan(64 * 1024);
    expect(LIBRARY_LIMIT).toBe(50);
    expect(Object.keys(LIBRARY_KINDS)).toEqual(['character', 'zone', 'board']);
  });
});

describe('library with Supabase', () => {
  it('lists one kind, newest first, without the data', async () => {
    const client = fakeClient({ data: [{ id: 'a' }], error: null });
    expect(await listLibraryItems(client, 'character')).toEqual([{ id: 'a' }]);
    expect(client.calls[0]).toEqual(['from', LIBRARY_TABLE]);
    expect(client.calls[1][1]).not.toContain('data');
    expect(client.calls).toContainEqual(['eq', 'kind', 'character']);
    expect(client.calls).toContainEqual(['order', 'updated_at', { ascending: false }]);
  });

  it('saves with insert and returns the new row', async () => {
    const client = fakeClient({ data: { id: 'n1', name: 'Durgan' }, error: null });
    const row = await saveLibraryItem(client, 'character', draft(), { keys: [] });
    expect(row.id).toBe('n1');
    const insert = client.calls.find(c => c[0] === 'insert');
    expect(insert[1].kind).toBe('character');
    expect(insert[1]).not.toHaveProperty('user_id');
  });

  it('explains the per-account limit', async () => {
    const client = fakeClient({ data: null, error: { message: 'library_items_limit: como mucho 50' } });
    await expect(saveLibraryItem(client, 'character', draft(), { keys: [] })).rejects.toThrow(libraryLimitMessage('character'));
    expect(isLibraryLimitError({ message: 'otro' })).toBe(false);
    expect(libraryLimitMessage('character')).toContain('50 personajes');
  });

  it('renames only the label', async () => {
    const client = fakeClient({ data: [{ id: 'a', name: 'Nuevo' }], error: null });
    const row = await renameLibraryItem(client, { id: 'a', kind: 'character' }, ' Nuevo ', { keys: [] });
    expect(row.name).toBe('Nuevo');
    expect(client.calls.find(c => c[0] === 'update')[1]).toEqual({ name: 'Nuevo' });
    await expect(renameLibraryItem(fakeClient(), { id: 'a', kind: 'character' }, '   ', { keys: [] })).rejects.toThrow(/nombre/);
    await expect(renameLibraryItem(fakeClient({ data: [], error: null }), { id: 'a', kind: 'character' }, 'X', { keys: [] })).rejects.toThrow(/ya no está/);
  });

  it('duplicates as a new item checked again', async () => {
    const stored = { id: 'a', kind: 'character', name: 'Durgan', ...JSON.parse(JSON.stringify(toLibraryRow('character', draft(), { keys: [] }))) };
    const client = fakeClient({ data: stored, error: null }, { data: { id: 'b', name: 'Durgan (copia)' }, error: null });
    const copy = await duplicateLibraryItem(client, { id: 'a' }, { keys: [] });
    expect(copy.id).toBe('b');
    const insert = client.calls.find(c => c[0] === 'insert');
    expect(insert[1].name).toBe('Durgan (copia)');
    expect(insert[1].data.draft.name).toBe('Durgan');
  });

  it('fetches one item with its data, and deletes', async () => {
    const client = fakeClient({ data: null, error: null }, { error: null });
    expect(await fetchLibraryItem(client, 'zz')).toBeNull();
    await deleteLibraryItem(client, 'zz');
    expect(client.calls).toContainEqual(['delete']);
    await expect(deleteLibraryItem(fakeClient({ error: { message: 'x' } }), 'zz')).rejects.toThrow(/borrar/);
  });
});
