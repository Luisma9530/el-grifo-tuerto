import React, { useState } from 'react';
import { Dices, EyeOff, Play, X } from 'lucide-react';
import { SKILLS, ABILITIES } from '../../data/srd';
import { DC_MIN, DC_MAX, DEFAULT_DC, dcBand } from '../../utils/checks';
import { askLabel } from '../../utils/dmRolls';

const MODE_LABELS = { normal: 'Normal', advantage: 'Con ventaja', disadvantage: 'Con desventaja' };
const FORCED_LABELS = { '': 'Lo deciden los dados', success: 'Éxito', fail: 'Fallo' };
const input = 'bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100';

/** Checkboxes to pick one or more characters. */
export function HeroPicker({ heroes, chosen, onChange, label = 'A quién' }) {
  const toggle = id => onChange(chosen.includes(id) ? chosen.filter(c => c !== id) : [...chosen, id]);
  return (
    <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <legend className="sr-only">{label}</legend>
      <span className="text-stone-400">{label}:</span>
      {heroes.map(h => (
        <label key={h.id} className="flex items-center gap-1 cursor-pointer">
          <input type="checkbox" checked={chosen.includes(h.id)} onChange={() => toggle(h.id)} className="accent-violet-500" />
          {h.name}
        </label>
      ))}
      {heroes.length > 1 && (
        <button type="button" onClick={() => onChange(chosen.length === heroes.length ? [] : heroes.map(h => h.id))} className="text-violet-300 hover:underline">
          {chosen.length === heroes.length ? 'ninguno' : 'todos'}
        </button>
      )}
    </fieldset>
  );
}

/**
 * The rolls a human DM asks for (see utils/dmRolls.js): ask one or more characters,
 * roll secretly for one of them, and the pending ones (with the outcome the DM may
 * decide, «Tirar ya» and «Anular»).
 * tools: { askRolls(form), rollAsk(askId), forceAsk(askId, forced), dropAsk(askId), rollSecret(form) }
 */
export default function DmRollsPanel({ heroes, asks, tools }) {
  const [chosen, setChosen] = useState([]);
  const [what, setWhat] = useState('skill:perception');
  const [dc, setDc] = useState(DEFAULT_DC);
  const [mode, setMode] = useState('normal');
  const [forced, setForced] = useState('');
  const [message, setMessage] = useState(null);
  const ids = chosen.filter(id => heroes.some(h => h.id === id));
  const [kind, key] = what.split(':');
  const nameOf = id => heroes.find(h => h.id === id)?.name || '¿?';

  const ask = () => {
    const res = tools.askRolls({ characterIds: ids, kind, key, dc, mode, forced: forced || null });
    setMessage(res.ok ? { ok: true, text: 'Tirada pedida: cada jugador la tira desde su pantalla.' } : { ok: false, text: res.error });
  };
  const secret = () => {
    if (!ids.length) return setMessage({ ok: false, text: 'Elige por quién tiras.' });
    const lines = ids.map(id => tools.rollSecret({ characterId: id, kind, key, dc, mode })).map(r => (r.ok ? r.text : r.error));
    setMessage({ ok: true, text: lines.join('\n') });
  };

  if (!heroes.length) return <p className="text-stone-500">Aún no hay personajes en el grupo.</p>;
  return (
    <div className="space-y-2">
      <HeroPicker heroes={heroes} chosen={ids} onChange={setChosen} />
      <div className="grid grid-cols-2 gap-1.5">
        <label className="col-span-2 flex items-center gap-1.5 text-stone-400">
          Tirada:
          <select value={what} onChange={e => setWhat(e.target.value)} className={`flex-1 ${input}`} aria-label="Qué tiran">
            <optgroup label="Habilidades">{SKILLS.map(s => <option key={s.id} value={`skill:${s.id}`}>{s.name}</option>)}</optgroup>
            <optgroup label="Características">{ABILITIES.map(a => <option key={a.id} value={`ability:${a.id}`}>{a.name}</option>)}</optgroup>
            <optgroup label="Salvaciones">{ABILITIES.map(a => <option key={a.id} value={`save:${a.id}`}>Salvación de {a.name}</option>)}</optgroup>
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-stone-400">
          CD:
          <input type="number" min={DC_MIN} max={DC_MAX} value={dc} onChange={e => setDc(e.target.value)} className={`w-14 ${input}`} aria-label="Dificultad (CD)" />
          <span className="text-stone-500">{Number(dc) >= DC_MIN ? dcBand(dc) : ''}</span>
        </label>
        <select value={mode} onChange={e => setMode(e.target.value)} className={input} aria-label="Ventaja o desventaja">
          {Object.entries(MODE_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <label className="col-span-2 flex items-center gap-1.5 text-stone-400" title="El jugador verá una tirada normal">
          Resultado:
          <select value={forced} onChange={e => setForced(e.target.value)} className={`flex-1 ${input}`} aria-label="Resultado de la tirada">
            {Object.entries(FORCED_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={ask} disabled={!ids.length} className="px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-600 disabled:opacity-40 text-white font-bold flex items-center gap-1.5">
          <Dices className="w-3.5 h-3.5" /> Pedir tirada
        </button>
        <button type="button" onClick={secret} disabled={!ids.length} title="La tira el juego ahora; solo la ves tú (en el registro)"
          className="px-3 py-1.5 rounded-lg border border-violet-700 text-violet-200 hover:bg-violet-950 disabled:opacity-40 flex items-center gap-1.5">
          <EyeOff className="w-3.5 h-3.5" /> Tirada secreta
        </button>
      </div>
      {message && <p className={`whitespace-pre-line ${message.ok ? 'text-emerald-300' : 'text-red-300'}`} role="status">{message.text}</p>}

      {asks.length > 0 && (
        <ul className="space-y-1" aria-label="Tiradas pendientes">
          {asks.map(a => (
            <li key={a.id} className="flex flex-wrap items-center gap-1.5 px-2 py-1.5 rounded bg-black/30 border border-stone-800">
              <span className="flex-1 min-w-[9rem]">
                <span className="text-violet-200">{nameOf(a.characterId)}</span> · {askLabel(a)} CD {a.dc}{a.mode !== 'normal' ? ` (${a.mode === 'advantage' ? 'ventaja' : 'desventaja'})` : ''}
              </span>
              <select value={a.forced || ''} onChange={e => tools.forceAsk(a.id, e.target.value || null)} className={`${input} py-0.5`} aria-label={`Resultado de ${nameOf(a.characterId)}`}>
                {Object.entries(FORCED_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
              <button type="button" onClick={() => tools.rollAsk(a.id)} title="Tirarla tú ahora (si su jugador no está)" className="px-2 py-0.5 rounded border border-stone-600 hover:bg-stone-800 flex items-center gap-1">
                <Play className="w-3 h-3" /> Tirar ya
              </button>
              <button type="button" onClick={() => tools.dropAsk(a.id)} aria-label={`Anular la tirada de ${nameOf(a.characterId)}`} className="p-1 rounded text-stone-400 hover:text-red-300 hover:bg-stone-800">
                <X className="w-3 h-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
