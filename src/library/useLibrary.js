// React side of the account's Library (library.js): the signed-in user's items
// of one kind and the actions on them. Without a session (or without Supabase
// on this site) the list is empty and `needsAccount` explains why.

import { useCallback, useEffect, useState } from 'react';
import { startCloudAccount, signedInClient, useCloudAccount } from '../cloud/cloudAccount';
import {
  deleteLibraryItem, duplicateLibraryItem, fetchLibraryItem, listLibraryItems, readLibraryItem,
  renameLibraryItem, saveLibraryItem, updateLibraryItem
} from './library';

export const NO_ACCOUNT_MESSAGE = 'La Biblioteca se guarda en tu cuenta: inicia sesión para usarla. Puedes hacerlo en «Mis partidas» de la portada, en el apartado de la nube.';
export const NO_CLOUD_MESSAGE = 'La Biblioteca necesita una cuenta, y las cuentas no están configuradas en este sitio.';

/** Why the Library can't be used right now, or null if it can. */
export function libraryBlocker(status) {
  if (status === 'unavailable') return NO_CLOUD_MESSAGE;
  if (status === 'signed-out') return NO_ACCOUNT_MESSAGE;
  return null;
}

/**
 * @param {{ kind?: string, enabled?: boolean }} options  enabled: start the account and list as soon as signed in
 */
export function useLibrary({ kind = 'character', enabled = true } = {}) {
  const account = useCloudAccount();
  const signedIn = account.status === 'signed-in';
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  // The account is only started when the Library is shown (not just for a button)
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
    setError(null);
    try {
      setRows(await listLibraryItems(client, kind));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [kind]);

  useEffect(() => {
    if (enabled && signedIn) refresh();
  }, [enabled, signedIn, refresh]);

  const withClient = async (id, work) => {
    setBusyId(id);
    setError(null);
    try {
      const client = await signedInClient();
      if (!client) throw new Error(NO_ACCOUNT_MESSAGE);
      return await work(client);
    } catch (err) {
      setError(err.message || 'Algo falló con tu Biblioteca.');
      return null;
    } finally {
      setBusyId(null);
    }
  };

  /** Save something new (a character: the wizard's draft; a zone; a board). @returns the new row or null */
  const save = (source, name = null) => withClient('new', async client => {
    const row = await saveLibraryItem(client, kind, source, { name });
    setRows(list => [row, ...list]);
    return row;
  });

  /** Change what a zone or a board stores (and its name). @returns the updated row or null */
  const update = (row, source, name = null) => withClient(row.id, async client => {
    const updated = await updateLibraryItem(client, row, source, { name });
    setRows(list => [updated, ...list.filter(r => r.id !== row.id)]);
    return updated;
  });

  const rename = (row, name) => withClient(row.id, async client => {
    const updated = await renameLibraryItem(client, row, name);
    setRows(list => list.map(r => (r.id === row.id ? updated : r)));
    return updated;
  });

  const duplicate = row => withClient(row.id, async client => {
    const copy = await duplicateLibraryItem(client, row);
    setRows(list => [copy, ...list]);
    return copy;
  });

  const remove = row => withClient(row.id, async client => {
    await deleteLibraryItem(client, row.id);
    setRows(list => list.filter(r => r.id !== row.id));
    return true;
  });

  /** The item ready to use: { ok: true, value } | { ok: false, error } (null if it failed to load). */
  const load = row => withClient(row.id, async client => {
    const full = await fetchLibraryItem(client, row.id);
    if (!full) throw new Error('Ese elemento ya no está en tu Biblioteca.');
    const read = readLibraryItem(full);
    if (!read.ok) throw new Error(read.error);
    return read;
  });

  return {
    account, signedIn, blocker: libraryBlocker(account.status), rows, loading, error, busyId,
    refresh, save, update, rename, duplicate, remove, load, clearError: () => setError(null)
  };
}
