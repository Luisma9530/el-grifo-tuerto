import React, { useState } from 'react';
import { Dices } from 'lucide-react';

/**
 * The rolls a human DM asked this player's characters for (see utils/dmRolls.js),
 * each with «Tirar»: the host rolls it with the sheet and the line reaches the chronicle.
 * asks: [{ id, characterId, label, dc, mode }] (already only this player's); nameOf(characterId)
 */
export default function DmAsksBanner({ asks, nameOf, onRoll, className = '' }) {
  // (a roll just sent waits for the host: no second tap meanwhile)
  const [sent, setSent] = useState([]);
  if (!asks.length) return null;
  return (
    <ul className={`space-y-1.5 ${className}`} aria-label="Tiradas que te pide el DM" role="status">
      {asks.map(a => (
        <li key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl bg-violet-950/40 border border-violet-700/60 text-xs text-violet-100">
          <Dices className="w-3.5 h-3.5 text-violet-300 shrink-0" aria-hidden="true" />
          <span className="flex-1 min-w-[10rem]">
            El DM pide a <strong>{nameOf(a.characterId)}</strong> una tirada de <strong>{a.label}</strong>
            {a.mode === 'advantage' ? ' con ventaja' : a.mode === 'disadvantage' ? ' con desventaja' : ''} (CD {a.dc}).
          </span>
          <button type="button" disabled={sent.includes(a.id)} onClick={() => { setSent(s => [...s, a.id]); onRoll(a); }}
            className="px-3 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-bold flex items-center gap-1">
            <Dices className="w-3 h-3" /> {sent.includes(a.id) ? 'Tirando…' : 'Tirar'}
          </button>
        </li>
      ))}
    </ul>
  );
}
