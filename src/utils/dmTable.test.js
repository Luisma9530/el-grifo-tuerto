import { describe, it, expect } from 'vitest';
import {
  normalizeDmTable, isHumanDm, setDmEnabled, setDmNotes, addWhisper, whispersFor, narrationMessage, rollOpenCheck, describeOpenCheck, dmMapView, undiscoveredIds, dmCampaignStart,
  MAX_DM_NOTES, MAX_WHISPER
} from './dmTable';
import { migrateCampaign, createNewCampaign, getCampaignById } from './campaignStorage';
import { normalizeParty, activeSheet } from './party';
import { createParty } from './party';

const dice = (...values) => {
  const list = [...values];
  return () => list.shift();
};

describe('a human DM\'s table', () => {
  it('older campaigns have none; odd data is cleaned', () => {
    expect(normalizeDmTable(undefined)).toEqual({ enabled: false, notes: '', whispers: [], asks: [], log: [], events: [], prepared: [] });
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

describe('a new campaign directed by a human DM', () => {
  const world = { id: 'w', name: 'Oakhaven', initialStory: 'Hola', mapNodes: [{ id: 'tavern', name: 'Taberna', status: 'current' }, { id: 'mill', name: 'Molino', status: 'discovered' }] };

  it('starts with nobody, Duncan off and no suggestions', () => {
    const start = dmCampaignStart(world);
    expect(start.party.members).toEqual([]);
    expect(start.dmTable.enabled).toBe(true);
    expect(start.title).toBe('Oakhaven — con DM humano');
    expect(start.messages).toHaveLength(1);
    expect(start.messages[0].sender).toBe('system');
    expect(start.suggestedActions).toEqual([]);
    expect(dmCampaignStart(world, { title: ' Mi mesa ' }).title).toBe('Mi mesa');
  });

  it('an empty party is kept only for a human DM campaign', () => {
    expect(normalizeParty({ dmTable: { enabled: true }, party: { members: [], gold: 0 } })).toMatchObject({ members: [], activeId: null });
    expect(normalizeParty({ party: { members: [], gold: 0 } })).toBeNull();
    expect(activeSheet(normalizeParty({ dmTable: { enabled: true }, party: { members: [] } }))).toBeNull();
  });

  it('is saved, loaded and migrated without any character', () => {
    localStorage.clear();
    const saved = createNewCampaign(dmCampaignStart(world));
    expect(saved).toBeTruthy();
    const back = migrateCampaign(getCampaignById(saved.id));
    expect(back.party.members).toEqual([]);
    expect(back.character).toBeNull();
    expect(back.dmTable.enabled).toBe(true);
    expect(back.suggestedActions).toEqual([]);
    expect(back.messages[0].text).toContain('DM humano');
    expect(back.world.knownNodeIds).toBeDefined();
    localStorage.clear();
  });
});
