import React, { useMemo, useState } from 'react';
import { Search, Plus, Save, Trash2 } from 'lucide-react';
import {
  searchTraps, normalizeTrap, describeTrap, TRAP_ABILITIES, TRAP_CONDITIONS, DAMAGE_TYPES, MAX_TRAP_NAME, MAX_TRAP_TEXT
} from '../../utils/traps';
import { abilityName, conditionName } from '../../utils/conditions';

const input = 'bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100';
const BLANK = { kind: 'event', name: '', text: '', save: 'des', dc: 13, damage: '1d6', damageType: 'contundente', half: true, condition: null };

/**
 * Pick a trap or an event (see utils/traps.js): a search by name over the catalog
 * and the campaign's own events, then a form to change its DC, damage, save and
 * condition, or a custom event from scratch (free text + effect) that can be
 * saved with the campaign. The form is the trap that is used (`value`).
 * onChange(trap | null); onSaveEvent(trap) → { ok, error? }; onRemoveEvent(id)
 */
export default function TrapPicker({ value, onChange, events = [], onSaveEvent = null, onRemoveEvent = null }) {
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState(null);
  const results = useMemo(() => searchTraps(query, events), [query, events]);
  const set = patch => onChange({ ...value, ...patch });

  if (!value) {
    return (
      <div className="space-y-1.5">
        <label className="flex items-center gap-1.5">
          <Search className="w-3.5 h-3.5 text-stone-400" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar trampa o evento por nombre…" aria-label="Buscar trampa o evento" className={`flex-1 ${input}`} />
        </label>
        <ul className="max-h-44 overflow-y-auto space-y-1" aria-label="Trampas y eventos">
          {results.map(t => (
            <li key={t.id} className="flex items-stretch gap-1">
              <button type="button" onClick={() => onChange(t)} className="flex-1 text-left px-2 py-1 rounded bg-black/30 border border-stone-800 hover:border-violet-500/60">
                <span className="text-stone-100 font-semibold">{t.kind === 'event' ? '🌩️' : '⚙️'} {t.name}</span>
                {t.custom && <span className="ml-1 text-[10px] text-violet-300">(tuyo)</span>}
                <span className="block text-[10px] text-stone-400">{describeTrap(t)}</span>
              </button>
              {t.custom && onRemoveEvent && (
                <button type="button" onClick={() => onRemoveEvent(t.id)} title="Borrar este evento de la campaña" aria-label={`Borrar ${t.name}`} className="px-1.5 rounded border border-stone-800 text-stone-500 hover:text-red-300">
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </li>
          ))}
          {!results.length && <li className="text-stone-500">Nada con ese nombre: crea un evento personalizado.</li>}
        </ul>
        <button type="button" onClick={() => onChange({ ...BLANK, name: query.trim() })} className="flex items-center gap-1 text-violet-300 hover:underline">
          <Plus className="w-3.5 h-3.5" /> Evento personalizado
        </button>
      </div>
    );
  }

  const save = () => {
    const res = onSaveEvent?.(value);
    setMessage(res?.ok ? `Guardado en la campaña: saldrá en el buscador.` : res?.error || null);
  };
  const clean = normalizeTrap(value);
  return (
    <div className="space-y-1.5 p-2 rounded-lg border border-violet-900/60 bg-violet-950/20">
      <div className="flex items-center gap-1.5">
        <input value={value.name} onChange={e => set({ name: e.target.value })} maxLength={MAX_TRAP_NAME} aria-label="Nombre" placeholder="Nombre" className={`flex-1 font-semibold ${input}`} />
        <button type="button" onClick={() => { onChange(null); setMessage(null); }} className="text-stone-400 hover:text-stone-200">Cambiar</button>
      </div>
      <textarea value={value.text || ''} onChange={e => set({ text: e.target.value })} maxLength={MAX_TRAP_TEXT} rows={2} aria-label="Qué pasa"
        placeholder="Qué pasa (lo leen los jugadores)…" className={`w-full resize-y ${input}`} />
      <div className="flex flex-wrap items-center gap-1.5">
        <label className="flex items-center gap-1">Salvación
          <select value={value.save || ''} onChange={e => set({ save: e.target.value || null })} className={input}>
            <option value="">sin salvación</option>
            {TRAP_ABILITIES.map(a => <option key={a} value={a}>{abilityName(a)}</option>)}
          </select>
        </label>
        {value.save && (
          <label className="flex items-center gap-1">CD
            <input type="number" min={5} max={30} value={value.dc} onChange={e => set({ dc: e.target.value })} className={`w-14 ${input}`} />
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <label className="flex items-center gap-1">Daño
          <input value={value.damage || ''} onChange={e => set({ damage: e.target.value })} placeholder="2d6" aria-label="Dados de daño" className={`w-16 ${input}`} />
        </label>
        <select value={value.damageType || 'contundente'} onChange={e => set({ damageType: e.target.value })} aria-label="Tipo de daño" className={input}>
          {DAMAGE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        {value.save && (
          <label className="flex items-center gap-1 cursor-pointer">
            <input type="checkbox" checked={Boolean(value.half)} onChange={e => set({ half: e.target.checked })} className="accent-violet-500" /> mitad si la supera
          </label>
        )}
      </div>
      <label className="flex items-center gap-1">Estado
        <select value={value.condition || ''} onChange={e => set({ condition: e.target.value || null })} className={input}>
          <option value="">ninguno</option>
          {TRAP_CONDITIONS.map(c => <option key={c} value={c}>{conditionName(c)}</option>)}
        </select>
      </label>
      <p className="text-[10px] text-stone-400">{clean ? describeTrap(clean) : 'Ponle un nombre.'}{value.damage && clean && !clean.damage ? ' · el daño no es válido (usa algo como 2d6 o 1d8+2)' : ''}</p>
      {onSaveEvent && (
        <button type="button" onClick={save} disabled={!clean} className="flex items-center gap-1 text-violet-300 hover:underline disabled:opacity-40">
          <Save className="w-3.5 h-3.5" /> Guardar como evento de la campaña
        </button>
      )}
      {message && <p className="text-violet-200">{message}</p>}
    </div>
  );
}
