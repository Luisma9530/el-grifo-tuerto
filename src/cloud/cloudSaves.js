// Cloud saves (optional, only with an account): a copy of a campaign in
// Supabase, table `cloud_campaigns` (see supabase/migrations/). Row Level
// Security lets each user read and write only their own rows.
//
// The browser's save (localStorage, campaignStorage.js) is still the one the
// game plays with: the cloud is a copy to take to another device.
//
// Row: { user_id, id (the campaign id), title, summary (light data for the
// list), data (the whole campaign as saved), content_hash, updated_at (the
// campaign's own updatedAt), uploaded_at }.
//
// Which copy wins: every copy has a content hash (SHA-256 of the campaign with
// its keys sorted, without `updatedAt`, so the same game gives the same hash on
// every device). This browser remembers, per campaign, the hash of the last
// copy it synced (`tavern_cloud_links`: { [campaignId]: { hash } }).
//  - same hash → nothing to do;
//  - only one side changed since the last sync → that side wins;
//  - both changed (or never synced here and different) → conflict: the player
//    sees the date of each copy and chooses.
// The automatic upload (autoSync.js) only overwrites the cloud row if it still
// has the hash this browser synced last; otherwise it stops and leaves the
// conflict for the player.
//
// At most CLOUD_LIMIT campaigns per account: a trigger in the database refuses
// a new row past it (supabase/migrations/20261204000000_cloud_campaigns_limit.sql);
// updating a campaign already in the cloud always works. The game shows
// CLOUD_LIMIT_MESSAGE when it happens.
//
// No Gemini key travels: they live apart from campaigns, and `toCloudRow`
// refuses any campaign that contains one (containsSecret, see security.js).

import { containsSecret } from '../online/security';

export const CLOUD_TABLE = 'cloud_campaigns';
export const CLOUD_LINKS_KEY = 'tavern_cloud_links';
// Well under the 5 MB the table allows (and the browser's own storage)
export const MAX_CLOUD_BYTES = 4 * 1024 * 1024;
// Same number as the trigger in supabase/migrations/20261204000000_cloud_campaigns_limit.sql
export const CLOUD_LIMIT = 20;
export const CLOUD_LIMIT_MESSAGE = `Ya tienes ${CLOUD_LIMIT} partidas en la nube, el máximo por cuenta. Borra alguna partida de la nube para subir más.`;
const LIST_COLUMNS = 'id, title, summary, content_hash, updated_at, uploaded_at';

/** JSON with object keys sorted, so equal content always gives the same text. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(v => (v === undefined || typeof v === 'function' ? 'null' : canonicalJson(v))).join(',')}]`;
  if (value && typeof value === 'object') {
    if (typeof value.toJSON === 'function') return canonicalJson(value.toJSON());
    const keys = Object.keys(value).filter(k => value[k] !== undefined && typeof value[k] !== 'function').sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  const text = JSON.stringify(value);
  return text === undefined ? 'null' : text;
}

/** SHA-256 (hex) of the campaign's content, ignoring when it was saved. */
export async function campaignHash(campaign) {
  // eslint-disable-next-line no-unused-vars
  const { updatedAt, ...content } = campaign || {};
  const bytes = new TextEncoder().encode(canonicalJson(content));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** What the cloud list shows without downloading the whole campaign. */
export function campaignSummary(campaign) {
  const hero = campaign?.character || campaign?.party?.members?.[0] || {};
  return {
    heroName: typeof hero.name === 'string' ? hero.name.slice(0, 80) : '',
    heroClass: typeof hero.class === 'string' ? hero.class.slice(0, 80) : '',
    avatar: typeof hero.avatar === 'string' ? hero.avatar.slice(0, 16) : '',
    worldName: typeof campaign?.world?.name === 'string' ? campaign.world.name.slice(0, 120) : '',
    members: Array.isArray(campaign?.party?.members) ? campaign.party.members.length : 1,
    messageCount: Array.isArray(campaign?.messages) ? campaign.messages.length : 0,
    lastPreview: typeof campaign?.lastPreview === 'string' ? campaign.lastPreview.slice(0, 160) : ''
  };
}

/**
 * The row to upload for a campaign (without user_id: the database fills it
 * with the signed-in user). Throws with a message for the player when it can't go.
 */
export async function toCloudRow(campaign, { keys = null } = {}) {
  if (!campaign?.id || !campaign.world) throw new Error('Esta partida no se puede subir: le faltan datos.');
  const text = JSON.stringify(campaign);
  if (new Blob([text]).size > MAX_CLOUD_BYTES) {
    throw new Error('La partida es demasiado grande para la nube (más de 4 MB). Exporta un JSON como copia.');
  }
  if (containsSecret(text, keys)) throw new Error('Bloqueado: la partida contiene una clave de Gemini.');
  return {
    id: campaign.id,
    title: String(campaign.title || 'Partida sin título').slice(0, 200),
    summary: campaignSummary(campaign),
    data: JSON.parse(text),
    content_hash: await campaignHash(campaign),
    updated_at: campaign.updatedAt || new Date().toISOString()
  };
}

/**
 * Which copy wins (see the header).
 * @param {{ localHash?: string|null, cloudHash?: string|null, syncedHash?: string|null }} copies
 * @returns {'same'|'upload'|'download'|'conflict'|'none'}
 */
export function resolveSync({ localHash = null, cloudHash = null, syncedHash = null }) {
  if (!localHash && !cloudHash) return 'none';
  if (!cloudHash) return 'upload';
  if (!localHash) return 'download';
  if (localHash === cloudHash) return 'same';
  if (syncedHash && localHash === syncedHash) return 'download';
  if (syncedHash && cloudHash === syncedHash) return 'upload';
  return 'conflict';
}

// --- The links of this browser (hash of the copy last synced, per campaign) ---

export function readCloudLinks(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(CLOUD_LINKS_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeCloudLinks(links, storage) {
  try {
    storage?.setItem(CLOUD_LINKS_KEY, JSON.stringify(links));
  } catch { /* storage full or blocked: the next sync will ask */ }
}

export function getCloudLink(id, storage = globalThis.localStorage) {
  const link = readCloudLinks(storage)[id];
  return link && typeof link.hash === 'string' ? link : null;
}

export function setCloudLink(id, hash, storage = globalThis.localStorage) {
  if (!id || !hash) return;
  writeCloudLinks({ ...readCloudLinks(storage), [id]: { hash } }, storage);
}

export function removeCloudLink(id, storage = globalThis.localStorage) {
  const links = readCloudLinks(storage);
  if (!(id in links)) return;
  delete links[id];
  writeCloudLinks(links, storage);
}

/** Forget every link (on signing out: another account may sign in here). */
export function clearCloudLinks(storage = globalThis.localStorage) {
  try {
    storage?.removeItem(CLOUD_LINKS_KEY);
  } catch { /* blocked */ }
}

// --- Talking to Supabase (the client is given: easy to test) ---

const failure = (error, fallback) => new Error(error?.message ? `${fallback} (${error.message})` : fallback);

/** Did the database refuse the upload because the account is at CLOUD_LIMIT? */
export function isCloudLimitError(error) {
  return /cloud_campaigns_limit/.test(`${error?.message || ''} ${error?.details || ''}`);
}

const uploadFailure = error => (isCloudLimitError(error)
  ? Object.assign(new Error(CLOUD_LIMIT_MESSAGE), { code: 'cloud_limit' })
  : failure(error, 'No se pudo subir la partida a la nube.'));

/** The signed-in user's cloud campaigns (without their data), newest first. */
export async function listCloudCampaigns(client) {
  const { data, error } = await client.from(CLOUD_TABLE).select(LIST_COLUMNS).order('updated_at', { ascending: false });
  if (error) throw failure(error, 'No se pudo leer la lista de partidas en la nube.');
  return data || [];
}

/** One cloud row with its data, or null if it isn't there. */
export async function fetchCloudCampaign(client, id) {
  const { data, error } = await client.from(CLOUD_TABLE).select(`${LIST_COLUMNS}, data`).eq('id', id).maybeSingle();
  if (error) throw failure(error, 'No se pudo descargar la partida de la nube.');
  return data || null;
}

/**
 * Upload a campaign. With `expectedHash`, only overwrites a row that still has
 * that hash (returns { conflict: true } otherwise, nothing is written); without
 * it, creates or replaces the row (`userId`: the signed-in user; the database
 * fills it in anyway).
 * @returns {Promise<{ hash: string, conflict?: boolean }>}
 */
export async function uploadCampaign(client, campaign, { userId = null, expectedHash = null, keys = null } = {}) {
  const row = await toCloudRow(campaign, { keys });
  if (expectedHash) {
    const { data, error } = await client.from(CLOUD_TABLE)
      .update({ ...row, uploaded_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('content_hash', expectedHash)
      .select('id');
    if (error) throw failure(error, 'No se pudo subir la partida a la nube.');
    return { hash: row.content_hash, conflict: !data?.length };
  }
  const { error } = await client.from(CLOUD_TABLE)
    .upsert({ ...row, ...(userId ? { user_id: userId } : {}), uploaded_at: new Date().toISOString() }, { onConflict: 'user_id,id' });
  if (error) throw uploadFailure(error);
  return { hash: row.content_hash };
}

export async function deleteCloudCampaign(client, id) {
  const { error } = await client.from(CLOUD_TABLE).delete().eq('id', id);
  if (error) throw failure(error, 'No se pudo borrar la partida de la nube.');
}
