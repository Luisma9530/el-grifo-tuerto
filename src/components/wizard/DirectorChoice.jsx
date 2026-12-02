import React from 'react';
import { X } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';

/** Who directs a new campaign: Duncan (the AI) or the player as a human DM (see utils/dmTable.js). */
const DIRECTORS = [
  {
    id: 'duncan',
    icon: '🧔‍♂️',
    title: 'Duncan (la IA)',
    text: 'Creas tu personaje (o tu grupo) y Duncan narra. Puedes jugar solo o abrir una sala para tus amigos.'
  },
  {
    id: 'dm',
    icon: '🎭',
    title: 'DM humano: dirijo yo',
    text: 'No creas ningún personaje: abres una sala online y diriges tú. Cada jugador crea el suyo al entrar. Duncan queda apagado.'
  }
];

/**
 * The first step of a new campaign, before any character is made.
 * onChoose('duncan' | 'dm'); dmUnavailable: why a human DM can't be chosen here (no online rooms), if so
 */
export default function DirectorChoice({ world, onChoose, onCancel, dmUnavailable = null }) {
  useEscapeKey(true, onCancel);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-labelledby="director-title">
      <div className="max-w-lg w-full rounded-2xl bg-[#141019] border border-amber-900/60 shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 py-4 bg-gradient-to-r from-amber-950/60 to-transparent border-b border-amber-950/60">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-wider text-amber-500">Nueva partida · {world?.name}</p>
            <h2 id="director-title" className="font-cinzel text-xl font-bold text-amber-100">¿Quién dirige la partida?</h2>
          </div>
          <button type="button" onClick={onCancel} aria-label="Cancelar la nueva partida" className="p-1.5 rounded-lg text-stone-400 hover:text-stone-200 hover:bg-stone-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 grid gap-3">
          {DIRECTORS.map(d => {
            const blocked = d.id === 'dm' ? dmUnavailable : null;
            return (
              <button
                key={d.id}
                type="button"
                disabled={Boolean(blocked)}
                onClick={() => onChoose(d.id)}
                className={`text-left p-4 rounded-xl border transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${d.id === 'dm' ? 'bg-violet-950/30 border-violet-800/60 hover:border-violet-500' : 'bg-[#17131f] border-stone-800 hover:border-amber-600'}`}
              >
                <span className="flex items-center gap-2 text-base font-bold text-stone-100"><span aria-hidden="true">{d.icon}</span> {d.title}</span>
                <span className="block mt-1 text-xs text-stone-400">{blocked || d.text}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
