import React from 'react';
import { MapPin, Check, X } from 'lucide-react';
import { describeRequest } from '../../online/dmRoom';

/**
 * What the players asked a human DM (see dmRoom.js), each with «Aceptar» / «Rechazar».
 * Shown above the chronicle of the DM so no request goes unseen, and in the DM's table.
 */
export default function DmRequests({ room, onAnswer, className = '' }) {
  const requests = room?.requests || [];
  if (!requests.length) return null;
  return (
    <ul className={`space-y-1.5 ${className}`} aria-label="Peticiones de los jugadores" role="status">
      {requests.map(r => (
        <li key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl bg-violet-950/40 border border-violet-700/60 text-xs text-violet-100">
          <MapPin className="w-3.5 h-3.5 text-violet-300 shrink-0" aria-hidden="true" />
          <span className="flex-1 min-w-[10rem]">{describeRequest(room, r)}</span>
          <button type="button" onClick={() => onAnswer(r.id, true)} className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-stone-950 font-bold flex items-center gap-1">
            <Check className="w-3 h-3" /> Aceptar
          </button>
          <button type="button" onClick={() => onAnswer(r.id, false)} className="px-2.5 py-1 rounded-lg border border-stone-600 text-stone-200 hover:bg-stone-800 flex items-center gap-1">
            <X className="w-3 h-3" /> Rechazar
          </button>
        </li>
      ))}
    </ul>
  );
}
