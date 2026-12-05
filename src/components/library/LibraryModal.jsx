import React, { useState } from 'react';
import { BookMarked, Copy, Pencil, Trash2, X, Check, Loader2, RefreshCw } from 'lucide-react';
import { useLibrary } from '../../library/useLibrary';
import { LIBRARY_KINDS, LIBRARY_LIMIT, libraryLimitMessage } from '../../library/library';
import { useEscapeKey } from '../../hooks/useEscapeKey';

const shortDate = iso => {
  const date = new Date(iso || 0);
  if (!iso || Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** One line about a character template: «🧝 Aria · Elfo del Bosque · Mago · Sabio». */
function templateLine(summary = {}) {
  const parts = [summary.speciesName, summary.className, summary.backgroundName].filter(Boolean);
  return `${summary.avatar || '👤'} ${summary.heroName || 'Héroe'}${parts.length ? ` · ${parts.join(' · ')}` : ''}`;
}

/** A row of the Library: its name (editable), what it is, and its actions. */
function LibraryRow({ row, busy, disabled, onRename, onDuplicate, onDelete, onUse }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(row.name);
  const max = LIBRARY_KINDS[row.kind]?.maxName || 80;

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || name.trim() === row.name) {
      setEditing(false);
      setName(row.name);
      return;
    }
    if (await onRename(row, name)) setEditing(false);
  };

  return (
    <li className="rounded-lg border border-violet-900/40 bg-[#14111d] p-3 flex flex-col sm:flex-row sm:items-center gap-3">
      <div className="flex-1 min-w-0">
        {editing ? (
          <form onSubmit={submit} className="flex items-center gap-1.5">
            <input
              autoFocus
              value={name}
              maxLength={max}
              onChange={e => setName(e.target.value)}
              aria-label="Nuevo nombre"
              className="flex-1 min-w-0 bg-stone-950 border border-violet-700/60 rounded-lg px-2 py-1 text-sm text-stone-100 focus:outline-none focus:border-violet-400"
            />
            <button type="submit" disabled={busy} className="p-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-stone-950 disabled:opacity-50" aria-label="Guardar el nombre">
              <Check className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={() => { setEditing(false); setName(row.name); }} className="p-1.5 rounded-lg bg-stone-900 border border-stone-700 text-stone-400" aria-label="Cancelar">
              <X className="w-3.5 h-3.5" />
            </button>
          </form>
        ) : (
          <p className="font-cinzel text-sm font-bold text-stone-100 truncate">{row.name}</p>
        )}
        <p className="text-[11px] text-stone-400 truncate">{templateLine(row.summary)}</p>
        <p className="text-[11px] text-stone-500 font-mono mt-0.5">Guardada: {shortDate(row.updated_at || row.created_at)}</p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {onUse && (
          <button
            type="button"
            onClick={() => onUse(row)}
            disabled={disabled}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-stone-950 text-xs font-bold disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Usar
          </button>
        )}
        {onRename && !editing && (
          <button type="button" onClick={() => setEditing(true)} disabled={disabled} className="p-2 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-400 hover:text-violet-300 disabled:opacity-50" title="Renombrar" aria-label={`Renombrar «${row.name}»`}>
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
        {onDuplicate && (
          <button type="button" onClick={() => onDuplicate(row)} disabled={disabled} className="p-2 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-400 hover:text-violet-300 disabled:opacity-50" title="Duplicar" aria-label={`Duplicar «${row.name}»`}>
            {busy && !onUse ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        )}
        {onDelete && (
          <button type="button" onClick={() => onDelete(row)} disabled={disabled} className="p-2 rounded-lg bg-stone-900 hover:bg-red-950/50 border border-stone-800 hover:border-red-800/60 text-stone-500 hover:text-red-400 disabled:opacity-50" title="Borrar" aria-label={`Borrar «${row.name}»`}>
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * The list of a kind of the Library. With `onUse` it is a picker (the creation
 * wizard); without it, the management screen (rename, duplicate, delete).
 */
export function LibraryList({ library, kind = 'character', onUse = null }) {
  const { rows, loading, error, busyId, blocker, signedIn, account, refresh, rename, duplicate, remove } = library;
  const label = LIBRARY_KINDS[kind]?.label || 'Elementos';

  if (blocker) return <p className="text-sm text-stone-300 bg-stone-900/60 border border-stone-800 rounded-lg p-3">{blocker}</p>;
  if (!signedIn) {
    return (
      <p className="text-xs text-stone-400 flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-violet-400" /> {account.status === 'off' || account.status === 'loading' ? 'Comprobando tu cuenta…' : 'Cargando…'}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h4 className="font-cinzel text-sm font-bold text-violet-200 flex items-center gap-2">
          {label}
          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-violet-500/15 text-violet-300 border border-violet-600/30" title={`Como mucho ${LIBRARY_LIMIT} por cuenta`}>{rows.length}/{LIBRARY_LIMIT}</span>
        </h4>
        <button type="button" onClick={refresh} disabled={loading} className="p-1.5 rounded-lg text-stone-400 hover:text-violet-300 hover:bg-stone-900 disabled:opacity-50" title="Actualizar la lista" aria-label="Actualizar la Biblioteca">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>
      {error && <p className="text-xs text-red-300" role="alert">{error}</p>}
      {!onUse && rows.length >= LIBRARY_LIMIT && <p className="text-xs text-amber-300">{libraryLimitMessage(kind)}</p>}
      {!loading && rows.length === 0 && (
        <p className="text-xs text-stone-500 italic">
          Aún no tienes plantillas de personaje. Al terminar el creador de personajes, pulsa «Guardar como plantilla en mi Biblioteca».
        </p>
      )}
      <ul className="space-y-2">
        {rows.map(row => (
          <LibraryRow
            key={row.id}
            row={row}
            busy={busyId === row.id}
            disabled={Boolean(busyId)}
            onUse={onUse}
            onRename={onUse ? null : rename}
            onDuplicate={onUse ? null : duplicate}
            onDelete={onUse ? null : (r => {
              if (window.confirm(`¿Borrar «${r.name}» de tu Biblioteca? Los personajes ya creados con ella en tus campañas no cambian.`)) remove(r);
            })}
          />
        ))}
      </ul>
    </div>
  );
}

/** The account's Library: the player's character templates (and, later, other kinds). */
export default function LibraryModal({ isOpen, onClose }) {
  const library = useLibrary({ kind: 'character', enabled: isOpen });
  useEscapeKey(isOpen, onClose);
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80" role="dialog" aria-modal="true" aria-labelledby="library-title">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-[#100d16] border-2 border-violet-900/50 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="library-title" className="font-cinzel text-lg font-bold text-violet-100 flex items-center gap-2">
              <BookMarked className="w-5 h-5 text-violet-400" /> Mi Biblioteca
            </h3>
            <p className="text-xs text-stone-400 mt-1">
              Plantillas de personaje guardadas en tu cuenta. Úsalas al crear un personaje en cualquier campaña: cada campaña
              crea su propio personaje a partir de la plantilla, y lo que le pase en la partida no cambia la plantilla.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800" aria-label="Cerrar la Biblioteca">
            <X className="w-5 h-5" />
          </button>
        </div>
        <LibraryList library={library} kind="character" />
      </div>
    </div>
  );
}
