import { describe, it, expect, beforeEach } from 'vitest';
import {
  canonicalJson, campaignHash, campaignSummary, toCloudRow, resolveSync,
  readCloudLinks, getCloudLink, setCloudLink, removeCloudLink, clearCloudLinks,
  uploadCampaign, listCloudCampaigns, fetchCloudCampaign, deleteCloudCampaign,
  CLOUD_TABLE, MAX_CLOUD_BYTES, CLOUD_LIMIT, CLOUD_LIMIT_MESSAGE, isCloudLimitError
} from './cloudSaves';

const campaign = (extra = {}) => ({
  id: 'camp_1',
  title: 'La Cripta',
  updatedAt: '2026-11-30T10:00:00.000Z',
  world: { name: 'Valdris' },
  character: { name: 'Aria', class: 'Pícara (Nivel 2)', avatar: '🗡️' },
  party: { members: [{ name: 'Aria' }, { name: 'Brom' }] },
  messages: [{ sender: 'duncan', text: 'Hola' }],
  lastPreview: 'Hola',
  ...extra
});

/** A fake Supabase query builder that records the calls and answers `result`. */
function fakeClient(result = { data: [], error: null }) {
  const calls = [];
  const builder = {};
  ['select', 'order', 'eq', 'update', 'upsert', 'delete'].forEach(name => {
    builder[name] = (...args) => { calls.push([name, ...args]); return builder; };
  });
  builder.maybeSingle = () => { calls.push(['maybeSingle']); return builder; };
  builder.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  return {
    calls,
    from(table) { calls.push(['from', table]); return builder; }
  };
}

describe('canonicalJson / campaignHash', () => {
  it('sorts keys at every level', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"y":2,"z":1}]},"b":1}');
  });

  it('drops undefined values like JSON.stringify', () => {
    expect(canonicalJson({ a: undefined, b: [undefined] })).toBe('{"b":[null]}');
  });

  it('gives the same hash for the same content in another key order or save time', async () => {
    const a = campaign();
    const b = { ...Object.fromEntries(Object.entries(campaign()).reverse()), updatedAt: '2027-01-01T00:00:00.000Z' };
    expect(await campaignHash(a)).toBe(await campaignHash(b));
    expect(await campaignHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when the game changes', async () => {
    const changed = campaign({ messages: [{ sender: 'duncan', text: 'Adiós' }] });
    expect(await campaignHash(campaign())).not.toBe(await campaignHash(changed));
  });
});

describe('campaignSummary', () => {
  it('keeps only what the list shows', () => {
    expect(campaignSummary(campaign())).toEqual({
      heroName: 'Aria', heroClass: 'Pícara (Nivel 2)', avatar: '🗡️', worldName: 'Valdris',
      members: 2, messageCount: 1, lastPreview: 'Hola'
    });
  });

  it('copes with a broken campaign', () => {
    expect(campaignSummary(null)).toMatchObject({ heroName: '', members: 1, messageCount: 0 });
  });
});

describe('toCloudRow', () => {
  it('builds the row with its hash and the campaign date', async () => {
    const row = await toCloudRow(campaign(), { keys: [] });
    expect(row).toMatchObject({ id: 'camp_1', title: 'La Cripta', updated_at: '2026-11-30T10:00:00.000Z' });
    expect(row.data).toEqual(campaign());
    expect(row.content_hash).toBe(await campaignHash(campaign()));
  });

  it('refuses a campaign with a Gemini key in it', async () => {
    const key = 'AIzaSyTESTKEY-1234567890';
    await expect(toCloudRow(campaign({ notes: `mi clave ${key}` }), { keys: [key] })).rejects.toThrow(/clave de Gemini/);
  });

  it('refuses a campaign that is too big', async () => {
    const huge = campaign({ messages: [{ sender: 'duncan', text: 'x'.repeat(MAX_CLOUD_BYTES) }] });
    await expect(toCloudRow(huge, { keys: [] })).rejects.toThrow(/demasiado grande/);
  });

  it('refuses a campaign without its data', async () => {
    await expect(toCloudRow({ id: 'x' }, { keys: [] })).rejects.toThrow(/faltan datos/);
  });
});

describe('resolveSync', () => {
  it.each([
    [{}, 'none'],
    [{ localHash: 'a' }, 'upload'],
    [{ cloudHash: 'a' }, 'download'],
    [{ localHash: 'a', cloudHash: 'a' }, 'same'],
    [{ localHash: 'a', cloudHash: 'b', syncedHash: 'a' }, 'download'],
    [{ localHash: 'a', cloudHash: 'b', syncedHash: 'b' }, 'upload'],
    [{ localHash: 'a', cloudHash: 'b', syncedHash: 'c' }, 'conflict'],
    [{ localHash: 'a', cloudHash: 'b' }, 'conflict']
  ])('%j → %s', (copies, expected) => {
    expect(resolveSync(copies)).toBe(expected);
  });
});

describe('cloud links', () => {
  beforeEach(() => localStorage.clear());

  it('remembers and forgets the synced hash per campaign', () => {
    setCloudLink('a', 'h1');
    setCloudLink('b', 'h2');
    expect(getCloudLink('a')).toEqual({ hash: 'h1' });
    removeCloudLink('a');
    expect(getCloudLink('a')).toBeNull();
    expect(readCloudLinks()).toEqual({ b: { hash: 'h2' } });
    clearCloudLinks();
    expect(readCloudLinks()).toEqual({});
  });

  it('ignores a broken value', () => {
    localStorage.setItem('tavern_cloud_links', '[1,2');
    expect(readCloudLinks()).toEqual({});
  });
});

describe('talking to Supabase', () => {
  it('lists without the heavy data, newest first', async () => {
    const client = fakeClient({ data: [{ id: 'a' }], error: null });
    expect(await listCloudCampaigns(client)).toEqual([{ id: 'a' }]);
    expect(client.calls[0]).toEqual(['from', CLOUD_TABLE]);
    expect(client.calls[1][1]).not.toMatch(/\bdata\b/);
    expect(client.calls[2]).toEqual(['order', 'updated_at', { ascending: false }]);
  });

  it('fetches one row with its data', async () => {
    const client = fakeClient({ data: { id: 'a', data: {} }, error: null });
    expect(await fetchCloudCampaign(client, 'a')).toEqual({ id: 'a', data: {} });
    expect(client.calls).toContainEqual(['eq', 'id', 'a']);
  });

  it('turns an error into a message for the player', async () => {
    const client = fakeClient({ data: null, error: { message: 'boom' } });
    await expect(listCloudCampaigns(client)).rejects.toThrow('No se pudo leer la lista de partidas en la nube. (boom)');
    await expect(deleteCloudCampaign(client, 'a')).rejects.toThrow(/borrar/);
  });

  it('upserts a campaign for the user', async () => {
    const client = fakeClient({ data: null, error: null });
    const { hash, conflict } = await uploadCampaign(client, campaign(), { userId: 'u1', keys: [] });
    expect(conflict).toBeUndefined();
    const upsert = client.calls.find(c => c[0] === 'upsert');
    expect(upsert[1]).toMatchObject({ id: 'camp_1', user_id: 'u1', content_hash: hash });
    expect(upsert[2]).toEqual({ onConflict: 'user_id,id' });
  });

  it('only overwrites the copy it expects, and reports a conflict otherwise', async () => {
    const ok = fakeClient({ data: [{ id: 'camp_1' }], error: null });
    expect((await uploadCampaign(ok, campaign(), { expectedHash: 'old', keys: [] })).conflict).toBe(false);
    expect(ok.calls).toContainEqual(['eq', 'content_hash', 'old']);

    const changed = fakeClient({ data: [], error: null });
    expect((await uploadCampaign(changed, campaign(), { expectedHash: 'old', keys: [] })).conflict).toBe(true);
  });

  it('explains the per-account limit when the database refuses a new campaign', async () => {
    const full = fakeClient({ data: null, error: { code: 'P0001', message: 'cloud_campaigns_limit: como mucho 20 partidas por cuenta', hint: 'Borra alguna partida de la nube para subir más.' } });
    const error = await uploadCampaign(full, campaign(), { userId: 'u1', keys: [] }).catch(e => e);
    expect(error.message).toBe(CLOUD_LIMIT_MESSAGE);
    expect(error.code).toBe('cloud_limit');
    expect(CLOUD_LIMIT_MESSAGE).toMatch(/Borra alguna partida de la nube para subir más/);
    expect(CLOUD_LIMIT).toBe(20);
  });

  it('tells the limit apart from other errors', () => {
    expect(isCloudLimitError({ message: 'cloud_campaigns_limit: como mucho 20 partidas por cuenta' })).toBe(true);
    expect(isCloudLimitError({ message: 'new row violates row-level security policy' })).toBe(false);
    expect(isCloudLimitError(null)).toBe(false);
  });
});
