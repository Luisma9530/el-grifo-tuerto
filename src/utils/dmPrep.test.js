import { describe, it, expect } from 'vitest';
import { normalizePrepared, normalizePreparedList, savePrepared, removePrepared, preparedById, describePrepared, MAX_PREPARED } from './dmPrep';
import { draftFight, placeInDraft, preparedFromDraft, startDraft, placeholderHeroes } from './dmCombat';
import { draftFromPrepared, preparedGroups } from './dmPrepLaunch';
import { placeTrap } from './encounter';
import { normalizeDmTable } from './dmTable';
import { buildCharacter, emptyDraft, sanitizeDraft } from './characterBuilder';
import { getMonster, eliteVersion } from './bestiary';
import { positionOf } from './battlemap';
import { buildSections } from '../online/snapshot';

const fighter = (name, id) => buildCharacter(sanitizeDraft({
  ...emptyDraft(), classId: 'fighter', backgroundId: 'soldier', speciesId: 'orc',
  baseScores: { fue: 15, des: 14, con: 13, int: 8, sab: 10, car: 12 },
  bonus: { mode: 'twoOne', plus2: 'fue', plus1: 'con' },
  classSkills: ['acrobatics', 'survival'], name, languages: ['Enano', 'Élfico']
}), { id });

const ten = () => 10;
const pit = { kind: 'trap', name: 'Foso oculto', text: 'El suelo cede.', save: 'des', dc: 13, damage: '2d6', damageType: 'contundente', half: false, condition: 'derribado' };

/** A draft of a goblin boss (elite) and two wolves, placed by hand, with a trap and one creature the DM plays. */
function preparedDraft(heroes) {
  const groups = [
    { monster: eliteVersion(getMonster('goblinBoss')), count: 1, elite: true, name: 'Rasca' },
    { monster: getMonster('wolf'), count: 2 }
  ];
  let draft = draftFight(groups, heroes, { terrain: 'forest', seed: 7 }, ten);
  const free = [];
  for (let y = 0; y < 4 && free.length < 4; y++) for (let x = 0; x < 12 && free.length < 4; x++) {
    if (!draft.map.obstacles.some(o => o.x === x && o.y === y)) free.push({ x, y });
  }
  draft.enemies.forEach((e, i) => { draft = placeInDraft(draft, e.uid, free[i]).draft; });
  draft = placeTrap(draft, free[3], pit).encounter;
  draft = { ...draft, dmControlled: [draft.enemies[0].uid] };
  return { draft, groups, free };
}

describe('prepared fights', () => {
  it('a draft is saved with its creatures, elites, board, places, traps and the creatures the DM plays', () => {
    const { draft, groups, free } = preparedDraft([fighter('Brega', 'a')]);
    const prep = preparedFromDraft(draft, groups, { name: 'Emboscada en el puente', note: 'Si cruzan de noche' });
    const res = savePrepared(normalizeDmTable({ enabled: true }), prep, 1000);
    expect(res.ok).toBe(true);
    const saved = res.table.prepared[0];
    expect(saved.groups).toEqual([{ monsterId: 'goblinBoss', count: 1, elite: true, name: 'Rasca' }, { monsterId: 'wolf', count: 2, elite: false, name: '' }]);
    expect(saved.terrain).toBe('forest');
    expect(saved.board.obstacles).toEqual(draft.map.obstacles);
    expect(saved.placements[draft.enemies[0].uid]).toEqual(free[0]);
    expect(saved.traps).toHaveLength(1);
    expect(saved.dmControlled).toEqual([draft.enemies[0].uid]);
    expect(describePrepared(saved, id => getMonster(id)?.name)).toContain('3 criaturas');
    // Saved and loaded again with the campaign
    expect(normalizeDmTable(JSON.parse(JSON.stringify(res.table))).prepared).toEqual(res.table.prepared);
  });

  it('launched, it comes back as a draft with everything in place for the party of the moment', () => {
    const { draft, groups, free } = preparedDraft([fighter('Brega', 'a')]);
    const prep = savePrepared({}, preparedFromDraft(draft, groups, { name: 'Puente' })).prepared;
    // Now three heroes (other ids) play it
    const heroes = [fighter('Kael', 'k'), fighter('Lia', 'l'), fighter('Mo', 'm')];
    const out = draftFromPrepared(prep, heroes, ten, 99);
    expect(out.missing).toBe(0);
    expect(out.groups.map(g => g.monster.id)).toEqual(['goblinBoss', 'wolf']);
    expect(out.groups[0].elite).toBe(true);
    expect(out.groups[0].monster.hp).toBe(eliteVersion(getMonster('goblinBoss')).hp);
    expect(out.draft.map.obstacles).toEqual(draft.map.obstacles);
    out.draft.enemies.forEach((e, i) => expect(positionOf(out.draft.map, e.uid)).toEqual(free[i]));
    heroes.forEach(h => expect(positionOf(out.draft.map, h.id)).toBeTruthy());
    expect(out.draft.traps).toHaveLength(1);
    expect(out.draft.traps[0]).toMatchObject({ x: free[3].x, y: free[3].y });
    expect(out.draft.dmControlled).toEqual([out.draft.enemies[0].uid]);
    expect(out.draft.enemies[0].name).toBe('Rasca');
    // And it starts as any fight the DM set up
    const started = startDraft(out.draft, heroes, ten);
    expect(started.encounter.status).toBe('active');
  });

  it('a creature no longer in the bestiary is left out; ids, names and lists are cleaned', () => {
    expect(normalizePrepared({ name: 'x', groups: [] })).toBe(null);
    expect(normalizePrepared({ name: '', groups: [{ monsterId: 'wolf' }] })).toBe(null);
    const p = normalizePrepared({ name: ' Lobos ', groups: [{ monsterId: 'wolf', count: 99 }, { monsterId: 'nope<script>' }, { monsterId: 'dragonDeMentira' }], terrain: 'lava', placements: { 'wolf-1': { x: 1, y: 'a' } } });
    expect(p.name).toBe('Lobos');
    expect(p.groups).toEqual([{ monsterId: 'wolf', count: 10, elite: false, name: '' }, { monsterId: 'dragonDeMentira', count: 1, elite: false, name: '' }]);
    expect(p.terrain).toBe('open');
    expect(p.placements).toEqual({});
    expect(preparedGroups(p).map(g => g.monster.id)).toEqual(['wolf']);
  });

  it('save replaces by id, refuses without a name or past the limit; remove', () => {
    let table = normalizeDmTable({ enabled: true });
    expect(savePrepared(table, { name: '', groups: [{ monsterId: 'wolf' }] }).ok).toBe(false);
    const first = savePrepared(table, { name: 'Lobos', groups: [{ monsterId: 'wolf', count: 2 }] });
    table = first.table;
    const again = savePrepared(table, { ...first.prepared, name: 'Lobos hambrientos' });
    expect(again.table.prepared).toHaveLength(1);
    expect(preparedById(again.table, first.prepared.id).name).toBe('Lobos hambrientos');
    expect(removePrepared(again.table, first.prepared.id).prepared).toEqual([]);
    let full = { prepared: [] };
    for (let i = 0; i < MAX_PREPARED; i++) full = savePrepared(full, { name: `E${i}`, groups: [{ monsterId: 'wolf' }] }, i + 1).table;
    expect(savePrepared(full, { name: 'Otro', groups: [{ monsterId: 'wolf' }] }).ok).toBe(false);
    expect(normalizePreparedList(full.prepared)).toHaveLength(MAX_PREPARED);
  });

  it('prepared before anybody has a character (stand-in heroes), launched with the real party', () => {
    const stand = placeholderHeroes(3, 2);
    expect(stand.map(h => h.level)).toEqual([2, 2, 2]);
    const { draft, groups } = preparedDraft(stand);
    expect(Object.values(draft.map.tokens).filter(t => t.side === 'hero')).toHaveLength(3);
    const prep = preparedFromDraft(draft, groups, { name: 'Sin grupo aún' });
    expect(JSON.stringify(prep)).not.toContain('prep-hero');
    const out = draftFromPrepared(prep, [fighter('Brega', 'a')], ten, 3);
    expect(out.missing).toBe(0);
    expect(out.draft.heroIds).toEqual(['a']);
  });

  it('never reaches the players', () => {
    const table = savePrepared(normalizeDmTable({ enabled: true }), { name: 'Secreto', groups: [{ monsterId: 'wolf' }] }).table;
    const sections = buildSections({ campaignTitle: 't', world: { name: 'w', mapNodes: [] }, party: { members: [], gold: 0 }, messages: [], humanDm: true, dmTable: table });
    expect(JSON.stringify(sections)).not.toContain('Secreto');
  });
});
