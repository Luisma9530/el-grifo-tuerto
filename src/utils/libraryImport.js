// Bringing zones of the account's Library into a campaign (customZones.js), with the
// custom board of each one (customBoard.js): always copies. Used by a human DM (from
// «Preparado para la sesión») and by the player of a game with Duncan (when the
// campaign is made, PartySetup, or later from the map).
//
//   state = { world, boards }            the campaign's world and campaign.boards
//   item  = { zone, libraryId, board?, boardLibraryId? }   a zone read from the Library
//           (board: the zone's board, read too; null if it is not in the Library any more)
//
// Pure functions.

import { addZoneToWorld } from './customZones';
import { addCampaignBoard } from './customBoard';
import { discoverNodes, hasFog, initFog } from './mapFog';

const names = list => (list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list[list.length - 1]}` : list[0] || '');

/**
 * Add one zone (and a copy of its board) to the campaign.
 * @param {{ known?: boolean, party?: object, texts?: string[], at?: number }} options  known: the party already knows it
 *   (a world without fog of war yet, a campaign being made, gets it first: `texts` are its opening, see mapFog.initFog)
 * @returns {{ ok: true, world, boards, node, pending: string[], text } | { ok: false, error }}
 *   text: one line for whoever added it (roads, pending connections)
 */
export function importZone(state, item, { known = false, party = null, texts = [], at = Date.now() } = {}) {
  let boards = state.boards || [];
  let boardId = null;
  if (item?.board) {
    const copy = addCampaignBoard(boards, item.board, { libraryId: item.boardLibraryId || null, at });
    if (!copy.ok) return copy;
    boards = copy.boards;
    boardId = copy.board.id;
  }
  const res = addZoneToWorld(state.world, item?.zone, { libraryId: item?.libraryId || null, boardId, at });
  if (!res.ok) return res;
  const fogged = known && !hasFog(res.world) && party ? initFog(res.world, party, texts) : res.world;
  const world = known ? discoverNodes(fogged, [res.node.id], { party }).world : fogged;
  const roads = (res.node.links || []).map(id => world.mapNodes.find(n => n.id === id)?.name).filter(Boolean);
  const text = [
    `«${res.node.name}» está en el mapa${boardId ? ' con su tablero' : ''}.`,
    roads.length ? `Camino a ${names(roads)}.` : 'Sin caminos a otros lugares de este mundo.',
    res.pending.length ? `Pendiente (no está en este mundo): ${names(res.pending)}.` : ''
  ].filter(Boolean).join(' ');
  return { ok: true, world, boards: boardId ? boards : (state.boards || []), node: res.node, pending: res.pending, text };
}

/**
 * Add several zones in order (a later one may resolve a connection of an earlier one).
 * @returns {{ world, boards, added: node[], errors: string[] }}
 */
export function importZones(state, items, options = {}) {
  let current = { world: state.world, boards: state.boards || [] };
  const added = [];
  const errors = [];
  (items || []).forEach((item, i) => {
    const res = importZone(current, item, { ...options, at: (options.at || Date.now()) + i });
    if (!res.ok) { errors.push(res.error); return; }
    current = { world: res.world, boards: res.boards };
    added.push(res.node);
  });
  return { ...current, added: added.map(n => current.world.mapNodes.find(m => m.id === n.id) || n), errors };
}
