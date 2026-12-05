// A custom zone of the account's Library (library.js, kind 'zone'): name, description,
// kind of terrain, dangers, connections to other zones or to places of a world, and
// maybe a custom board of the Library for the fights there. The rules of a zone, and
// how it goes into the world of a campaign (always as a copy), are in
// utils/customZones.js.
//
// Data stored: { v: ZONE_TEMPLATE_VERSION, zone }. Loading never trusts what comes
// back (normalizeZone drops unknown fields and fixes the rest); a zone saved by a
// newer version of the game is refused rather than half-read.

import { normalizeZone, describeZone, MAX_ZONE_NAME } from '../utils/customZones';

export const ZONE_TEMPLATE_VERSION = 1;

/** What the Library stores for a zone. */
export function zoneDataFromZone(zone) {
  const clean = normalizeZone(zone);
  if (!clean) throw new Error('Ponle un nombre a la zona.');
  return { v: ZONE_TEMPLATE_VERSION, zone: clean };
}

/** The zone of a stored item: { ok: true, value } | { ok: false, error }. */
export function zoneFromData(data) {
  if (!data || typeof data !== 'object') return { ok: false, error: 'Esta zona está dañada.' };
  const v = Number.isInteger(data.v) ? data.v : 1;
  if (v > ZONE_TEMPLATE_VERSION) return { ok: false, error: 'Esta zona se guardó con una versión más nueva del juego. Recarga la página para usarla.' };
  const zone = normalizeZone(data.zone);
  return zone ? { ok: true, value: zone } : { ok: false, error: 'Esta zona está dañada.' };
}

/** The light summary of the list. */
export const zoneSummary = data => {
  const zone = normalizeZone(data?.zone);
  return { line: zone ? describeZone(zone).slice(0, 300) : '' };
};

export const defaultZoneName = zone => (typeof zone?.name === 'string' && zone.name.trim() ? zone.name.trim() : 'Zona sin nombre').slice(0, MAX_ZONE_NAME);
export { MAX_ZONE_NAME };
