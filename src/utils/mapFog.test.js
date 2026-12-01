import { describe, it, expect } from 'vitest';
import {
  hasFog, isKnown, initFog, occupiedNodeIds, mentionedNodes, discoverNodes, revealOccupied,
  neighbourIds, canTravelTo, explorationFind, discoveryLine, memberMarkers, MARKER_COLORS
} from './mapFog';
import { migrateCampaign } from './campaignStorage';
import { buildDMPrompt } from './dmPrompt';
import { createParty, LOCAL_CONTROLLER } from './party';
import { startApart } from './splitParty';

const node = (id, name, status = 'discovered', extra = {}) => ({ id, name, status, x: 10, y: 10, desc: `Desc ${name}`, ...extra });
const baseWorld = () => ({
  id: 'w', name: 'Mundo',
  mapNodes: [
    node('tavern', 'Taberna del Jabalí', 'current', { settlement: 'tavern' }),
    node('mill', 'Viejo Molino Quebrado'),
    node('dock', 'Embarcadero de Niebla'),
    node('ruins', 'Túmulo de Obsidiana', 'locked')
  ]
});
const hero = (name, extra = {}) => ({ name, class: 'Guerrero', level: 1, hp: 10, maxHp: 10, ac: 12, stats: {}, inventory: [], ...extra });

describe('fog of war: starting it', () => {
  it('a world without fog knows every place (nothing hidden until it starts)', () => {
    const world = baseWorld();
    expect(hasFog(world)).toBe(false);
    expect(isKnown(world, 'dock')).toBe(true);
  });

  it('starts with the place where the party is', () => {
    const world = initFog(baseWorld(), createParty([hero('Aria')]));
    expect(world.knownNodeIds).toEqual(['tavern']);
    expect(isKnown(world, 'mill')).toBe(false);
  });

  it('adds the places named in the chronicle (older saves: where they have been)', () => {
    const world = initFog(baseWorld(), createParty([hero('Aria')]), ['El grupo decide viajar hacia: "Viejo Molino Quebrado".']);
    expect(world.knownNodeIds).toEqual(['tavern', 'mill']);
  });

  it('leaves a world that already has fog as it is', () => {
    const world = { ...baseWorld(), knownNodeIds: ['tavern', 'dock'] };
    expect(initFog(world, createParty([hero('Aria')]), ['Viejo Molino Quebrado'])).toBe(world);
  });

  it('knows every group of a party apart', () => {
    const fresh = createParty([hero('Aria'), hero('Brom')]);
    const party = startApart(fresh, { [fresh.members[0].id]: 'mill', [fresh.members[1].id]: 'dock' }, { meetingNodeId: 'tavern' });
    expect(occupiedNodeIds(baseWorld(), party).sort()).toEqual(['dock', 'mill', 'tavern']);
    expect(initFog(baseWorld(), party).knownNodeIds.sort()).toEqual(['dock', 'mill', 'tavern']);
  });
});

describe('fog of war: discovering places', () => {
  const fogged = () => ({ ...baseWorld(), knownNodeIds: ['tavern'] });

  it('finds the unknown places named in a narration (accents, case and articles aside)', () => {
    const text = 'Un viejo pescador os habla del embarcadero de niebla y del tumulo de obsidiana.';
    expect(mentionedNodes(fogged(), text).map(n => n.id)).toEqual(['dock', 'ruins']);
    expect(mentionedNodes(fogged(), 'La Taberna del Jabalí sigue igual.')).toEqual([]);
    expect(mentionedNodes(fogged(), 'Un molino cualquiera.')).toEqual([]);
  });

  it('marks new places once and says which ones are new', () => {
    const first = discoverNodes(fogged(), ['mill', 'tavern', 'nowhere']);
    expect(first.discovered.map(n => n.id)).toEqual(['mill']);
    expect(first.world.knownNodeIds).toEqual(['tavern', 'mill']);
    const again = discoverNodes(first.world, ['mill']);
    expect(again.discovered).toEqual([]);
    expect(again.world).toBe(first.world);
  });

  it('reveals where the party is, and returns the same world when nothing changes', () => {
    const world = { ...fogged(), mapNodes: fogged().mapNodes.map(n => ({ ...n, status: n.id === 'dock' ? 'current' : n.status === 'current' ? 'discovered' : n.status })) };
    const party = createParty([hero('Aria')]);
    const next = revealOccupied(world, party);
    expect(next.knownNodeIds).toEqual(['tavern', 'dock']);
    expect(revealOccupied(next, party)).toBe(next);
  });

  it('an exploration finds the first unknown neighbour along the road', () => {
    expect(neighbourIds(baseWorld(), 'mill')).toEqual(['tavern', 'dock']);
    expect(explorationFind(fogged(), 'tavern').id).toBe('mill');
    expect(explorationFind({ ...fogged(), knownNodeIds: ['tavern', 'mill', 'dock'] }, 'dock').id).toBe('ruins');
    expect(explorationFind({ ...fogged(), knownNodeIds: ['tavern', 'mill'] }, 'tavern')).toBeNull();
  });

  it('writes a short line for the chronicle', () => {
    const [, mill, dock] = baseWorld().mapNodes;
    expect(discoveryLine([mill])).toBe('🗺️ Nuevo lugar en el mapa: **Viejo Molino Quebrado**.');
    expect(discoveryLine([mill, dock])).toBe('🗺️ Nuevos lugares en el mapa: **Viejo Molino Quebrado** y **Embarcadero de Niebla**.');
    expect(discoveryLine([])).toBe('');
  });
});

describe('fog of war: travelling', () => {
  const fogged = () => ({ ...baseWorld(), knownNodeIds: ['tavern'] });
  const byId = (world, id) => world.mapNodes.find(n => n.id === id);

  it('goes to known places and ventures into the unknown one step at a time', () => {
    const world = fogged();
    expect(canTravelTo(world, byId(world, 'tavern'))).toBe(false); // already there
    expect(canTravelTo(world, byId(world, 'mill'))).toBe(true); // unknown, next to the tavern
    expect(canTravelTo(world, byId(world, 'dock'))).toBe(false); // unknown, two steps away
    const named = { ...world, knownNodeIds: ['tavern', 'dock'] };
    expect(canTravelTo(named, byId(named, 'dock'))).toBe(true); // Duncan named it
  });

  it('never goes to a locked place, known or not', () => {
    const world = { ...fogged(), knownNodeIds: ['tavern', 'mill', 'dock', 'ruins'] };
    expect(canTravelTo(world, byId(world, 'ruins'))).toBe(false);
  });

  it('without fog, travels as before', () => {
    const world = baseWorld();
    expect(canTravelTo(world, byId(world, 'dock'))).toBe(true);
  });
});

describe('members on the map', () => {
  it('together: everyone at the current place, with an initial, a colour and whose they are', () => {
    const party = createParty([hero('Aria'), hero('brom', { controlledBy: 'p2' })]);
    const markers = memberMarkers(party, baseWorld(), { isMine: m => m.controlledBy === LOCAL_CONTROLLER });
    expect(markers.map(m => [m.name, m.initial, m.nodeId, m.mine])).toEqual([['Aria', 'A', 'tavern', true], ['brom', 'B', 'tavern', false]]);
    expect(markers.map(m => m.color)).toEqual(MARKER_COLORS.slice(0, 2));
    expect(markers[0].active).toBe(true);
  });

  it('apart: each one where their group is', () => {
    const fresh = createParty([hero('Aria'), hero('Brom'), hero('Cira')]);
    const [a, b, c] = fresh.members.map(m => m.id);
    const party = startApart(fresh, { [a]: 'mill', [b]: 'dock', [c]: 'mill' }, { meetingNodeId: 'tavern' });
    const places = Object.fromEntries(memberMarkers(party, baseWorld()).map(m => [m.name, m.nodeId]));
    expect(places).toEqual({ Aria: 'mill', Brom: 'dock', Cira: 'mill' });
  });
});

describe('saved campaigns and Duncan', () => {
  it('an older save loads with the places it has been to as known', () => {
    const camp = {
      id: 'c', title: 'Vieja', world: baseWorld(),
      character: hero('Aria'),
      messages: [{ sender: 'player', text: 'El grupo decide abandonar la posición y viajar hacia: "Embarcadero de Niebla".' }],
      events: ['Viaja a Embarcadero de Niebla']
    };
    const migrated = migrateCampaign(camp);
    expect(migrated.world.knownNodeIds).toEqual(['tavern', 'dock']);
    // Loading it again changes nothing
    expect(migrateCampaign(migrated).world.knownNodeIds).toEqual(['tavern', 'dock']);
  });

  it('Duncan is told which nearby places are still unknown', () => {
    const world = { ...baseWorld(), knownNodeIds: ['tavern'] };
    const prompt = buildDMPrompt({ playerAction: 'Exploro los alrededores', character: hero('Aria'), world, history: [], d20: 10 });
    expect(prompt).toContain('Lugares cercanos que el grupo aún no conoce: Viejo Molino Quebrado.');
    const allKnown = buildDMPrompt({ playerAction: 'x', character: hero('Aria'), world: { ...world, knownNodeIds: ['tavern', 'mill'] }, history: [], d20: 10 });
    expect(allKnown).not.toContain('Lugares cercanos');
  });
});
