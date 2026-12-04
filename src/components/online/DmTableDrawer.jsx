import React, { useEffect, useRef, useState } from 'react';
import { X, Drama, Send, NotebookPen, Lock, Dices, SlidersHorizontal, ScrollText, Zap, Sparkles, ClipboardList, LifeBuoy } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { playerList } from '../../online/room';
import { MAX_WHISPER, MAX_DM_NOTES, MAX_RESCUE_TEXT, DM_RESCUE_DEFAULT } from '../../utils/dmTable';
import DmRequests from './DmRequests';
import DmRollsPanel from './DmRollsPanel';
import DmAdjustPanel from './DmAdjustPanel';
import DmTrapsPanel from './DmTrapsPanel';
import DmAssistantPanel from './DmAssistantPanel';

const NOTES_SAVE_MS = 800;

/**
 * The human DM's table (see utils/dmTable.js): the players' requests, the rolls the
 * DM asks for (and secret ones), changes by hand to the party, whispers to one
 * player, the DM's private log and notes (saved with the campaign, never shared).
 *
 * room: the online room (null while it is closed: notes, rolls and changes still work)
 * table: { notes, whispers, asks, log }; heroes: the party's sheets (with the purse in `gold`)
 * onWhisper(playerId, text) → { ok, error? }; onNotes(text); onAnswer(requestId, accepted)
 * onRescueText(text): the DM's own line when the whole party falls ('' = the neutral one)
 * dmTools: { askRolls, rollAsk, forceAsk, dropAsk, rollSecret, adjust } (see TavernApp)
 * trapTools: { spring, saveEvent, removeEvent } (DmTrapsPanel); fightHeroes: the heroes of an open fight, or null
 * assistant: Duncan as the DM's helper { hasKeys, ask, publish, openKeys } (DmAssistantPanel; phase 4)
 * onOpenPrep(): what the DM prepared for the session (DmPrepModal; phase 4)
 */
export default function DmTableDrawer({
  isOpen, onClose, room, table, onWhisper, onNotes, onAnswer, heroes = [], dmTools, trapTools = null, fightHeroes = null,
  assistant = null, onOpenPrep = null, onRescueText = null
}) {
  useEscapeKey(isOpen, onClose);
  const players = room ? playerList(room).filter(p => !p.isHost) : [];
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const target = players.some(p => p.id === to) ? to : players.find(p => p.connected)?.id || players[0]?.id || '';

  // The notes are saved a moment after the DM stops typing (and when the panel closes)
  const [notes, setNotes] = useState(table.notes);
  const notesRef = useRef(notes);
  const savedRef = useRef(table.notes);
  useEffect(() => {
    notesRef.current = notes;
    if (notes === savedRef.current) return undefined;
    const timer = setTimeout(() => {
      savedRef.current = notes;
      onNotes(notes);
    }, NOTES_SAVE_MS);
    return () => clearTimeout(timer);
  }, [notes, onNotes]);
  useEffect(() => () => {
    if (notesRef.current !== savedRef.current) onNotes(notesRef.current);
    // Only when the panel goes away
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The rescue line, saved like the notes (a moment after the DM stops typing)
  const [rescue, setRescue] = useState(table.rescueText || '');
  const savedRescueRef = useRef(rescue);
  useEffect(() => {
    if (!onRescueText || rescue === savedRescueRef.current) return undefined;
    const timer = setTimeout(() => {
      savedRescueRef.current = rescue;
      onRescueText(rescue);
    }, NOTES_SAVE_MS);
    return () => clearTimeout(timer);
  }, [rescue, onRescueText]);

  if (!isOpen) return null;
  const sent = table.whispers.filter(w => !target || w.to === target).slice(-20).reverse();

  const whisper = e => {
    e.preventDefault();
    const res = onWhisper(target, text);
    if (res?.ok) {
      setText('');
      setError(null);
    } else setError(res?.error || 'No se pudo enviar el susurro.');
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onClick={onClose}>
      <aside className="w-full sm:w-[26rem] h-full bg-[#120f18] border-l border-violet-900/60 shadow-2xl overflow-y-auto" onClick={e => e.stopPropagation()} aria-label="Mesa del DM">
        <div className="sticky top-0 z-10 flex items-center justify-between px-4 py-3 bg-[#14101c] border-b border-violet-950">
          <h3 className="font-cinzel font-bold text-violet-100 flex items-center gap-2"><Drama className="w-4 h-4 text-violet-300" /> Mesa del DM</h3>
          <button onClick={onClose} aria-label="Cerrar" className="p-1.5 rounded-lg text-stone-400 hover:text-stone-200 hover:bg-stone-800"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-4 space-y-5 text-xs text-stone-200">
          {!room && (
            <p className="p-2 rounded-lg bg-sky-950/30 border border-sky-900/50 text-sky-100">
              La sala está cerrada: ábrela («Online») para que entren los jugadores. Tus notas se guardan igual.
            </p>
          )}

          {room?.requests?.length > 0 && (
            <section>
              <h4 className="font-cinzel font-bold text-amber-200 mb-1.5">Peticiones</h4>
              <DmRequests room={room} onAnswer={onAnswer} />
            </section>
          )}

          {onOpenPrep && (
            <button type="button" onClick={onOpenPrep} className="w-full px-3 py-2 rounded-lg border border-violet-700 bg-violet-950/30 text-violet-100 hover:bg-violet-900/40 font-semibold flex items-center gap-2">
              <ClipboardList className="w-4 h-4" /> Preparado para la sesión
              <span className="ml-auto text-[11px] text-violet-300 font-normal">{(table.prepared || []).length} {(table.prepared || []).length === 1 ? 'encuentro' : 'encuentros'} · {(table.events || []).length} {(table.events || []).length === 1 ? 'trampa o evento' : 'trampas y eventos'}</span>
            </button>
          )}

          {/* Duncan, only when the DM asks him (see utils/dmAssistant.js) */}
          {assistant && (
            <section>
              <h4 className="font-cinzel font-bold text-amber-200 mb-1.5 flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5" /> Duncan, tu ayudante</h4>
              <DmAssistantPanel hasKeys={assistant.hasKeys} onAsk={(kind, request, opts) => assistant.ask(kind, request, { ...opts, notes })}
                onPublish={assistant.publish} onOpenKeys={assistant.openKeys}
                onToNotes={text => setNotes(n => (n.trim() ? `${n.trimEnd()}\n\n${text}` : text).slice(0, MAX_DM_NOTES))} />
            </section>
          )}

          {/* Rolls the DM asks for, or rolls in secret (see utils/dmRolls.js) */}
          <section>
            <h4 className="font-cinzel font-bold text-amber-200 mb-1.5 flex items-center gap-1.5"><Dices className="w-3.5 h-3.5" /> Tiradas</h4>
            <DmRollsPanel heroes={heroes} asks={table.asks || []} tools={dmTools} />
          </section>

          {/* Changes by hand: gold, items, XP, HP, conditions (see utils/dmAdjust.js) */}
          <section>
            <h4 className="font-cinzel font-bold text-amber-200 mb-1.5 flex items-center gap-1.5"><SlidersHorizontal className="w-3.5 h-3.5" /> Retoques</h4>
            <DmAdjustPanel heroes={heroes} gold={heroes[0]?.gold || 0} onAdjust={dmTools.adjust} />
          </section>

          {/* Traps and events (see utils/traps.js): the catalog, the campaign's own, or a custom one */}
          {trapTools && (
            <section>
              <h4 className="font-cinzel font-bold text-amber-200 mb-1.5 flex items-center gap-1.5"><Zap className="w-3.5 h-3.5" /> Trampas y eventos</h4>
              <DmTrapsPanel heroes={fightHeroes || heroes} events={table.events || []} tools={trapTools} inFight={Boolean(fightHeroes)} />
            </section>
          )}

          {/* Whispers: only that player reads them (encrypted for them) */}
          <section>
            <h4 className="font-cinzel font-bold text-amber-200 mb-1.5 flex items-center gap-1.5"><Lock className="w-3.5 h-3.5" /> Susurros</h4>
            {players.length === 0 ? (
              <p className="text-stone-500">Aún no hay jugadores en la sala.</p>
            ) : (
              <form onSubmit={whisper} className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-stone-400">
                  Para:
                  <select value={target} onChange={e => setTo(e.target.value)} className="flex-1 bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100">
                    {players.map(p => <option key={p.id} value={p.id}>{p.name}{p.connected ? '' : ' (sin conexión: lo leerá al volver)'}</option>)}
                  </select>
                </label>
                <textarea value={text} onChange={e => setText(e.target.value)} maxLength={MAX_WHISPER} rows={3}
                  placeholder="Solo lo leerá ese jugador…" aria-label="Texto del susurro"
                  className="w-full bg-[#1a1523] border border-stone-700 focus:border-violet-500 rounded-lg px-2 py-1.5 text-xs text-stone-100 focus:outline-none resize-y" />
                {error && <p className="text-red-300">{error}</p>}
                <button type="submit" disabled={!text.trim() || !target} className="px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-600 disabled:opacity-40 text-white font-bold flex items-center gap-1.5">
                  <Send className="w-3.5 h-3.5" /> Susurrar
                </button>
              </form>
            )}
            {sent.length > 0 && (
              <ul className="mt-2 space-y-1 max-h-48 overflow-y-auto">
                {sent.map(w => (
                  <li key={w.id} className="px-2 py-1 rounded bg-black/30 border border-stone-800">
                    <span className="text-violet-300">→ {w.toName || 'jugador'}:</span> <span className="text-stone-300 whitespace-pre-line">{w.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* The DM's private log: secret rolls and changes by hand */}
          {table.log?.length > 0 && (
            <section>
              <h4 className="font-cinzel font-bold text-amber-200 mb-1.5 flex items-center gap-1.5"><ScrollText className="w-3.5 h-3.5" /> Tu registro</h4>
              <ul className="space-y-1 max-h-48 overflow-y-auto" aria-label="Registro privado del DM">
                {table.log.slice(-30).reverse().map(e => (
                  <li key={e.id} className="px-2 py-1 rounded bg-black/30 border border-stone-800 text-stone-300">{e.text}</li>
                ))}
              </ul>
            </section>
          )}

          {/* What the players read when the whole party falls in a fight (never names Duncan) */}
          {onRescueText && (
            <section>
              <h4 className="font-cinzel font-bold text-amber-200 mb-1.5 flex items-center gap-1.5"><LifeBuoy className="w-3.5 h-3.5" /> Si cae todo el grupo</h4>
              <p className="text-stone-400 mb-1">Se despiertan en la taberna con la mitad de sus PG y la mitad de la bolsa. Escribe cómo lo cuentas: <code>{'{quien}'}</code> es quien cae y <code>{'{lugar}'}</code>, dónde despierta. El juego añade los PG y el oro.</p>
              <textarea value={rescue} onChange={e => setRescue(e.target.value)}
                onBlur={() => { if (rescue !== savedRescueRef.current) { savedRescueRef.current = rescue; onRescueText(rescue); } }}
                maxLength={MAX_RESCUE_TEXT} rows={3} aria-label="Texto del rescate"
                placeholder={DM_RESCUE_DEFAULT}
                className="w-full bg-[#1a1523] border border-stone-700 focus:border-violet-500 rounded-lg px-2 py-1.5 text-xs text-stone-100 focus:outline-none resize-y" />
              {rescue.trim() && (
                <button type="button" onClick={() => setRescue('')} className="mt-1 px-2 py-1 rounded border border-stone-700 text-stone-300 hover:bg-stone-800">Volver al texto neutro</button>
              )}
            </section>
          )}

          {/* Private notes, saved with the campaign */}
          <section>
            <h4 className="font-cinzel font-bold text-amber-200 mb-1.5 flex items-center gap-1.5"><NotebookPen className="w-3.5 h-3.5" /> Notas del DM</h4>
            <textarea value={notes} onChange={e => setNotes(e.target.value)} onBlur={() => { if (notes !== savedRef.current) { savedRef.current = notes; onNotes(notes); } }}
              maxLength={MAX_DM_NOTES} rows={12} aria-label="Notas privadas del DM"
              placeholder="Planes, secretos, nombres de PNJ… Solo las ves tú y se guardan con la partida."
              className="w-full bg-[#1a1523] border border-stone-700 focus:border-violet-500 rounded-lg px-2 py-1.5 text-xs text-stone-100 focus:outline-none resize-y font-mono" />
          </section>
        </div>
      </aside>
    </div>
  );
}
