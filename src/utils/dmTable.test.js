import { describe, it, expect } from 'vitest';
import {
  normalizeDmTable, isHumanDm, setDmEnabled, setDmNotes, addWhisper, whispersFor, narrationMessage, rollOpenCheck, describeOpenCheck, dmMapView, undiscoveredIds,
  MAX_DM_NOTES, MAX_WHISPER
} from './dmTable';
import { migrateCampaign } from './campaignStorage';
import { createParty } from './party';

const dice = (...values) => {
  const list = [...values];
  return () => list.shift();
};

describe('a human DM\'s table', () => {
  it('older campaigns have none; odd data is cleaned', () => {
    expect(normalizeDmTable(undefined)).toEqual({ enabled: false, notes: '', whispers: [] });
    const table = normalizeDmTable({ enabled: true, notes: 'x'.repeat(MAX_DM_NOTES + 5), whispers: [null, { to: 'ana', text: '  hola ' , at: 5 }, { to: '', text: 'x' }, { to: 'bea', text: '' }] });
    expect(table.enabled).toBe(true);
    expect(table.notes).toHaveLength(MAX_DM_NOTES);
    expect(table.whispers).toEqual([{ id: 'w_5', to: 'ana', toName: '', text: 'hola', at: 5 }]);
    expect(isHumanDm({ dmTable: table })).toBe(true);
    expect(isHumanDm({})).toBe(false);
  });

  it('is saved with the campaign (migrateCampaign keeps it)', () => {
    const campaign = migrateCampaign({ id: 'c', party: createParty([{ id: 'brena', name: 'Brena', hp: 10, maxHp: 10 }]), dmTable: { enabled: true, notes: 'El posadero miente' } });
    expect(campaign.dmTable).toMatchObject({ enabled: true, notes: 'El posadero miente' });
    expect(migrateCampaign({ id: 'c', party: createParty([{ id: 'brena', name: 'Brena', hp: 10, maxHp: 10 }]) }).dmTable.enabled).toBe(false);
  });

  it('turns on and off, and keeps the notes', () => {
    let table = setDmEnabled(undefined, true);
    table = setDmNotes(table, 'Secreto');
    expect(table).toMatchObject({ enabled: true, notes: 'Secreto' });
    expect(setDmEnabled(table, false)).toMatchObject({ enabled: false, notes: 'Secreto' });
  });

  it('whispers go to one player, each player reads only theirs', () => {
    let res = addWhisper(normalizeDmTable({ enabled: true }), { to: 'ana', toName: 'Ana', text: 'Ves una trampilla', at: 10 });
    expect(res.ok).toBe(true);
    res = addWhisper(res.table, { to: 'bea', toName: 'Bea', text: 'Te sientes observada', at: 20 });
    expect(whispersFor(res.table, 'ana')).toEqual([{ id: expect.any(String), at: 10, text: 'Ves una trampilla' }]);
    expect(whispersFor(res.table, 'bea')).toHaveLength(1);
    expect(addWhisper(res.table, { to: 'ana', text: '   ' }).ok).toBe(false);
    expect(addWhisper(res.table, { to: '', text: 'Hola' }).ok).toBe(false);
    expect(addWhisper(res.table, { to: 'ana', text: 'x'.repeat(MAX_WHISPER + 50) }).whisper.text).toHaveLength(MAX_WHISPER);
  });

  it('the narration is a line in the narrator\'s style', () => {
    expect(narrationMessage('  La puerta cruje.\nAlgo se mueve. ', 'Luisma', '21:00')).toEqual({ sender: 'dm', by: 'Luisma', text: 'La puerta cruje.\nAlgo se mueve.', timestamp: '21:00' });
    expect(narrationMessage('   ', 'Luisma')).toBeNull();
    expect(narrationMessage('Hola', '').by).toBe('El DM');
  });

  it('rolls a check without a DC: the DM decides what it achieves', () => {
    const plain = rollOpenCheck({ modifier: 3 }, dice(14));
    expect(plain).toEqual({ rolls: [14], natural: 14, modifier: 3, total: 17 });
    expect(describeOpenCheck('Brena', 'Percepción', plain)).toBe('🎲 Brena tira Percepción: 14 + 3 = 17. El DM decide qué consigue.');
    const adv = rollOpenCheck({ modifier: 1, advantage: true }, dice(4, 18));
    expect(adv.natural).toBe(18);
    expect(describeOpenCheck('Brena', 'Sigilo', adv, { advantage: true })).toContain('(ventaja: 4 y 18)');
    const dis = rollOpenCheck({ modifier: 0, disadvantage: true, penalty: 2 }, dice(20, 1));
    expect(dis).toMatchObject({ natural: 1, total: -1 });
    expect(describeOpenCheck('Brena', 'Atletismo', dis, { disadvantage: true })).toContain('¡1 natural!');
    // Advantage and disadvantage cancel out: one die
    expect(rollOpenCheck({ advantage: true, disadvantage: true }, dice(9, 2)).rolls).toEqual([9]);
  });

  it('the DM sees the whole map, without fog', () => {
    const world = { mapNodes: [{ id: 'a' }, { id: 'b' }], knownNodeIds: ['a'], knownBy: { brena: ['a'] } };
    expect(dmMapView(world)).toEqual({ mapNodes: world.mapNodes });
    expect(world.knownNodeIds).toEqual(['a']);
    const open = { mapNodes: [] };
    expect(dmMapView(open)).toBe(open);
  });

  it('marks the places the players have not discovered yet', () => {
    const world = { mapNodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], knownNodeIds: ['a'] };
    expect(undiscoveredIds(world)).toEqual(['b', 'c']);
    expect(undiscoveredIds({ mapNodes: [{ id: 'a' }] })).toEqual([]);
  });
});
