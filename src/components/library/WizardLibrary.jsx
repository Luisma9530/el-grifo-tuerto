import React, { useState } from 'react';
import { BookMarked, Check, Loader2, X } from 'lucide-react';
import { useLibrary } from '../../library/useLibrary';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { LibraryList } from './LibraryModal';

/**
 * "Usar una plantilla de mi Biblioteca": the player's character templates; picking
 * one gives its draft (already validated, see characterTemplate.js) to the wizard.
 * @param {{ onPick: (draft: object, row: object) => void, onClose: () => void }} props
 */
export function TemplatePickerDialog({ onPick, onClose }) {
  const library = useLibrary({ kind: 'character', enabled: true });
  useEscapeKey(true, onClose);

  const use = async (row) => {
    const read = await library.load(row);
    if (read?.ok) onPick(read.value, row);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80" role="dialog" aria-modal="true" aria-labelledby="template-picker-title">
      <div className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl bg-[#100d16] border-2 border-violet-900/50 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="template-picker-title" className="font-cinzel text-base font-bold text-violet-100 flex items-center gap-2">
              <BookMarked className="w-5 h-5 text-violet-400" /> Usar una plantilla de mi Biblioteca
            </h3>
            <p className="text-xs text-stone-400 mt-1">
              Rellena el creador con la plantilla para que la revises y la confirmes. En esta campaña será un personaje nuevo:
              lo que le pase no cambia la plantilla.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800" aria-label="Cerrar">
            <X className="w-5 h-5" />
          </button>
        </div>
        <LibraryList library={library} kind="character" onUse={use} />
      </div>
    </div>
  );
}

/**
 * "Guardar como plantilla en mi Biblioteca" on the wizard's summary. Only with a
 * session; without one it explains that an account is needed.
 * @param {{ draft: object }} props  the finished draft
 */
export function SaveTemplateBox({ draft }) {
  const library = useLibrary({ kind: 'character', enabled: false });
  const [saved, setSaved] = useState(null); // { draft, name } of the last save
  const done = saved?.draft === draft;
  const busy = library.busyId === 'new';

  const save = async () => {
    const row = await library.save(draft);
    if (row) setSaved({ draft, name: row.name });
  };

  return (
    <div className="rounded-xl border border-violet-900/40 bg-[#14111d] p-3 flex flex-col sm:flex-row sm:items-center gap-3">
      <div className="flex-1 min-w-0 text-xs text-stone-400">
        {done ? (
          <p className="text-emerald-300 flex items-center gap-1.5"><Check className="w-4 h-4" /> Guardada en tu Biblioteca como «{saved.name}».</p>
        ) : library.blocker ? (
          <p>{library.blocker}</p>
        ) : (
          <p>Guarda este personaje como plantilla en tu cuenta para crearlo igual en otras campañas.</p>
        )}
        {library.error && library.error !== library.blocker && <p className="text-red-300 mt-1" role="alert">{library.error}</p>}
      </div>
      {!library.blocker && !done && (
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className="shrink-0 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-stone-950 text-xs font-bold disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookMarked className="w-3.5 h-3.5" />}
          Guardar como plantilla en mi Biblioteca
        </button>
      )}
    </div>
  );
}
