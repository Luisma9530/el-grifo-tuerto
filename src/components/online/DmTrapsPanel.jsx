import React, { useState } from 'react';
import { Zap } from 'lucide-react';
import TrapPicker from './TrapPicker';
import { HeroPicker } from './DmRollsPanel';

/**
 * A human DM springs a trap or an event on one or more characters (see
 * utils/traps.js and dmCombat.js): each rolls their save with their sheet and
 * the game applies the damage and the condition. In a fight, only the heroes in it.
 * tools: { spring(trap, ids) → { ok, error? }, saveEvent(trap), removeEvent(id) }
 */
export default function DmTrapsPanel({ heroes, events, tools, inFight = false }) {
  const [trap, setTrap] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [message, setMessage] = useState(null);
  const ids = chosen.filter(id => heroes.some(h => h.id === id));

  const spring = () => {
    const res = tools.spring(trap, ids);
    setMessage(res?.ok ? '¡Hecho! El resultado está en la crónica.' : res?.error || 'No se pudo.');
  };

  return (
    <div className="space-y-2">
      {inFight && <p className="text-[11px] text-violet-200">Hay un combate abierto: le pasa a quien esté luchando y sale en el registro del combate. Para una trampa oculta en una casilla, usa el panel del DM bajo el tablero.</p>}
      <TrapPicker value={trap} onChange={t => { setTrap(t); setMessage(null); }} events={events} onSaveEvent={tools.saveEvent} onRemoveEvent={tools.removeEvent} />
      {trap && (
        <>
          <HeroPicker heroes={heroes} chosen={ids} onChange={setChosen} label="A quién le pasa" />
          <button type="button" onClick={spring} disabled={!ids.length} className="px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-600 disabled:opacity-40 text-white font-bold flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5" /> Lanzar {trap.kind === 'event' ? 'el evento' : 'la trampa'}
          </button>
        </>
      )}
      {message && <p className="text-violet-200" role="status">{message}</p>}
    </div>
  );
}
