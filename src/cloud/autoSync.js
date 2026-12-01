// Automatic upload of a campaign that is already in the cloud.
//
// The game saves in this browser on every change (TavernApp → saveCampaign).
// If the player is signed in and this campaign was synced on this browser
// (it has a link, see cloudSaves.js), the latest save is uploaded a little
// later (`AUTO_SYNC_DELAY_MS`, so a burst of changes is one upload) and when
// the page is hidden. The upload only overwrites the cloud copy if it is still
// the one this browser synced last; if another device changed it meanwhile,
// nothing is written and the campaign is left marked as in conflict: the
// campaigns window shows both dates and the player chooses.
//
// Campaigns never uploaded stay local: uploading one is the player's choice.

import { getCloudLink, setCloudLink, uploadCampaign } from './cloudSaves';
import { getCloudState, signedInClient } from './cloudAccount';
import { hasStoredSession } from '../online/supabaseClient';

export const AUTO_SYNC_DELAY_MS = 20_000;

const pending = new Map(); // campaign id → latest saved record
let timer = null;
let listening = false;
const conflicts = new Set();

/** Campaigns whose automatic upload stopped because the cloud copy changed elsewhere. */
export const hasAutoSyncConflict = id => conflicts.has(id);
export const clearAutoSyncConflict = id => conflicts.delete(id);

export async function flushCloudSync() {
  clearTimeout(timer);
  timer = null;
  if (!pending.size) return;
  const batch = [...pending.values()];
  pending.clear();
  const client = await signedInClient();
  if (!client) return;
  for (const campaign of batch) {
    const link = getCloudLink(campaign.id);
    if (!link) continue;
    try {
      const { hash, conflict } = await uploadCampaign(client, campaign, { expectedHash: link.hash });
      if (conflict) conflicts.add(campaign.id);
      else setCloudLink(campaign.id, hash);
    } catch (error) {
      // Offline or the like: the next save will try again
      console.warn('Subida automática a la nube fallida:', error);
    }
  }
}

/** Called after each local save of a campaign. Does nothing for campaigns not in the cloud. */
export function scheduleCloudSync(campaign) {
  if (!campaign?.id || !getCloudLink(campaign.id) || conflicts.has(campaign.id)) return;
  const status = getCloudState().status;
  if (status === 'unavailable' || status === 'signed-out') return;
  if (status === 'off' && !hasStoredSession()) return;
  pending.set(campaign.id, campaign);
  if (!listening && typeof document !== 'undefined') {
    listening = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushCloudSync();
    });
  }
  clearTimeout(timer);
  timer = setTimeout(flushCloudSync, AUTO_SYNC_DELAY_MS);
}
