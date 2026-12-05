// The account's Library (optional, only signed in): things a player keeps in
// their account to reuse in any campaign. Supabase table `library_items`
// (supabase/migrations/20261205000000_library_items.sql), with Row Level
// Security: each user reads and writes only their own rows, the database fills
// in user_id, at most 64 KB per row and at most LIBRARY_LIMIT items of each kind.
//
// Row: { user_id, id (uuid, from the database), kind, name (the label the player
// sees, 1-80 characters), summary (light data for the list), data (the item
// itself, with its own format version inside), created_at, updated_at }.
//
// Kinds (LIBRARY_KINDS): 'character' (templates of the creation wizard,
// characterTemplate.js), 'zone' (custom zones, zoneTemplate.js) and 'board'
// (custom battle boards, boardTemplate.js). Adventures and creatures will be
// new kinds: an entry here with how to build its data and summary, and the kind
// added to the table's check (library_items_kind) with a new migration.
// Every kind keeps a version in its data and validates it on loading.
// Zones and boards can be edited (`updateLibraryItem`); a campaign that uses one
// keeps its own copy, so editing the Library never changes a campaign.
//
// No Gemini key is ever stored: `toLibraryRow` refuses any item that contains
// one (containsSecret, see security.js).

import { containsSecret } from '../online/security';
import {
  templateDataFromDraft, characterTemplateSummary, defaultTemplateName, draftFromTemplate, MAX_TEMPLATE_NAME
} from './characterTemplate';
import { zoneDataFromZone, zoneFromData, zoneSummary, defaultZoneName, MAX_ZONE_NAME } from './zoneTemplate';
import { boardDataFromBoard, boardFromData, boardSummary, defaultBoardName, MAX_BOARD_NAME } from './boardTemplate';

export const LIBRARY_TABLE = 'library_items';
// Same number as the trigger in the migration
export const LIBRARY_LIMIT = 50;
// Well under the 64 KB per row of the table
export const MAX_LIBRARY_BYTES = 32 * 1024;
const LIST_COLUMNS = 'id, kind, name, summary, created_at, updated_at';

export const LIBRARY_KINDS = {
  character: {
    label: 'Personajes',
    one: 'plantilla',
    /** draft → stored data */
    toData: templateDataFromDraft,
    /** stored data → { ok: true, value: draft } | { ok: false, error } */
    fromData: data => {
      const read = draftFromTemplate(data);
      return read.ok ? { ok: true, value: read.draft } : read;
    },
    summary: data => characterTemplateSummary(data?.draft),
    defaultName: defaultTemplateName,
    maxName: MAX_TEMPLATE_NAME
  },
  zone: {
    label: 'Zonas',
    one: 'zona',
    toData: zoneDataFromZone,
    fromData: zoneFromData,
    summary: zoneSummary,
    defaultName: defaultZoneName,
    maxName: MAX_ZONE_NAME,
    editable: true
  },
  board: {
    label: 'Tableros',
    one: 'tablero',
    toData: boardDataFromBoard,
    fromData: boardFromData,
    summary: boardSummary,
    defaultName: defaultBoardName,
    maxName: MAX_BOARD_NAME,
    editable: true
  }
};

export const libraryLimitMessage = kind => `Ya tienes ${LIBRARY_LIMIT} ${(LIBRARY_KINDS[kind]?.label || 'elementos').toLowerCase()} en tu Biblioteca, el máximo por cuenta. Borra alguno para guardar más.`;

const kindOf = kind => {
  const entry = LIBRARY_KINDS[kind];
  if (!entry) throw new Error('Ese tipo de elemento no existe en la Biblioteca.');
  return entry;
};

/** A clean label for an item: one line, trimmed, within the kind's limit. */
export function cleanItemName(name, kind = 'character') {
  // eslint-disable-next-line no-control-regex -- control characters are what it removes
  const text = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return text.slice(0, kindOf(kind).maxName);
}

/** The name of a copy: «Nombre (copia)», within the limit. */
export function copyName(name, kind = 'character') {
  const max = kindOf(kind).maxName;
  const suffix = ' (copia)';
  return `${cleanItemName(name, kind).slice(0, max - suffix.length)}${suffix}`;
}

function assertStorable(row, keys) {
  const text = JSON.stringify(row);
  if (new Blob([text]).size > MAX_LIBRARY_BYTES) throw new Error('Es demasiado grande para la Biblioteca.');
  if (containsSecret(text, keys)) throw new Error('Bloqueado: contiene una clave de Gemini.');
}

/**
 * The row to insert for a new item (without id or user_id: the database fills
 * them). `source` is what the kind stores (for a character, the wizard's draft).
 * Throws with a message for the player when it can't go.
 */
export function toLibraryRow(kind, source, { name = null, keys = null } = {}) {
  const entry = kindOf(kind);
  const data = entry.toData(source);
  const row = {
    kind,
    name: cleanItemName(name, kind) || entry.defaultName(source),
    summary: entry.summary(data),
    data
  };
  assertStorable(row, keys);
  return row;
}

/**
 * Read a stored item for use (validated, migrated): { ok: true, value } | { ok: false, error }.
 * A character: the wizard's draft; a zone or a board: the zone or the board, with the
 * item's name (the one the player sees in the list, even after renaming it).
 */
export function readLibraryItem(row) {
  const entry = LIBRARY_KINDS[row?.kind];
  if (!entry) return { ok: false, error: 'Este elemento es de un tipo que esta versión del juego no conoce.' };
  const read = entry.fromData(row.data);
  if (read.ok && entry.editable && typeof row.name === 'string' && row.name.trim()) {
    return { ok: true, value: { ...read.value, name: cleanItemName(row.name, row.kind) } };
  }
  return read;
}

// --- Talking to Supabase (the client is given: easy to test) ---

const failure = (error, fallback) => new Error(error?.message ? `${fallback} (${error.message})` : fallback);

/** Did the database refuse the save because the account is at LIBRARY_LIMIT? */
export function isLibraryLimitError(error) {
  return /library_items_limit/.test(`${error?.message || ''} ${error?.details || ''}`);
}

/** The signed-in user's items of a kind (without their data), newest first. */
export async function listLibraryItems(client, kind) {
  const { data, error } = await client.from(LIBRARY_TABLE).select(LIST_COLUMNS).eq('kind', kind).order('updated_at', { ascending: false });
  if (error) throw failure(error, 'No se pudo leer tu Biblioteca.');
  return data || [];
}

/** One item with its data, or null if it isn't there. */
export async function fetchLibraryItem(client, id) {
  const { data, error } = await client.from(LIBRARY_TABLE).select(`${LIST_COLUMNS}, data`).eq('id', id).maybeSingle();
  if (error) throw failure(error, 'No se pudo leer ese elemento de tu Biblioteca.');
  return data || null;
}

async function insertRow(client, row) {
  const { data, error } = await client.from(LIBRARY_TABLE).insert(row).select(LIST_COLUMNS).single();
  if (error) {
    if (isLibraryLimitError(error)) throw Object.assign(new Error(libraryLimitMessage(row.kind)), { code: 'library_limit' });
    throw failure(error, 'No se pudo guardar en tu Biblioteca.');
  }
  return data;
}

/** Save a new item. @returns the new row (without data) */
export async function saveLibraryItem(client, kind, source, { name = null, keys = null } = {}) {
  return insertRow(client, toLibraryRow(kind, source, { name, keys }));
}

/**
 * Change what an item of an editable kind (a zone, a board) stores, and its name.
 * @returns the updated row (without data)
 */
export async function updateLibraryItem(client, row, source, { name = null, keys = null } = {}) {
  if (!LIBRARY_KINDS[row?.kind]?.editable) throw new Error('Este elemento no se puede editar.');
  const next = toLibraryRow(row.kind, source, { name, keys });
  const { data, error } = await client.from(LIBRARY_TABLE).update({ name: next.name, summary: next.summary, data: next.data }).eq('id', row.id).select(LIST_COLUMNS);
  if (error) throw failure(error, 'No se pudieron guardar los cambios.');
  if (!data?.length) throw new Error('Ese elemento ya no está en tu Biblioteca.');
  return data[0];
}

/** Change an item's name (only its label: what it stores stays the same). */
export async function renameLibraryItem(client, row, name, { keys = null } = {}) {
  const clean = cleanItemName(name, row.kind);
  if (!clean) throw new Error('Ponle un nombre.');
  if (containsSecret(clean, keys)) throw new Error('Bloqueado: contiene una clave de Gemini.');
  const { data, error } = await client.from(LIBRARY_TABLE).update({ name: clean }).eq('id', row.id).select(LIST_COLUMNS);
  if (error) throw failure(error, 'No se pudo cambiar el nombre.');
  if (!data?.length) throw new Error('Ese elemento ya no está en tu Biblioteca.');
  return data[0];
}

/** A copy of an item (checked again as if it were new). @returns the new row */
export async function duplicateLibraryItem(client, row, { keys = null } = {}) {
  const full = await fetchLibraryItem(client, row.id);
  if (!full) throw new Error('Ese elemento ya no está en tu Biblioteca.');
  const read = readLibraryItem(full);
  if (!read.ok) throw new Error(read.error);
  return saveLibraryItem(client, full.kind, read.value, { name: copyName(full.name, full.kind), keys });
}

export async function deleteLibraryItem(client, id) {
  const { error } = await client.from(LIBRARY_TABLE).delete().eq('id', id);
  if (error) throw failure(error, 'No se pudo borrar de tu Biblioteca.');
}
