import React, { useState } from 'react';
import { BookMarked, X } from 'lucide-react';
import { useLibrary } from '../../library/useLibrary';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { LibraryList } from './LibraryModal';

/**
 * «Añadir zonas de mi Biblioteca»: the player's zones (utils/customZones.js); picking
 * one reads it (and its board, if it has one) and gives it to `onPick` as an item of
 * utils/libraryImport.js. The campaign keeps a copy.
 * @param {{ onPick: (item, { known }) => ({ ok, text?, error? } | Promise<...>), onClose, chosenIds?: string[], note?: string }} props
 *   chosenIds: Library ids already in the world (or chosen): they can't be added again
 */
export default function ZonePickerDialog({ onPick, onClose, chosenIds = [], note = null }) {
  const zones = useLibrary({ kind: 'zone', enabled: true });
  const boards = useLibrary({ kind: 'board', enabled: false });
  const [known, setKnown] = useState(false);
  const [message, setMessage] = useState(null);
  useEscapeKey(true, onClose);

  const pick = async row => {
    setMessage(null);
    const read = await zones.load(row);
    if (!read?.ok) return;
    const zone = read.value;
    let board = null;
    let lost = false;
    if (zone.board) {
      const b = await boards.load({ id: zone.board.libraryId });
      if (b?.ok) board = b.value; else lost = true;
    }
    const res = await onPick({ zone, libraryId: row.id, board, boardLibraryId: zone.board?.libraryId || null }, { known });
    setMessage(res?.ok
      ? { ok: true, text: `${res.text || `«${zone.name}» añadida.`}${lost ? ' Su tablero ya no está en tu Biblioteca: va sin él.' : ''}` }
      : { ok: false, text: res?.error || 'No se pudo añadir.' });
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80" role="dialog" aria-modal="true" aria-labelledby="zone-picker-title">
      <div className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl bg-[#100d16] border-2 border-violet-900/50 p-5 space-y-3 text-xs text-stone-300">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="zone-picker-title" className="font-cinzel text-base font-bold text-violet-100 flex items-center gap-2">
              <BookMarked className="w-5 h-5 text-violet-400" /> Añadir zonas de mi Biblioteca
            </h3>
            <p className="mt-1 text-stone-400">
              {note || 'La campaña se queda con una copia (y con la de su tablero): cambiar tu Biblioteca después no la cambia. Una conexión a un lugar que no está en este mundo queda pendiente, sin camino.'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800" aria-label="Cerrar"><X className="w-5 h-5" /></button>
        </div>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={known} onChange={e => setKnown(e.target.checked)} className="accent-violet-500" />
          El grupo ya la conoce (si no, aparece como lugar desconocido y se descubre al llegar o al explorar desde un lugar vecino)
        </label>
        <LibraryList library={zones} kind="zone" onUse={pick} useLabel="Añadir" disabledIds={chosenIds} />
        {message && <p className={message.ok ? 'text-emerald-300' : 'text-red-300'} role="status">{message.text}</p>}
      </div>
    </div>
  );
}
