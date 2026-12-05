// The living world map: fog of war and where each member of the party is.
//
// Fog of war (plain data inside the world, so it is saved with the campaign,
// copied to the cloud and shared online with the rest of the world):
//   world.knownNodeIds: ids of the map nodes somebody of the party knows (all
//     of them together). A node outside the list is drawn as an unknown place
//     (no name, no description). Alone, this is what the map shows.
//   world.knownBy: { [memberId]: [nodeId, ...] } what each member knows.
//     Discoveries are shared only between characters who know each other
//     (party.acquaintances, see splitParty.js): what one discovers goes to them
//     and to everyone who knows them, and when two characters meet their
//     discoveries are put together (`shareKnowledge`). Online, a player sees the
//     map as their characters know it (`memberView`), unless the host shares the
//     scenes: then everyone sees everything.
//   Absent (older campaigns, or a world just made): `initFog` starts them: the
//   places where the party is plus those named in the chronicle (the places they
//   have been). Each member gets those of their own chronicle (together: all).
//
// How a place becomes known:
//   - somebody is there (travelling, starting there, being carried there):
//     `revealOccupied` (each member knows the place where they are);
//   - Duncan (or the local engine) names it in a narration: `mentionedNodes`
//     (a custom zone, only if a road joins it to a place they know);
//   - the local engine explores the wild from a neighbouring place:
//     `explorationFind` (the first unknown neighbour along the road).
//
// The `status` of a node keeps its own meaning: 'current' is where the scene
// is, 'locked' a place that cannot be reached yet (known or not). Travelling
// is allowed to a known place that is not locked, or to an unknown one that is
// next to a known place along the road (the roads join the nodes in their order
// on the map, and the custom zones by their own links: customZones.js): the party
// may venture into the unknown, one step at a time.
//
// Markers (`memberMarkers`): one per member, at the node where their group is
// (together: the current node), with their initial and their own colour (saved
// in each member, see party.js), and `mine` for the characters this screen plays.
// Online, `visibleMarkers` keeps only the members a player may see: theirs and
// those their characters know (see splitParty.js: who knows whom).
//
// With a human DM the host sends the players the world through `fogForPlayers`:
// the places nobody knows go without name nor description (see snapshot.js).

import { isSplit, groupOf, knows, chronicleKey } from './splitParty';
import { PARTY_COLORS } from './party';
import { roadNeighbours, isCustomZone } from './customZones';

const fold = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const LEADING_ARTICLE = /^(el|la|los|las|the)\s+/;
const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const hasFog = world => Array.isArray(world?.knownNodeIds);

/** Whether the party knows a node (a world without fog yet: every node is known). */
export function isKnown(world, nodeId) {
  if (!hasFog(world)) return true;
  return world.knownNodeIds.includes(nodeId);
}

/** The ids of the nodes where somebody of the party is now. */
export function occupiedNodeIds(world, party) {
  const nodes = world?.mapNodes || [];
  const ids = new Set();
  const current = nodes.find(n => n.status === 'current');
  if (current) ids.add(current.id);
  if (isSplit(party)) party.split.groups.forEach(g => g.nodeId && ids.add(g.nodeId));
  return [...ids].filter(id => nodes.some(n => n.id === id));
}

/**
 * The unknown nodes whose name appears in a text (accents and case aside). A custom
 * zone (customZones.js) only when it is on a road from a place the party knows:
 * naming it is not enough to bring it out of nowhere.
 */
export function mentionedNodes(world, text) {
  const folded = fold(text);
  if (!folded) return [];
  return (world?.mapNodes || []).filter(n => {
    if (isKnown(world, n.id)) return false;
    if (isCustomZone(n) && !roadNeighbours(world, n.id).some(id => isKnown(world, id))) return false;
    const name = fold(n.name).trim().replace(LEADING_ARTICLE, '');
    if (name.length < 4) return false;
    return new RegExp(`(^|[^a-z0-9])${escapeRe(name)}($|[^a-z0-9])`).test(folded);
  });
}

const unique = list => [...new Set(list)];

/** Where a member is: their group's node, or the current one when the party is together. */
const nodeOfMember = (world, party, memberId) => (isSplit(party) ? groupOf(party, memberId)?.nodeId : null)
  || (world?.mapNodes || []).find(n => n.status === 'current')?.id || null;

/** The texts each member has lived: their chronicle and the prologues they were in (together: all of them). */
function textsOfMember(party, memberId, messages, commonTexts) {
  const group = groupOf(party, memberId);
  const key = chronicleKey(group);
  const prologues = (party?.prologues || []).filter(p => p.memberIds.includes(memberId)).map(p => p.id);
  const own = (messages || []).filter(m => (key ? m?.groupId === key : !m?.groupId) || prologues.includes(m?.groupId)).map(m => m?.text);
  return [...own, ...(key ? [] : commonTexts)].filter(t => typeof t === 'string');
}

/**
 * What each member knows, for a world that has fog but not `knownBy` yet: together,
 * everything known; apart, the place where they are and the known places named in
 * what they have lived (`messages`: the whole chronicle; `commonTexts`: diary, summary).
 */
export function initKnowledge(world, party, messages = [], commonTexts = []) {
  if (!hasFog(world) || world.knownBy || !party?.members?.length) return world;
  const knownBy = {};
  party.members.forEach(m => {
    if (!isSplit(party)) {
      knownBy[m.id] = [...world.knownNodeIds];
      return;
    }
    const pool = { ...world, knownNodeIds: (world.mapNodes || []).map(n => n.id).filter(id => !world.knownNodeIds.includes(id)) };
    const named = mentionedNodes(pool, textsOfMember(party, m.id, messages, commonTexts).join('\n')).map(n => n.id);
    const here = nodeOfMember(world, party, m.id);
    knownBy[m.id] = unique([...(here ? [here] : []), ...named]);
  });
  return { ...world, knownBy };
}

/**
 * The world with its fog started (a world that already has one is returned as is,
 * though it gets `knownBy` if it had none): the places where the party is and
 * those named in `texts` (the chronicle, the diary). `messages`: the chronicle
 * and `common` the diary and the summary, to know what each member has lived
 * (without them, `texts` count as the common chronicle).
 */
export function initFog(world, party, texts = [], { messages = null, common = [] } = {}) {
  if (!world || !Array.isArray(world.mapNodes)) return world;
  const lived = messages || texts.map(text => ({ text }));
  if (hasFog(world)) return initKnowledge(world, party, lived, common);
  const base = { ...world, knownNodeIds: occupiedNodeIds(world, party) };
  const named = mentionedNodes(base, texts.filter(Boolean).join('\n')).map(n => n.id);
  return initKnowledge({ ...base, knownNodeIds: [...base.knownNodeIds, ...named] }, party, lived, common);
}

/** The places some members know (null or none: all those the party knows). */
export function knownIdsFor(world, memberIds = null) {
  if (!hasFog(world)) return null;
  if (!world.knownBy || !memberIds?.length) return world.knownNodeIds;
  return unique(memberIds.flatMap(id => world.knownBy[id] || []));
}

/**
 * The world as some members know it (their places as `knownNodeIds`); null or
 * none: as it is (`strict`: none knows nothing).
 */
export function memberView(world, memberIds = null, { strict = false } = {}) {
  if (!hasFog(world) || !world.knownBy) return world;
  if (!memberIds?.length) return strict ? { ...world, knownNodeIds: [] } : world;
  return { ...world, knownNodeIds: knownIdsFor(world, memberIds) };
}

/**
 * The world as it is sent to the players of a human DM (snapshot.js): the places
 * nobody of the party knows keep only what the map needs to draw them as unknown
 * and to venture into them (id, position, status), without their name, description
 * or anything the DM wrote there. Each player's screen still shows only what their
 * characters know (`memberView`). A world without fog goes as it is.
 */
export function fogForPlayers(world) {
  if (!hasFog(world) || !Array.isArray(world.mapNodes)) return world;
  const known = new Set(world.knownNodeIds);
  // (the terrain and the dangers of a custom zone are for the DM: never sent; its roads are)
  const roads = n => (Array.isArray(n.links) && n.links.length ? { links: n.links } : {});
  const mapNodes = world.mapNodes.map(n => {
    if (!known.has(n.id)) return { id: n.id, name: '', desc: '', settlement: null, status: n.status, x: n.x, y: n.y, ...roads(n) };
    if (!n.zone) return n;
    const open = { ...n };
    delete open.zone;
    return open;
  });
  return {
    ...world,
    mapNodes,
    ...(Array.isArray(world.startZones) ? { startZones: world.startZones.filter(z => known.has(z?.id)) } : {})
  };
}

/**
 * Mark nodes as known. `by`: who discovered them (null: everyone); with `party`,
 * they go to them and to everyone who knows any of them. Returns { world,
 * discovered }: the nodes that were unknown to those who discovered them (the
 * same world when nothing changes).
 */
export function discoverNodes(world, ids = [], { party = null, by = null } = {}) {
  if (!hasFog(world)) return { world, discovered: [] };
  const nodes = world.mapNodes || [];
  const wanted = unique(ids).filter(id => nodes.some(n => n.id === id));
  const before = knownIdsFor(world, by);
  const discovered = nodes.filter(n => wanted.includes(n.id) && !before.includes(n.id));
  let next = world;
  const fresh = wanted.filter(id => !world.knownNodeIds.includes(id));
  if (fresh.length) next = { ...next, knownNodeIds: [...world.knownNodeIds, ...fresh] };
  if (world.knownBy && party?.members) {
    const recipients = party.members.map(m => m.id).filter(id => !by?.length || by.some(d => knows(party, d, id)));
    const knownBy = { ...world.knownBy };
    let changed = false;
    recipients.forEach(id => {
      const own = knownBy[id] || [];
      const add = wanted.filter(n => !own.includes(n));
      if (add.length) {
        knownBy[id] = [...own, ...add];
        changed = true;
      }
    });
    if (changed) next = { ...next, knownBy };
  }
  return { world: next, discovered };
}

/** The world with each member knowing the place where they are (the same object when nothing changes). */
export function revealOccupied(world, party) {
  if (!hasFog(world)) return world;
  if (!world.knownBy) return discoverNodes(world, occupiedNodeIds(world, party)).world;
  return (party?.members || []).reduce((w, m) => {
    const here = nodeOfMember(w, party, m.id);
    return here ? discoverNodes(w, [here], { party, by: [m.id] }).world : w;
  }, world);
}

/**
 * Two characters met (`pairs` [[a, b], ...], see splitParty.js): each one learns
 * what the other knows. The same world when nothing changes.
 */
export function shareKnowledge(world, pairs = []) {
  if (!world?.knownBy || !pairs.length) return world;
  const knownBy = { ...world.knownBy };
  let changed = false;
  pairs.forEach(([a, b]) => {
    const all = unique([...(knownBy[a] || []), ...(knownBy[b] || [])]);
    [a, b].forEach(id => {
      if ((knownBy[id] || []).length !== all.length) {
        knownBy[id] = all;
        changed = true;
      }
    });
  });
  return changed ? { ...world, knownBy } : world;
}

/** The pairs in `after` that were not in `before` (who met just now). */
export function newAcquaintances(before, after) {
  const key = ([a, b]) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const had = new Set((before?.acquaintances || []).map(key));
  return (after?.acquaintances || []).filter(pair => !had.has(key(pair)));
}

/**
 * The nodes joined to a node by a road: the previous and the next one on the map,
 * and the roads of the custom zones (customZones.js: they are not in that chain).
 */
export function neighbourIds(world, nodeId) {
  return roadNeighbours(world, nodeId);
}

/** Whether the party may travel to a node: not locked, and known or next to a known place. */
export function canTravelTo(world, node) {
  if (!node || node.status === 'locked' || node.status === 'current') return false;
  if (isKnown(world, node.id)) return true;
  return neighbourIds(world, node.id).some(id => isKnown(world, id));
}

/** The place an exploration from `nodeId` finds: its first unknown neighbour (reachable ones first), or null. */
export function explorationFind(world, nodeId) {
  if (!hasFog(world)) return null;
  const nodes = neighbourIds(world, nodeId)
    .filter(id => !isKnown(world, id))
    .map(id => world.mapNodes.find(n => n.id === id));
  return nodes.find(n => n.status !== 'locked') || nodes[0] || null;
}

/** The short line for the chronicle when places appear on the map. */
export function discoveryLine(nodes) {
  if (!nodes?.length) return '';
  const names = nodes.map(n => `**${n.name}**`);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}` : names[0];
  return `🗺️ ${nodes.length > 1 ? 'Nuevos lugares' : 'Nuevo lugar'} en el mapa: ${list}.`;
}

/** First letter of a name, for its marker. */
export const initialOf = name => (String(name || '?').trim()[0] || '?').toUpperCase();

/**
 * One marker per member: { id, name, initial, color, nodeId, mine, active }.
 * @param isMine  (member) => whether this screen plays that character
 */
export function memberMarkers(party, world, { isMine = () => true, activeId = party?.activeId } = {}) {
  const here = (world?.mapNodes || []).find(n => n.status === 'current')?.id || null;
  return (party?.members || []).map((m, i) => ({
    id: m.id,
    name: m.name,
    initial: initialOf(m.name),
    color: m.color || PARTY_COLORS[i % PARTY_COLORS.length],
    nodeId: (isSplit(party) ? groupOf(party, m.id)?.nodeId : null) || here,
    mine: Boolean(isMine(m)),
    active: m.id === activeId
  }));
}

/**
 * The markers a player may see: those of their characters (`viewerIds`) and of
 * the members any of them knows. `viewerIds` null or empty: everyone (alone, or
 * a viewer without characters).
 */
export function visibleMarkers(markers, party, viewerIds = null) {
  if (!viewerIds?.length) return markers;
  return markers.filter(m => viewerIds.some(v => knows(party, v, m.id) || (groupOf(party, v) && groupOf(party, v) === groupOf(party, m.id))));
}
