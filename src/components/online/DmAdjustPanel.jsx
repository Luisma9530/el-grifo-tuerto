import React, { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { itemCatalog, DM_CONDITION_IDS, MAX_ITEM_NAME } from '../../utils/dmAdjust';
import { CONDITIONS, conditionsOf } from '../../utils/conditions';
import { formatCoins } from '../../utils/items';
import { HeroPicker } from './DmRollsPanel';

const KINDS = [
  { id: 'gold', label: 'Oro (bolsa común)' },
  { id: 'xp', label: 'Experiencia' },
  { id: 'hp', label: 'Puntos de golpe' },
  { id: 'condition', label: 'Estados' },
  { id: 'giveItem', label: 'Dar un objeto' },
  { id: 'takeItem', label: 'Quitar un objeto' }
];
// The two ways of each amount: [label of +, label of −]
const SIGNS = { gold: ['Dar', 'Quitar'], xp: ['Dar', 'Quitar'], hp: ['Curar', 'Dañar'] };
const input = 'bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100';

/**
 * A human DM changes the party by hand (see utils/dmAdjust.js): gold, experience,
 * hit points, conditions and items. Never the base statistics.
 * onAdjust(adj, { announce }) → { ok, text? , error? }
 */
export default function DmAdjustPanel({ heroes, gold, onAdjust }) {
  const [kind, setKind] = useState('gold');
  const [chosen, setChosen] = useState([]);
  const [amount, setAmount] = useState('');
  const [conditionId, setConditionId] = useState(DM_CONDITION_IDS[0]);
  const [duration, setDuration] = useState('long');
  const [itemKey, setItemKey] = useState('');
  const [itemName, setItemName] = useState('');
  const [owner, setOwner] = useState('');
  const [itemId, setItemId] = useState('');
  const [announce, setAnnounce] = useState(true);
  const [message, setMessage] = useState(null);
  const catalog = useMemo(() => itemCatalog(), []);
  const ids = chosen.filter(id => heroes.some(h => h.id === id));
  const holder = heroes.find(h => h.id === owner) || heroes[0] || null;
  const items = holder?.inventory || [];
  // Conditions those chosen have now (any of them may be removed)
  const present = [...new Set(heroes.filter(h => ids.includes(h.id)).flatMap(h => conditionsOf(h).map(c => c.id)))];

  const run = adj => {
    const res = onAdjust(adj, { announce });
    setMessage(res.ok ? { ok: true, text: res.text } : { ok: false, text: res.error });
    if (res.ok && adj.type === 'takeItem') setItemId('');
  };
  const signed = sign => run({ type: kind, targets: ids, amount: sign * Math.abs(Number(String(amount).replace(',', '.')) || 0) });

  if (!heroes.length) return <p className="text-stone-500">Aún no hay personajes en el grupo.</p>;
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-1.5 text-stone-400">
        Cambiar:
        <select value={kind} onChange={e => { setKind(e.target.value); setMessage(null); }} className={`flex-1 ${input}`} aria-label="Qué cambias">
          {KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
        </select>
      </label>

      {kind === 'gold' && <p className="text-stone-400">Bolsa común: <span className="text-amber-200">{formatCoins(gold)}</span></p>}
      {kind !== 'gold' && kind !== 'takeItem' && <HeroPicker heroes={heroes} chosen={ids} onChange={setChosen} />}

      {SIGNS[kind] && (
        <div className="flex flex-wrap items-center gap-1.5">
          <input type="number" min="0" step={kind === 'gold' ? '0.01' : '1'} value={amount} onChange={e => setAmount(e.target.value)}
            placeholder={kind === 'gold' ? 'po' : kind === 'xp' ? 'PX' : 'PG'} aria-label="Cantidad" className={`w-24 ${input}`} />
          <button type="button" onClick={() => signed(1)} className="px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-bold">{SIGNS[kind][0]}</button>
          <button type="button" onClick={() => signed(-1)} className="px-3 py-1 rounded-lg bg-red-800 hover:bg-red-700 text-white font-bold">{SIGNS[kind][1]}</button>
        </div>
      )}

      {kind === 'condition' && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <select value={conditionId} onChange={e => setConditionId(e.target.value)} className={input} aria-label="Estado que pones">
              {DM_CONDITION_IDS.map(id => <option key={id} value={id}>{CONDITIONS[id].icon} {CONDITIONS[id].name}</option>)}
            </select>
            <select value={duration} onChange={e => setDuration(e.target.value)} className={input} aria-label="Cuánto dura">
              <option value="long">hasta un descanso largo</option>
              <option value="permanent">hasta que lo quites</option>
            </select>
            <button type="button" onClick={() => run({ type: 'condition', targets: ids, id: conditionId, action: 'add', duration })} className="px-3 py-1 rounded-lg bg-violet-700 hover:bg-violet-600 text-white font-bold">Poner</button>
          </div>
          {present.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-stone-400">Quitar:</span>
              {present.map(id => (
                <button key={id} type="button" onClick={() => run({ type: 'condition', targets: ids, id, action: 'remove' })} className="px-2 py-0.5 rounded-full border border-stone-600 hover:bg-stone-800">
                  {CONDITIONS[id]?.icon} {CONDITIONS[id]?.name || id} ✕
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {kind === 'giveItem' && (
        <div className="space-y-1.5">
          <select value={itemKey} onChange={e => setItemKey(e.target.value)} className={`w-full ${input}`} aria-label="Objeto del reglamento">
            <option value="">— Un objeto inventado (escribe su nombre) —</option>
            {catalog.map(g => <optgroup key={g.kind} label={g.label}>{g.items.map(i => <option key={i.key} value={i.key}>{i.name}</option>)}</optgroup>)}
          </select>
          {!itemKey && (
            <input value={itemName} onChange={e => setItemName(e.target.value)} maxLength={MAX_ITEM_NAME} placeholder="Llave de la cripta, carta sellada…" aria-label="Nombre del objeto" className={`w-full ${input}`} />
          )}
          <button type="button" onClick={() => run({ type: 'giveItem', targets: ids, key: itemKey || null, name: itemName })} className="px-3 py-1 rounded-lg bg-violet-700 hover:bg-violet-600 text-white font-bold">Dar</button>
        </div>
      )}

      {kind === 'takeItem' && (
        <div className="space-y-1.5">
          <select value={holder?.id || ''} onChange={e => { setOwner(e.target.value); setItemId(''); }} className={`w-full ${input}`} aria-label="De quién">
            {heroes.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
          {items.length ? (
            <select value={itemId} onChange={e => setItemId(e.target.value)} className={`w-full ${input}`} aria-label="Qué objeto">
              <option value="">— Elige un objeto —</option>
              {items.map(i => <option key={i.id} value={i.id}>{i.name}{Number(i.uses) > 1 ? ` (${i.uses})` : ''}</option>)}
            </select>
          ) : <p className="text-stone-500">No lleva nada.</p>}
          <button type="button" disabled={!itemId} onClick={() => run({ type: 'takeItem', targets: [holder.id], itemId })} className="px-3 py-1 rounded-lg bg-red-800 hover:bg-red-700 disabled:opacity-40 text-white font-bold">Quitar</button>
        </div>
      )}

      <label className="flex items-center gap-1.5 text-stone-400 cursor-pointer">
        <input type="checkbox" checked={announce} onChange={e => setAnnounce(e.target.checked)} className="accent-violet-500" />
        Contarlo en la crónica (si no, solo queda en tu registro)
      </label>
      {message && (
        <p className={`flex items-start gap-1 ${message.ok ? 'text-emerald-300' : 'text-red-300'}`} role="status">
          {message.ok && <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />}{message.text}
        </p>
      )}
      <p className="text-stone-500">Las características, la CA, los PG máximos y el nivel no se tocan: son del jugador y de las reglas.</p>
    </div>
  );
}
