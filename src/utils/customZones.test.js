import { describe, it, expect } from 'vitest';
import {
  normalizeZone, describeZone, addZoneToWorld, resolveZoneLinks, roadPairs, normalizeWorldZones, zoneNotes,
  MAX_HAZARDS, MAX_CONNECTIONS
} from './customZones';
import { neighbourIds, canTravelTo, fogForPlayers, explorationFind } from './mapFog';
import { PRESET_WORLDS } from '../data/gameData';
import { migrateCampaign } from './campaignStorage';

const world = () => JSON.parse(JSON.stringify(PRESET_WORLDS.find(w => w.id === 'oakhaven')));
const crypt = {
  name: 'Cripta de los Susurros',
  desc: 'Una cripta húmeda bajo el molino.\nHuele a cera vieja.',
  terrain: 'dungeon',
  hazards: ['Suelo que cede', 'Gas somnífero', 'Suelo que cede'],
  connections: [{ type: 'place', name: 'viejo molino quebrado' }, { type: 'zone', libraryId: 'lib-bog', name: 'Ciénaga Negra' }, { type: 'place', name: 'Ciudad de Plata' }],
  board: { libraryId: 'lib-b1', name: 'Sala de los nichos' }
};
const bog = { name: 'Ciénaga Negra', desc: 'Agua quieta y niebla.', terrain: 'forest', hazards: [], connections: [{ type: 'zone', libraryId: 'lib-crypt', name: 'Cripta de los Susurros' }] };

describe('a custom zone', () => {
  it('keeps name, description, terrain, dangers and connections, cleaned', () => {
    const z = normalizeZone({ ...crypt, extra: 'x', terrain: 'lava', connections: [...crypt.connections, { type: 'place', name: 'Cripta de los Susurros' }, { type: 'place', name: '' }] });
    expect(z.name).toBe('Cripta de los Susurros');
    expect(z.desc).toContain('\n');
    expect(z.terrain).toBe('open');
    expect(z.hazards).toEqual(['Suelo que cede', 'Gas somnífero']);
    // (not to itself, not empty)
    expect(z.connections).toHaveLength(3);
    expect(z.extra).toBeUndefined();
    expect(normalizeZone({ name: '  ' })).toBeNull();
    const many = normalizeZone({ name: 'A', hazards: Array.from({ length: 10 }, (_, i) => `p${i}`), connections: Array.from({ length: 10 }, (_, i) => ({ type: 'place', name: `L${i}` })) });
    expect(many.hazards).toHaveLength(MAX_HAZARDS);
    expect(many.connections).toHaveLength(MAX_CONNECTIONS);
    expect(describeZone(crypt)).toBe('Mazmorra · 2 peligros · conecta con viejo molino quebrado, Ciénaga Negra, Ciudad de Plata · tablero: Sala de los nichos');
  });
});

describe('zones in the world', () => {
  it('joins the zone by road to the places it names; the rest stays pending', () => {
    const res = addZoneToWorld(world(), crypt, { libraryId: 'lib-crypt', boardId: 'board_1', at: 1 });
    expect(res.ok).toBe(true);
    expect(res.node.links).toEqual(['mill']);
    expect(res.node.zone).toMatchObject({ terrain: 'dungeon', libraryId: 'lib-crypt', boardId: 'board_1' });
    expect(res.pending).toEqual(['Ciénaga Negra', 'Ciudad de Plata']);
    expect(res.node.status).toBe('discovered');
    expect(neighbourIds(res.world, res.node.id)).toEqual(['mill']);
    expect(neighbourIds(res.world, 'mill')).toEqual(['tavern', 'dock', res.node.id]);
    // The preset chain does not change: the zone is not part of it
    expect(neighbourIds(res.world, 'ruins')).toEqual(['dock']);
    expect(roadPairs(res.world)).toContainEqual([res.node.id, 'mill']);
    expect(zoneNotes(res.node)).toMatch(/sin camino a: Ciénaga Negra, Ciudad de Plata/);
  });

  it('a pending connection becomes a road when that zone arrives, both ways', () => {
    const first = addZoneToWorld(world(), crypt, { libraryId: 'lib-crypt', at: 1 });
    const second = addZoneToWorld(first.world, bog, { libraryId: 'lib-bog', at: 2 });
    expect(second.ok).toBe(true);
    const cryptNode = second.world.mapNodes.find(n => n.id === first.node.id);
    expect(cryptNode.links).toEqual(['mill', second.node.id]);
    expect(cryptNode.zone.pending.map(c => c.name)).toEqual(['Ciudad de Plata']);
    expect(neighbourIds(second.world, second.node.id)).toEqual([first.node.id]);
    expect(roadPairs(second.world).filter(([a, b]) => [a, b].includes(second.node.id))).toHaveLength(1);
  });

  it('never twice, nor with the name of another place', () => {
    const first = addZoneToWorld(world(), crypt, { libraryId: 'lib-crypt' });
    expect(addZoneToWorld(first.world, crypt, { libraryId: 'lib-crypt' }).ok).toBe(false);
    expect(addZoneToWorld(world(), { name: 'Taberna del Jabalí' }).error).toMatch(/Ya hay un lugar/);
    expect(addZoneToWorld({ name: 'x' }, crypt).ok).toBe(false);
  });

  it('with fog: an unknown zone next to a known place can be ventured into; one without roads cannot', () => {
    const fogged = { ...world(), knownNodeIds: ['tavern', 'mill'] };
    const res = addZoneToWorld(fogged, crypt, { libraryId: 'lib-crypt' });
    expect(canTravelTo(res.world, res.node)).toBe(true);
    expect(explorationFind(res.world, 'mill')?.id).toBe('dock');
    const lonely = addZoneToWorld(fogged, { name: 'Isla perdida', connections: [{ type: 'place', name: 'Atlantis' }] });
    expect(canTravelTo(lonely.world, lonely.node)).toBe(false);
  });

  it('the players of a human DM never get its terrain nor dangers; an unknown one keeps its roads only', () => {
    const fogged = { ...world(), knownNodeIds: ['tavern', 'mill'] };
    const res = addZoneToWorld(fogged, crypt, { libraryId: 'lib-crypt' });
    const hidden = fogForPlayers(res.world).mapNodes.find(n => n.id === res.node.id);
    expect(hidden).toEqual({ id: res.node.id, name: '', desc: '', settlement: null, status: 'discovered', x: res.node.x, y: res.node.y, links: ['mill'] });
    const known = fogForPlayers({ ...res.world, knownNodeIds: [...fogged.knownNodeIds, res.node.id] }).mapNodes.find(n => n.id === res.node.id);
    expect(known.name).toBe('Cripta de los Susurros');
    expect(known.zone).toBeUndefined();
  });

  it('is saved with the campaign; roads to places that are gone are dropped', () => {
    const res = addZoneToWorld(world(), crypt, { libraryId: 'lib-crypt' });
    const broken = { ...res.world, mapNodes: res.world.mapNodes.map(n => (n.id === res.node.id ? { ...n, links: ['mill', 'nowhere'], zone: { ...n.zone, hazards: 'x' } } : n)) };
    const camp = migrateCampaign({ world: broken, character: { name: 'A', hp: 5, maxHp: 5 }, messages: [] });
    const node = camp.world.mapNodes.find(n => n.id === res.node.id);
    expect(node.links).toEqual(['mill']);
    expect(node.zone.hazards).toEqual([]);
    // A preset world is left as it is
    const plain = world();
    expect(normalizeWorldZones(plain)).toBe(plain);
    expect(resolveZoneLinks(plain)).toBe(plain);
  });
});

describe('taking a zone out of the world', () => {
  it('only when nobody is there; its roads go and the zones that led to it wait again', async () => {
    const { removeZoneFromWorld } = await import('./customZones');
    const bogZone = { name: 'Ciénaga Negra', connections: [{ type: 'zone', libraryId: 'lib-crypt', name: 'Cripta de los Susurros' }] };
    const first = addZoneToWorld({ ...world(), knownNodeIds: ['tavern', 'mill'], knownBy: { a: ['tavern'] } }, crypt, { libraryId: 'lib-crypt', boardId: 'board_1', at: 1 });
    const second = addZoneToWorld(first.world, bogZone, { libraryId: 'lib-bog', at: 2 });
    const cryptId = first.node.id;
    const withKnown = { ...second.world, knownNodeIds: [...second.world.knownNodeIds, cryptId], knownBy: { a: ['tavern', cryptId] } };
    // Somebody there: no
    expect(removeZoneFromWorld(withKnown, cryptId, { occupied: [cryptId] }).ok).toBe(false);
    const current = { ...withKnown, mapNodes: withKnown.mapNodes.map(n => ({ ...n, status: n.id === cryptId ? 'current' : n.status === 'current' ? 'discovered' : n.status })) };
    expect(removeZoneFromWorld(current, cryptId).error).toMatch(/Alguien del grupo/);
    // Not a custom zone: no
    expect(removeZoneFromWorld(withKnown, 'mill').ok).toBe(false);
    const res = removeZoneFromWorld(withKnown, cryptId);
    expect(res.ok).toBe(true);
    expect(res.world.mapNodes.some(n => n.id === cryptId)).toBe(false);
    expect(res.world.knownNodeIds).not.toContain(cryptId);
    expect(res.world.knownBy.a).toEqual(['tavern']);
    expect(neighbourIds(res.world, 'mill')).toEqual(['tavern', 'dock']);
    const bog = res.world.mapNodes.find(n => n.id === second.node.id);
    expect(bog.links).toBeUndefined();
    expect(bog.zone.pending).toEqual([{ type: 'zone', libraryId: 'lib-crypt', name: 'Cripta de los Susurros' }]);
    // It comes back: the road is there again
    const again = addZoneToWorld(res.world, crypt, { libraryId: 'lib-crypt', at: 3 });
    expect(again.world.mapNodes.find(n => n.id === bog.id).links).toEqual([again.node.id]);
  });
});
