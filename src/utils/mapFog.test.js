import { describe, it, expect } from 'vitest';
import {
  hasFog, isKnown, initFog, occupiedNodeIds, mentionedNodes, discoverNodes, revealOccupied,
  neighbourIds, canTravelTo, explorationFind, discoveryLine, memberMarkers, visibleMarkers
} from './mapFog';
import { migrateCampaign } from './campaignStorage';
import { buildDMPrompt } from './dmPrompt';
import { createParty, LOCAL_CONTROLLER, PARTY_COLORS, addMember, removeMember, normalizeParty, withColors } from './party';
import { startApart, moveGroup, knows, meetCurrent } from './splitParty';
import { memberView, knownIdsFor, shareKnowledge, newAcquaintances, initKnowledge, fogForPlayers } from './mapFog';
import { buildSections } from '../online/snapshot';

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

  it('leaves the places of a world that already has fog as they are', () => {
    const world = { ...baseWorld(), knownNodeIds: ['tavern', 'dock'] };
    const party = createParty([hero('Aria')]);
    const next = initFog(world, party, ['Viejo Molino Quebrado']);
    expect(next.knownNodeIds).toEqual(['tavern', 'dock']);
    expect(next.knownBy).toEqual({ [party.members[0].id]: ['tavern', 'dock'] });
    expect(initFog(next, party)).toBe(next);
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
    expect(markers.map(m => m.color)).toEqual(PARTY_COLORS.slice(0, 2));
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

describe('each member keeps their colour', () => {
  it('a new party gives the colours in order', () => {
    const party = createParty([hero('Aria'), hero('Brom'), hero('Cira')]);
    expect(party.members.map(m => m.color)).toEqual(PARTY_COLORS.slice(0, 3));
  });

  it('nobody changes colour when someone leaves, and a newcomer takes the free one', () => {
    const party = createParty([hero('Aria'), hero('Brom'), hero('Cira')]);
    const left = removeMember(party, party.members[0].id).party;
    expect(left.members.map(m => m.color)).toEqual(PARTY_COLORS.slice(1, 3));
    const joined = addMember(left, hero('Dana')).party;
    expect(joined.members.map(m => m.color)).toEqual([PARTY_COLORS[1], PARTY_COLORS[2], PARTY_COLORS[0]]);
    const markers = memberMarkers(joined, baseWorld());
    expect(markers.map(m => m.color)).toEqual([PARTY_COLORS[1], PARTY_COLORS[2], PARTY_COLORS[0]]);
  });

  it('older saves get them by their current order; repeated ones are fixed', () => {
    const party = normalizeParty({ party: { members: [hero('Aria', { id: 'a' }), hero('Brom', { id: 'b' })], gold: 0 } });
    expect(party.members.map(m => m.color)).toEqual(PARTY_COLORS.slice(0, 2));
    const repeated = withColors({ members: [{ id: 'a', color: PARTY_COLORS[2] }, { id: 'b', color: PARTY_COLORS[2] }] });
    expect(repeated.members.map(m => m.color)).toEqual([PARTY_COLORS[2], PARTY_COLORS[0]]);
    expect(withColors(repeated)).toBe(repeated);
  });
});

describe('who knows whom', () => {
  const apartParty = () => {
    const fresh = createParty([hero('Aria'), hero('Brom'), hero('Cira')]);
    const [a, b, c] = fresh.members.map(m => m.id);
    return { ids: [a, b, c], party: meetCurrent(startApart(fresh, { [a]: 'mill', [b]: 'dock', [c]: 'mill' }, { meetingNodeId: 'tavern' })) };
  };

  it('together, everybody knows everybody', () => {
    const party = createParty([hero('Aria'), hero('Brom')]);
    expect(knows(party, party.members[0].id, party.members[1].id)).toBe(true);
  });

  it('apart, only those in the same group know each other', () => {
    const { ids: [a, b, c], party } = apartParty();
    expect(knows(party, a, c)).toBe(true);
    expect(knows(party, a, b)).toBe(false);
  });

  it('once two groups meet they keep knowing each other', () => {
    const { ids: [a, b], party } = apartParty();
    const brom = party.split.groups.find(g => g.memberIds.includes(b));
    const met = meetCurrent(moveGroup(party, brom.id, 'mill').party);
    expect(knows(met, a, b)).toBe(true);
    // Apart again: still acquainted
    const again = meetCurrent({ ...met, split: party.split });
    expect(knows(again, a, b)).toBe(true);
    expect(meetCurrent(again)).toBe(again);
  });

  it('older saves: those together now know each other; the saved pairs are kept', () => {
    const { ids: [a, b], party } = apartParty();
    const old = { ...party };
    delete old.acquaintances;
    const loaded = normalizeParty({ party: old });
    expect(knows(loaded, a, b)).toBe(false);
    const saved = normalizeParty({ party: { ...party, acquaintances: [...party.acquaintances, [a, b], ['x', a]] } });
    expect(knows(saved, a, b)).toBe(true);
    expect(saved.acquaintances.some(pair => pair.includes('x'))).toBe(false);
  });

  it('online, a player sees on the map only theirs and those they know', () => {
    const { ids: [a, b, c], party } = apartParty();
    const markers = memberMarkers(party, baseWorld());
    expect(visibleMarkers(markers, party, [b]).map(m => m.id)).toEqual([b]);
    expect(visibleMarkers(markers, party, [a]).map(m => m.id)).toEqual([a, c]);
    const brom = party.split.groups.find(g => g.memberIds.includes(b));
    const met = meetCurrent(moveGroup(party, brom.id, 'mill').party);
    expect(visibleMarkers(memberMarkers(met, baseWorld()), met, [b]).map(m => m.id)).toEqual([a, b, c]);
    // Alone (or a viewer without characters): everyone
    expect(visibleMarkers(markers, party, null)).toHaveLength(3);
  });
});

describe('discoveries are shared only between those who know each other', () => {
  // Aria and Cira start at the mill, Brom at the dock; nobody has met yet
  const start = () => {
    const fresh = createParty([hero('Aria'), hero('Brom'), hero('Cira')]);
    const [a, b, c] = fresh.members.map(m => m.id);
    const party = startApart(fresh, { [a]: 'mill', [b]: 'dock', [c]: 'mill' }, { meetingNodeId: 'tavern' });
    const world = revealOccupied(initFog(baseWorld(), party), party);
    return { a, b, c, party, world };
  };

  it('apart, each one knows only their starting place', () => {
    const { a, b, c, world } = start();
    expect(knownIdsFor(world, [a]).sort()).toEqual(['mill']);
    expect(knownIdsFor(world, [c]).sort()).toEqual(['mill']);
    expect(knownIdsFor(world, [b])).toEqual(['dock']);
    // The map of a player who plays Brom: the mill is unknown to them
    expect(isKnown(memberView(world, [b]), 'mill')).toBe(false);
    // Alone (all of them): everything known
    expect(memberView(world, null)).toBe(world);
    expect(memberView(world, [], { strict: true }).knownNodeIds).toEqual([]);
  });

  it('what one discovers goes to those who know them, not to the others', () => {
    const { a, b, c, party, world } = start();
    const res = discoverNodes(world, ['tavern'], { party, by: [a] });
    expect(res.discovered.map(n => n.id)).toEqual(['tavern']);
    expect(knownIdsFor(res.world, [c])).toContain('tavern');
    expect(knownIdsFor(res.world, [b])).not.toContain('tavern');
    // Brom names the same place later: new for him
    expect(discoverNodes(res.world, ['tavern'], { party, by: [b] }).discovered.map(n => n.id)).toEqual(['tavern']);
  });

  it('when two groups meet they put their discoveries together, and keep sharing after splitting again', () => {
    const { a, b, party, world } = start();
    const brom = party.split.groups.find(g => g.memberIds.includes(b));
    const met = meetCurrent(moveGroup(party, brom.id, 'mill').party);
    const pairs = newAcquaintances(party, met);
    expect(pairs.length).toBe(2);
    const shared = shareKnowledge(world, pairs);
    expect(knownIdsFor(shared, [a]).sort()).toEqual(['dock', 'mill']);
    expect(knownIdsFor(shared, [b]).sort()).toEqual(['dock', 'mill']);
    expect(shareKnowledge(shared, pairs)).toBe(shared);
    // Apart again: what Aria discovers, Brom learns too
    const apart = { ...met, split: party.split };
    const later = discoverNodes(shared, ['ruins'], { party: apart, by: [a] }).world;
    expect(knownIdsFor(later, [b])).toContain('ruins');
  });

  it('each member learns the place where they are', () => {
    const { b, party, world } = start();
    const brom = party.split.groups.find(g => g.memberIds.includes(b));
    const moved = { ...party, split: { ...party.split, groups: party.split.groups.map(g => (g.id === brom.id ? { ...g, nodeId: 'tavern' } : g)) } };
    const next = revealOccupied(world, moved);
    expect(knownIdsFor(next, [b]).sort()).toEqual(['dock', 'tavern']);
    expect(revealOccupied(next, moved)).toBe(next);
  });

  it('older saves: the places known go to those who lived them', () => {
    const { a, b, party } = start();
    const [millGroup, dockGroup] = [party.split.groups.find(g => g.memberIds.includes(a)), party.split.groups.find(g => g.memberIds.includes(b))];
    const world = { ...baseWorld(), knownNodeIds: ['mill', 'dock', 'tavern'] };
    const messages = [
      { sender: 'duncan', text: 'Os hablan de la Taberna del Jabalí.', groupId: millGroup.id },
      { sender: 'duncan', text: 'Aquí solo hay niebla.', groupId: dockGroup.id }
    ];
    const next = initKnowledge(world, party, messages);
    expect(knownIdsFor(next, [a]).sort()).toEqual(['mill', 'tavern']);
    expect(knownIdsFor(next, [b])).toEqual(['dock']);
    // Together: everything known is everyone's
    const together = createParty([hero('Aria'), hero('Brom')]);
    const all = initKnowledge(world, together, []);
    expect(knownIdsFor(all, [together.members[1].id])).toEqual(['mill', 'dock', 'tavern']);
  });
});

describe('what the players of a human DM receive of the map', () => {
  const world = {
    name: 'Oakhaven',
    mapNodes: [
      node('tavern', 'Taberna del Jabalí', 'current'),
      node('mill', 'Viejo Molino', 'discovered', { notes: 'nota del DM' }),
      node('ruins', 'Túmulo de Obsidiana', 'locked', { settlement: 'ruin', notes: 'El lich duerme aquí' })
    ],
    knownNodeIds: ['tavern', 'mill'],
    knownBy: { a: ['tavern', 'mill'], b: ['tavern'] },
    startZones: [{ id: 'tavern', name: 'Taberna del Jabalí' }, { id: 'ruins', name: 'Túmulo de Obsidiana' }]
  };

  it('the unknown places go without name, description or notes; the known ones as they are', () => {
    const sent = fogForPlayers(world);
    expect(sent.mapNodes[0]).toBe(world.mapNodes[0]);
    expect(sent.mapNodes[1]).toBe(world.mapNodes[1]);
    expect(sent.mapNodes[2]).toEqual({ id: 'ruins', name: '', desc: '', settlement: null, status: 'locked', x: 10, y: 10 });
    expect(JSON.stringify(sent)).not.toMatch(/Obsidiana|lich/);
    expect(sent.startZones).toEqual([{ id: 'tavern', name: 'Taberna del Jabalí' }]);
    // What each member knows is still there: each player sees only theirs
    expect(memberView(sent, ['b'], { strict: true }).knownNodeIds).toEqual(['tavern']);
    // The map can still be drawn and explored: an unknown place next to a known one
    expect(canTravelTo(sent, sent.mapNodes[1])).toBe(true);
    // A world without fog: as it is
    const open = { mapNodes: world.mapNodes };
    expect(fogForPlayers(open)).toBe(open);
    expect(fogForPlayers(null)).toBeNull();
  });

  it('only with a human DM the shared world is filtered', () => {
    expect(JSON.stringify(buildSections({ world, humanDm: true }).world)).not.toMatch(/Obsidiana/);
    expect(buildSections({ world, humanDm: true }).world.mapNodes).toHaveLength(3);
    expect(buildSections({ world }).world).toBe(world);
  });
});
