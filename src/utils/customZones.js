// Custom zones: places a player makes in the account's Library (library/zoneTemplate.js,
// kind 'zone') and adds to the world of a campaign, as a copy (editing the Library
// later does not change the campaign).
//
//   zone (Library) = {
//     name, desc,
//     terrain,                 // battlemap TERRAINS: also the board the game makes for a fight there
//     hazards: [text],         // dangers of the place (for the DM and, later, Duncan)
//     connections: [{ type: 'zone', libraryId, name } | { type: 'place', name }],
//     board: { libraryId, name } | null    // a custom board of the Library for fights there
//   }
//
// In the world it becomes a node of world.mapNodes (with the usual id, name, desc,
// settlement null, status, x, y) and two fields of its own:
//   node.zone  = { terrain, hazards, libraryId, boardId, pending: [connection] }
//     boardId: the campaign's copy of its board (campaign.boards, customBoard.js) or null
//     pending: the connections that don't lead anywhere in this world (yet)
//   node.links = [nodeId]  the roads of the zone (both ways: see `roadPairs`)
//
// Roads. The places of a preset world are joined in their order on the map
// (mapFog.neighbourIds); a custom zone is not part of that chain: its roads are
// only its links. A link counts both ways.
//
// Connections are resolved when the zone is added, and again whenever another one
// is added (`resolveZoneLinks`): to another custom zone of the same Library item
// (or with the same name), or to a place of the world with the same name (accents
// and case aside). A connection to something that is not in this world is kept
// as pending: no road is drawn and nobody may travel along it; it becomes a road
// by itself if that zone or place is added later. Nothing is invented.
//
// The players of a human DM see only the name and the description of a known zone
// (mapFog.fogForPlayers drops `zone`).

import { TERRAINS } from './battlemap';

export const MAX_ZONE_NAME = 60;
export const MAX_ZONE_DESC = 600;
export const MAX_HAZARDS = 6;
export const MAX_HAZARD = 120;
export const MAX_CONNECTIONS = 6;
export const ZONE_STATUS = 'discovered';

// eslint-disable-next-line no-control-regex -- control characters are what it removes
const line = (text, max) => (typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
// eslint-disable-next-line no-control-regex -- control characters (but new lines) are what it removes
const block = (text, max) => (typeof text === 'string' ? text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max) : '');
const ID = /^[\w:.-]{1,60}$/;
const fold = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const validId = id => (typeof id === 'string' && ID.test(id) ? id : null);

function normalizeConnection(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = line(raw.name, MAX_ZONE_NAME);
  if (!name) return null;
  if (raw.type === 'zone') {
    const libraryId = validId(raw.libraryId);
    return { type: 'zone', ...(libraryId ? { libraryId } : {}), name };
  }
  return { type: 'place', name };
}

const connectionKey = c => (c.type === 'zone' && c.libraryId ? `zone:${c.libraryId}` : `${c.type}:${fold(c.name)}`);

/** A zone of the Library as it should be (null when it is not one: it needs a name). */
export function normalizeZone(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = line(raw.name, MAX_ZONE_NAME);
  if (!name) return null;
  const hazards = [...new Set((Array.isArray(raw.hazards) ? raw.hazards : []).map(h => line(h, MAX_HAZARD)).filter(Boolean))].slice(0, MAX_HAZARDS);
  const seen = new Set();
  const connections = (Array.isArray(raw.connections) ? raw.connections : []).map(normalizeConnection).filter(c => {
    if (!c || fold(c.name) === fold(name)) return false;
    const key = connectionKey(c);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, MAX_CONNECTIONS);
  const boardId = validId(raw.board?.libraryId);
  return {
    name,
    desc: block(raw.desc, MAX_ZONE_DESC),
    terrain: TERRAINS[raw.terrain] ? raw.terrain : 'open',
    hazards,
    connections,
    board: boardId ? { libraryId: boardId, name: line(raw.board.name, MAX_ZONE_NAME) } : null
  };
}

/** "Bosque · 2 peligros · conecta con Molino, Cripta" */
export function describeZone(raw) {
  const z = normalizeZone(raw);
  if (!z) return '';
  const parts = [TERRAINS[z.terrain].name];
  if (z.hazards.length) parts.push(`${z.hazards.length} ${z.hazards.length === 1 ? 'peligro' : 'peligros'}`);
  if (z.connections.length) parts.push(`conecta con ${z.connections.map(c => c.name).join(', ')}`);
  if (z.board) parts.push(`tablero: ${z.board.name || 'propio'}`);
  return parts.join(' · ');
}

// ---------------------------------------------------------------------------
// Zones in the world of a campaign
// ---------------------------------------------------------------------------

export const isCustomZone = node => Boolean(node?.zone);

/** node.zone as it should be (null: not a custom zone). */
function normalizeNodeZone(zone) {
  if (!zone || typeof zone !== 'object') return null;
  return {
    terrain: TERRAINS[zone.terrain] ? zone.terrain : 'open',
    hazards: (Array.isArray(zone.hazards) ? zone.hazards : []).map(h => line(h, MAX_HAZARD)).filter(Boolean).slice(0, MAX_HAZARDS),
    libraryId: validId(zone.libraryId),
    boardId: validId(zone.boardId),
    pending: (Array.isArray(zone.pending) ? zone.pending : []).map(normalizeConnection).filter(Boolean).slice(0, MAX_CONNECTIONS)
  };
}

/**
 * The world's custom zones as they should be (older campaigns: nothing changes).
 * Links to nodes that are not there are dropped.
 */
export function normalizeWorldZones(world) {
  if (!world || !Array.isArray(world.mapNodes) || !world.mapNodes.some(n => n?.zone || n?.links)) return world;
  const ids = new Set(world.mapNodes.map(n => n?.id));
  const mapNodes = world.mapNodes.map(n => {
    if (!n || (!n.zone && !n.links)) return n;
    const next = { ...n };
    const zone = normalizeNodeZone(n.zone);
    if (zone) next.zone = zone; else delete next.zone;
    const links = [...new Set((Array.isArray(n.links) ? n.links : []).filter(id => typeof id === 'string' && id !== n.id && ids.has(id)))];
    if (links.length) next.links = links; else delete next.links;
    return next;
  });
  return { ...world, mapNodes };
}

/**
 * The roads of the map as pairs of node ids: the places of the world in their
 * order (custom zones apart) and the links of the custom zones (both ways, once).
 */
export function roadPairs(world) {
  const nodes = (world?.mapNodes || []).filter(Boolean);
  const pairs = [];
  const seen = new Set();
  const add = (a, b) => {
    if (!a || !b || a === b) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push([a, b]);
  };
  const chain = nodes.filter(n => !isCustomZone(n));
  chain.forEach((n, i) => { if (i > 0) add(chain[i - 1].id, n.id); });
  const ids = new Set(nodes.map(n => n.id));
  nodes.forEach(n => (Array.isArray(n.links) ? n.links : []).forEach(id => { if (ids.has(id)) add(n.id, id); }));
  return pairs;
}

/** The nodes joined to a node by a road. */
export const roadNeighbours = (world, nodeId) => roadPairs(world)
  .flatMap(([a, b]) => (a === nodeId ? [b] : b === nodeId ? [a] : []));

/** The node a connection leads to in this world, or null. */
function targetOf(world, from, connection) {
  const nodes = (world?.mapNodes || []).filter(n => n && n.id !== from.id);
  if (connection.type === 'zone' && connection.libraryId) {
    const same = nodes.find(n => n.zone?.libraryId === connection.libraryId);
    if (same) return same;
  }
  const name = fold(connection.name);
  return nodes.find(n => fold(n.name) === name) || null;
}

/** Turn the pending connections of the custom zones that now lead somewhere into roads. */
export function resolveZoneLinks(world) {
  if (!Array.isArray(world?.mapNodes)) return world;
  let changed = false;
  const mapNodes = world.mapNodes.map(n => {
    if (!n?.zone?.pending?.length) return n;
    const links = [...(n.links || [])];
    const pending = n.zone.pending.filter(c => {
      const target = targetOf(world, n, c);
      if (!target) return true;
      if (!links.includes(target.id)) links.push(target.id);
      return false;
    });
    if (pending.length === n.zone.pending.length) return n;
    changed = true;
    return { ...n, links, zone: { ...n.zone, pending } };
  });
  return changed ? { ...world, mapNodes } : world;
}

const clampPct = v => Math.max(8, Math.min(92, Math.round(v)));

/** A free spot of the map (percent of its width and height) near `near`, or as far as possible from everything. */
function spotFor(world, near) {
  const nodes = (world?.mapNodes || []).filter(Boolean);
  const gap = s => Math.min(Infinity, ...nodes.map(n => Math.hypot((Number(n.x) || 0) - s.x, (Number(n.y) || 0) - s.y)));
  const options = [];
  if (near) {
    for (let a = 0; a < 12; a++) {
      const angle = (a / 12) * Math.PI * 2;
      options.push({ x: clampPct(near.x + Math.cos(angle) * 14), y: clampPct(near.y + Math.sin(angle) * 18) });
    }
  } else {
    for (let x = 10; x <= 90; x += 10) for (let y = 12; y <= 88; y += 12) options.push({ x, y });
  }
  return options.reduce((best, s) => (gap(s) > gap(best) ? s : best), options[0]);
}

let seq = 0;

/**
 * Add a zone of the Library to the world (a copy).
 * @param zoneData   the zone (normalizeZone)
 * @param {{ libraryId?, boardId?, at? }} options  boardId: the campaign's copy of its board (customBoard.addCampaignBoard)
 * @returns {{ ok: true, world, node, pending: string[] } | { ok: false, error }}
 *   pending: names of the connections that don't lead anywhere in this world
 */
export function addZoneToWorld(world, zoneData, { libraryId = null, boardId = null, at = Date.now() } = {}) {
  const zone = normalizeZone(zoneData);
  if (!zone) return { ok: false, error: 'Esa zona está dañada.' };
  if (!Array.isArray(world?.mapNodes)) return { ok: false, error: 'Este mundo no tiene mapa.' };
  const libId = validId(libraryId);
  if (libId && world.mapNodes.some(n => n?.zone?.libraryId === libId)) return { ok: false, error: `«${zone.name}» ya está en el mundo.` };
  if (world.mapNodes.some(n => fold(n?.name) === fold(zone.name))) return { ok: false, error: `Ya hay un lugar llamado «${zone.name}» en este mundo.` };
  const id = `zone_${at.toString(36)}${(seq++).toString(36)}`;
  const node = {
    id,
    name: zone.name,
    desc: zone.desc,
    settlement: null,
    status: ZONE_STATUS,
    x: 50,
    y: 50,
    zone: { terrain: zone.terrain, hazards: zone.hazards, libraryId: libId, boardId: validId(boardId), pending: zone.connections }
  };
  // Where it goes: next to the first place it leads to
  const near = zone.connections.map(c => targetOf(world, node, c)).find(Boolean) || null;
  Object.assign(node, spotFor(world, near));
  const next = resolveZoneLinks({ ...world, mapNodes: [...world.mapNodes, node] });
  const added = next.mapNodes.find(n => n.id === id);
  return { ok: true, world: next, node: added, pending: added.zone.pending.map(c => c.name) };
}

/** The custom zone's line for the DM: "Bosque · peligros: … · sin camino a: …" */
export function zoneNotes(node) {
  if (!isCustomZone(node)) return '';
  const parts = [TERRAINS[node.zone.terrain]?.name || ''];
  if (node.zone.hazards.length) parts.push(`peligros: ${node.zone.hazards.join('; ')}`);
  if (node.zone.pending.length) parts.push(`sin camino a: ${node.zone.pending.map(c => c.name).join(', ')} (no están en este mundo)`);
  return parts.filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------------------
// What Duncan is told (dmPrompt.js)
// ---------------------------------------------------------------------------

const knownIn = (world, id) => !Array.isArray(world?.knownNodeIds) || world.knownNodeIds.includes(id);
const listOf = names => (names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}` : names[0] || '');
const ZONE_DESC_FOR_OTHERS = 220;

/**
 * The custom zones for Duncan's prompt, or '' when the world has none he may use:
 * the zone where the scene is (all of it: description, terrain, dangers, roads,
 * its board) and the other custom zones the party knows (shorter). The unknown
 * ones are not listed (the road names them as unknown places nearby, as for any
 * place), and pending connections are not roads: they are never told.
 * @param world  the world as the scene knows it (memberView)
 * @param {{ hasBoard?: (node) => boolean }} options  hasBoard: the zone has a custom board in this campaign
 */
export function describeZonesForPrompt(world, { hasBoard = () => false } = {}) {
  const nodes = (world?.mapNodes || []).filter(Boolean);
  const byId = id => nodes.find(n => n.id === id);
  const roadNames = node => roadNeighbours(world, node.id).map(id => byId(id)).filter(n => n && knownIn(world, n.id)).map(n => n.name);
  const hiddenRoads = node => roadNeighbours(world, node.id).filter(id => !knownIn(world, id)).length;
  const here = nodes.find(n => n.status === 'current' && isCustomZone(n));
  const others = nodes.filter(n => isCustomZone(n) && n !== here && knownIn(world, n.id));
  if (!here && !others.length) return '';
  const lines = ['Lugares creados por el jugador (son parte fija del mundo: respétalos tal cual).'];
  if (here) {
    const roads = roadNames(here);
    const unknown = hiddenRoads(here);
    lines.push(`- AQUÍ, «${here.name}» (${TERRAINS[here.zone.terrain]?.name.toLowerCase() || 'terreno abierto'}). ${here.desc || 'Sin descripción.'}`);
    if (here.zone.hazards.length) lines.push(`  Peligros de este lugar: ${here.zone.hazards.join('; ')}. Úsalos cuando la escena lo pida (para una prueba, una amenaza o una pista), sin resolverlos tú: daños y estados siguen las reglas de siempre.`);
    lines.push(`  Caminos desde aquí: ${roads.length ? listOf(roads) : 'ninguno conocido'}${unknown ? ` (y ${unknown === 1 ? 'otro que el grupo aún no conoce' : `${unknown} que el grupo aún no conoce`})` : ''}. No hay más salidas: no inventes caminos, puertas ni pasadizos a otros lugares del mapa.`);
    if (hasBoard(here)) lines.push('  Si empieza un combate aquí, el juego lo jugará en el tablero preparado para este lugar: describe a los enemigos encajando en este escenario.');
  }
  others.forEach(n => {
    const desc = n.desc.length > ZONE_DESC_FOR_OTHERS ? `${n.desc.slice(0, ZONE_DESC_FOR_OTHERS - 1).trimEnd()}…` : n.desc;
    const roads = roadNames(n);
    lines.push(`- «${n.name}» (${TERRAINS[n.zone.terrain]?.name.toLowerCase() || 'terreno abierto'}${n.zone.hazards.length ? `; peligros: ${n.zone.hazards.join('; ')}` : ''}). ${desc}${roads.length ? ` Se llega desde: ${listOf(roads)}.` : ''}`);
  });
  lines.push('No contradigas estas descripciones, no los muevas de sitio ni les cambies el nombre, y no hagas aparecer de la nada lugares creados por el jugador que el grupo aún no conoce.');
  return lines.join('\n');
}

/**
 * Take a custom zone out of the world (only while nobody of the party is there:
 * `occupied` are the nodes where somebody is, and the meeting point of a party apart).
 * Its roads go with it; another custom zone whose own connection led to it gets that
 * connection back as pending (a road again if the zone comes back). Its board stays
 * in the campaign (campaign.boards). The fog forgets it.
 * @returns {{ ok: true, world, node } | { ok: false, error }}
 */
export function removeZoneFromWorld(world, nodeId, { occupied = [] } = {}) {
  const node = (world?.mapNodes || []).find(n => n?.id === nodeId);
  if (!isCustomZone(node)) return { ok: false, error: 'Ese lugar no es una zona de tu Biblioteca: no se puede quitar.' };
  if (node.status === 'current' || occupied.includes(nodeId)) return { ok: false, error: `Alguien del grupo está en «${node.name}» o va a reunirse allí: no se puede quitar ahora.` };
  const back = { type: 'zone', ...(node.zone.libraryId ? { libraryId: node.zone.libraryId } : {}), name: node.name };
  const mapNodes = world.mapNodes.filter(n => n.id !== nodeId).map(n => {
    if (!n?.links?.includes(nodeId)) return n;
    const next = { ...n, links: n.links.filter(id => id !== nodeId) };
    if (!next.links.length) delete next.links;
    if (isCustomZone(n)) next.zone = { ...n.zone, pending: [...n.zone.pending, back].slice(0, MAX_CONNECTIONS) };
    return next;
  });
  const next = { ...world, mapNodes };
  if (Array.isArray(world.knownNodeIds)) next.knownNodeIds = world.knownNodeIds.filter(id => id !== nodeId);
  if (world.knownBy && typeof world.knownBy === 'object') {
    next.knownBy = Object.fromEntries(Object.entries(world.knownBy).map(([m, ids]) => [m, (Array.isArray(ids) ? ids : []).filter(id => id !== nodeId)]));
  }
  return { ok: true, world: next, node };
}
