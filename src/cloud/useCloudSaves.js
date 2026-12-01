// React side of the cloud saves for the campaigns window: the signed-in
// user's cloud list, the state of each copy against this browser's, and the
// actions (upload, play from the cloud, delete, resolve a conflict).
// The rules of which copy wins are in cloudSaves.js (`resolveSync`).

import { useCallback, useEffect, useState } from 'react';
import { startCloudAccount, signedInClient, useCloudAccount } from './cloudAccount';
import {
  campaignHash, deleteCloudCampaign, fetchCloudCampaign, getCloudLink, listCloudCampaigns,
  removeCloudLink, resolveSync, setCloudLink, uploadCampaign
} from './cloudSaves';
import { clearAutoSyncConflict } from './autoSync';
import { getCampaignById, storeCampaignRecord } from '../utils/campaignStorage';

/** The campaign as stored from a downloaded cloud row. */
const recordFromRow = row => ({ ...row.data, id: row.id, updatedAt: row.data?.updatedAt || row.updated_at });

/**
 * @param {{ enabled: boolean, localCampaigns: object[], onLocalChanged: () => void,
 *           onPlay: (campaign) => void, notify: (msg, type?) => void }} options
 */
export function useCloudSaves({ enabled, localCampaigns, onLocalChanged, onPlay, notify }) {
  const account = useCloudAccount();
  const signedIn = account.status === 'signed-in';
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState(null);
  const [states, setStates] = useState({}); // campaign id → 'same' | 'upload' | 'download' | 'conflict'
  const [busyId, setBusyId] = useState(null);
  // { local, cloud, intent: 'play' | 'upload' } while the player chooses
  const [conflict, setConflict] = useState(null);

  useEffect(() => {
    if (enabled) startCloudAccount();
  }, [enabled]);

  const refresh = useCallback(async () => {
    const client = await signedInClient();
    if (!client) {
      setRows([]);
      return;
    }
    setLoading(true);
    setListError(null);
    try {
      setRows(await listCloudCampaigns(client));
    } catch (error) {
      setListError(error.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled && signedIn) refresh();
    if (!signedIn) setRows([]);
  }, [enabled, signedIn, refresh]);

  // The state of each copy (this needs the hash of the local copies)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next = {};
      const byId = new Map(localCampaigns.map(c => [c.id, c]));
      for (const row of rows) {
        const local = byId.get(row.id);
        next[row.id] = resolveSync({
          localHash: local ? await campaignHash(local) : null,
          cloudHash: row.content_hash,
          syncedHash: getCloudLink(row.id)?.hash || null
        });
      }
      if (!cancelled) setStates(next);
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [rows, localCampaigns]);

  const withBusy = async (id, work) => {
    setBusyId(id);
    try {
      return await work();
    } catch (error) {
      notify(error.message || 'Algo falló con la nube.', 'error');
      return null;
    } finally {
      setBusyId(null);
    }
  };

  const download = async (client, id) => {
    const row = await fetchCloudCampaign(client, id);
    if (!row) throw new Error('Esa partida ya no está en la nube.');
    const stored = storeCampaignRecord(recordFromRow(row));
    if (!stored) throw new Error('No se pudo guardar la partida en este navegador (¿almacenamiento lleno?).');
    setCloudLink(id, row.content_hash);
    clearAutoSyncConflict(id);
    onLocalChanged();
    return stored;
  };

  const upload = async (client, local) => {
    const { hash } = await uploadCampaign(client, local, { userId: account.user?.id });
    setCloudLink(local.id, hash);
    clearAutoSyncConflict(local.id);
  };

  /** "Subir a la nube" on a campaign of this browser. */
  const uploadLocal = local => withBusy(local.id, async () => {
    const client = await signedInClient();
    if (!client) throw new Error('Inicia sesión para guardar en la nube.');
    const fresh = getCampaignById(local.id) || local;
    const cloud = await fetchCloudMeta(client, local.id);
    const decision = resolveSync({ localHash: await campaignHash(fresh), cloudHash: cloud?.content_hash, syncedHash: getCloudLink(local.id)?.hash });
    if (decision === 'same') {
      setCloudLink(local.id, cloud.content_hash);
      notify('Esta partida ya está al día en la nube.', 'info');
    } else if (decision === 'upload') {
      await upload(client, fresh);
      notify(`«${fresh.title}» guardada en la nube.`);
    } else {
      // The cloud copy has changes this one doesn't have
      setConflict({ local: fresh, cloud, intent: 'upload' });
      return;
    }
    await refresh();
  });

  /** "Jugar" on a cloud campaign: brings it to this browser and opens it. */
  const playCloud = row => withBusy(row.id, async () => {
    const client = await signedInClient();
    if (!client) throw new Error('Inicia sesión para cargar partidas de la nube.');
    const local = getCampaignById(row.id);
    const decision = resolveSync({ localHash: local ? await campaignHash(local) : null, cloudHash: row.content_hash, syncedHash: getCloudLink(row.id)?.hash });
    if (decision === 'same') {
      setCloudLink(row.id, row.content_hash);
      onPlay(local);
    } else if (decision === 'download') {
      onPlay(await download(client, row.id));
    } else {
      // This browser has changes the cloud doesn't have
      setConflict({ local, cloud: row, intent: 'play' });
    }
  });

  /** The player chose a copy in the conflict window: 'local' | 'cloud'. */
  const resolveConflict = choice => {
    const current = conflict;
    setConflict(null);
    if (!current || (choice !== 'local' && choice !== 'cloud')) return;
    return withBusy(current.local.id, async () => {
      const client = await signedInClient();
      if (!client) throw new Error('Inicia sesión de nuevo para continuar.');
      let result;
      if (choice === 'local') {
        await upload(client, current.local);
        result = current.local;
        notify('Se ha guardado en la nube la copia de este dispositivo.');
      } else {
        result = await download(client, current.local.id);
        notify('Se ha traído la copia de la nube a este dispositivo.');
      }
      await refresh();
      if (current.intent === 'play') onPlay(result);
    });
  };

  const deleteCloud = row => withBusy(row.id, async () => {
    if (!window.confirm(`¿Borrar «${row.title}» de la nube? La copia de este navegador (si la hay) no se toca.`)) return;
    const client = await signedInClient();
    if (!client) throw new Error('Inicia sesión para borrar partidas de la nube.');
    await deleteCloudCampaign(client, row.id);
    removeCloudLink(row.id);
    notify('Partida borrada de la nube.', 'info');
    await refresh();
  });

  return {
    account, signedIn, rows, loading, listError, states, busyId, conflict,
    refresh, uploadLocal, playCloud, deleteCloud, resolveConflict,
    cancelConflict: () => setConflict(null)
  };
}

async function fetchCloudMeta(client, id) {
  const list = await listCloudCampaigns(client);
  return list.find(row => row.id === id) || null;
}
