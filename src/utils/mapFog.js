// The living world map: fog of war and where each member of the party is.
//
// Fog of war (plain data inside the world, so it is saved with the campaign,
// copied to the cloud and shared online with the rest of the world):
//   world.knownNodeIds: ids of the map nodes the party knows. A node outside
//     the list is drawn as an unknown place (no name, no description).
//   Absent (older campaigns, or a world just made): the fog starts with
//   `initFog`: the places where the party is plus those named in the chronicle
//   (the default for older saves: the places they have been).
//
// How a place becomes known (it is known by the whole party at once):
//   - somebody is there (travelling, starting there, being carried there):
//     `revealOccupied`;
//   - Duncan (or the local engine) names it in a narration: `mentionedNodes`;
//   - the local engine explores the wild from a neighbouring place:
//     `explorationFind` (the first unknown neighbour along the road).
//
// The `status` of a node keeps its own meaning: 'current' is where the scene
// is, 'locked' a place that cannot be reached yet (known or not). Travelling
// is allowed to a known place that is not locked, or to an unknown one that is
// next to a known place along the road (the roads join the nodes in their order
// on the map): the party may venture into the unknown, one step at a time.
//
// Markers (`memberMarkers`): one per member, at the node where their group is
// (together: the current node), with their initial and their own colour (saved
// in each member, see party.js), and `mine` for the characters this screen plays.
// Online, `visibleMarkers` keeps only the members a player may see: theirs and
// those their characters know (see splitParty.js: who knows whom).

import { isSplit, groupOf, knows } from './splitParty';
import { PARTY_COLORS } from './party';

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

/** The unknown nodes whose name appears in a text (accents and case aside). */
export function mentionedNodes(world, text) {
  const folded = fold(text);
  if (!folded) return [];
  return (world?.mapNodes || []).filter(n => {
    if (isKnown(world, n.id)) return false;
    const name = fold(n.name).trim().replace(LEADING_ARTICLE, '');
    if (name.length < 4) return false;
    return new RegExp(`(^|[^a-z0-9])${escapeRe(name)}($|[^a-z0-9])`).test(folded);
  });
}

/**
 * The world with its fog started (a world that already has one is returned as is):
 * the places where the party is and those named in `texts` (the chronicle, the diary).
 */
export function initFog(world, party, texts = []) {
  if (!world || hasFog(world) || !Array.isArray(world.mapNodes)) return world;
  const base = { ...world, knownNodeIds: occupiedNodeIds(world, party) };
  const named = mentionedNodes(base, texts.filter(Boolean).join('\n')).map(n => n.id);
  return { ...base, knownNodeIds: [...base.knownNodeIds, ...named] };
}

/**
 * Mark nodes as known. Returns { world, discovered }: the nodes that were
 * unknown until now (the same world when there is none).
 */
export function discoverNodes(world, ids = []) {
  if (!hasFog(world)) return { world, discovered: [] };
  const fresh = [...new Set(ids)].filter(id => !world.knownNodeIds.includes(id));
  const discovered = (world.mapNodes || []).filter(n => fresh.includes(n.id));
  if (!discovered.length) return { world, discovered: [] };
  return { world: { ...world, knownNodeIds: [...world.knownNodeIds, ...discovered.map(n => n.id)] }, discovered };
}

/** The world with the places where the party is marked as known (the same object when nothing changes). */
export const revealOccupied = (world, party) => discoverNodes(world, occupiedNodeIds(world, party)).world;

/** The nodes joined to a node by a road (the previous and the next one on the map). */
export function neighbourIds(world, nodeId) {
  const nodes = world?.mapNodes || [];
  const i = nodes.findIndex(n => n.id === nodeId);
  if (i < 0) return [];
  return [nodes[i - 1], nodes[i + 1]].filter(Boolean).map(n => n.id);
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
