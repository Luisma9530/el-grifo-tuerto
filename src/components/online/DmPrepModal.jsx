import React, { useState } from 'react';
import { X, ClipboardList, Swords, Pencil, Trash2, Plus, Zap, BookMarked } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import TrapPicker from './TrapPicker';
import { describePrepared } from '../../utils/dmPrep';
import { describeTrap } from '../../utils/traps';
import { getMonster } from '../../utils/bestiary';
import { describeCustomBoard } from '../../utils/customBoard';
import { zoneNotes } from '../../utils/customZones';
import { useLibrary } from '../../library/useLibrary';
import { LibraryList } from '../library/LibraryModal';

const button = 'px-2 py-1 rounded-lg border text-[11px] font-semibold disabled:opacity-40 flex items-center gap-1';
const monsterName = id => getMonster(id)?.name || id;

/**
 * What a human DM prepared for the session (see utils/dmPrep.js): fights saved
 * with the campaign, launched with one click (the setup opens already filled in),
 * and the campaign's own traps and events (traps.js), sprung on the whole party
 * in one click (or on some of them from the DM's table).
 *
 * prepared: dmTable.prepared; events: dmTable.events; heroes: who a trap would hit now (the fight's, in one)
 * tools: { launch(prep), edit(prep), create(), remove(id), spring(trap, ids) → { ok, error? }, saveEvent(trap) → { ok, error? }, removeEvent(id) }
 * canLaunch: no fight open and someone in the party; standIn: { count, level, onChange } for preparing without a party
 *
 * The account's Library (zones and boards, utils/customZones.js and customBoard.js):
 * boards: the campaign's copies of custom boards; zones: the custom zones of the world (nodes);
 * libraryTools: { addZone(zone, { libraryId, board, boardLibraryId, known }) → { ok, text?, error? },
 *   copyBoard(board, libraryId) → { ok, error? }, launchBoard(board), removeBoard(id),
 *   removeZone(nodeId) → { ok, text?, error? } (only while nobody of the party is there) }
 */
export default function DmPrepModal({ prepared, events, heroes, tools, canLaunch, launchNote = null, standIn = null, onClose, boards = [], zones = [], libraryTools = null }) {
  useEscapeKey(true, onClose);
  const [tab, setTab] = useState('fights');
  const [known, setKnown] = useState(false);
  const zoneLibrary = useLibrary({ kind: 'zone', enabled: tab === 'library' });
  const boardLibrary = useLibrary({ kind: 'board', enabled: tab === 'library' });
  const addZone = async row => {
    setMessage(null);
    const read = await zoneLibrary.load(row);
    if (!read?.ok) return;
    const zone = read.value;
    let board = null;
    let lost = false;
    if (zone.board) {
      const b = await boardLibrary.load({ id: zone.board.libraryId });
      if (b?.ok) board = b.value; else { lost = true; boardLibrary.clearError(); }
    }
    const res = libraryTools.addZone(zone, { libraryId: row.id, board, boardLibraryId: zone.board?.libraryId || null, known });
    setMessage(res.ok
      ? { ok: true, text: `${res.text}${lost ? ' Su tablero ya no está en tu Biblioteca: se ha añadido sin él.' : ''}` }
      : { ok: false, text: res.error });
  };
  const copyBoard = async row => {
    setMessage(null);
    const read = await boardLibrary.load(row);
    if (!read?.ok) return;
    const res = libraryTools.copyBoard(read.value, row.id);
    setMessage(res.ok ? { ok: true, text: `«${read.value.name}» ya está entre los tableros de la campaña (pestaña Encuentros).` } : { ok: false, text: res.error });
  };
  const zonesInWorld = zones.map(n => n.zone?.libraryId).filter(Boolean);
  const [trap, setTrap] = useState(null);
  const [message, setMessage] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const say = res => setMessage(res?.ok ? { ok: true, text: '¡Hecho! El resultado está en la crónica.' } : { ok: false, text: res?.error || 'No se pudo.' });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md" onClick={onClose}>
      <div className="w-full max-w-xl max-h-[92vh] flex flex-col rounded-2xl bg-[#131018] border-2 border-violet-900/60 shadow-2xl text-xs text-stone-200" onClick={e => e.stopPropagation()}
        role="dialog" aria-modal="true" aria-labelledby="dm-prep-title">
        <header className="p-4 border-b border-violet-950/60 flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-widest text-violet-300/80">Solo lo ves tú · se guarda con la campaña</p>
            <h2 id="dm-prep-title" className="font-cinzel text-lg font-bold text-stone-100 flex items-center gap-2"><ClipboardList className="w-4 h-4 text-violet-300" /> Preparado para la sesión</h2>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800" aria-label="Cerrar"><X className="w-5 h-5" /></button>
        </header>
        <div className="px-4 pt-3 flex gap-1" role="tablist">
          {[['fights', `Encuentros (${prepared.length + boards.length})`], ['traps', `Trampas y eventos (${events.length})`], ...(libraryTools ? [['library', 'Biblioteca']] : [])].map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { setTab(id); setMessage(null); }}
              className={`flex-1 px-2 py-1.5 rounded-lg border ${tab === id ? 'bg-violet-500/20 border-violet-400 text-violet-100' : 'border-stone-700 text-stone-400'}`}>{label}</button>
          ))}
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
          {tab === 'fights' ? (
            <>
              {!canLaunch && launchNote && <p className="p-2 rounded-lg bg-sky-950/30 border border-sky-900/50 text-sky-100">{launchNote}</p>}
              {prepared.length === 0 && <p className="text-stone-400">Aún no tienes encuentros preparados. Prepara uno: criaturas (con élites), tablero, dónde está cada una, trampas ocultas y cuáles llevas tú. Durante la partida lo lanzas con un clic.</p>}
              <ul className="space-y-1.5" aria-label="Encuentros preparados">
                {prepared.map(p => (
                  <li key={p.id} className="p-2 rounded-lg border border-stone-800 bg-black/20 space-y-1">
                    <p className="font-semibold text-stone-100">{p.name}</p>
                    <p className="text-[11px] text-stone-400">{describePrepared(p, monsterName)}</p>
                    {p.note && <p className="text-[11px] text-violet-200 italic">{p.note}</p>}
                    <div className="flex flex-wrap gap-1">
                      <button type="button" disabled={!canLaunch} onClick={() => tools.launch(p)} className={`${button} bg-red-800 border-red-600 text-white`} title="Abre el montaje ya relleno: retoca y empieza">
                        <Swords className="w-3 h-3" /> Lanzar
                      </button>
                      <button type="button" onClick={() => tools.edit(p)} className={`${button} border-violet-700 text-violet-100`}><Pencil className="w-3 h-3" /> Editar</button>
                      {confirming === p.id ? (
                        <>
                          <button type="button" onClick={() => { tools.remove(p.id); setConfirming(null); }} className={`${button} border-red-700 text-red-200 ml-auto`}>Sí, borrarlo</button>
                          <button type="button" onClick={() => setConfirming(null)} className={`${button} border-stone-700 text-stone-300`}>No</button>
                        </>
                      ) : (
                        <button type="button" onClick={() => setConfirming(p.id)} className={`${button} border-stone-700 text-stone-400 ml-auto`} aria-label={`Borrar ${p.name}`}><Trash2 className="w-3 h-3" /></button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {boards.length > 0 && (
                <>
                  <p className="font-semibold text-stone-300 pt-1">Tableros de la campaña <span className="font-normal text-stone-500">(copias de tu Biblioteca)</span></p>
                  <ul className="space-y-1.5" aria-label="Tableros de la campaña">
                    {boards.map(b => (
                      <li key={b.id} className="p-2 rounded-lg border border-stone-800 bg-black/20 space-y-1">
                        <p className="font-semibold text-stone-100">🗺️ {b.name}</p>
                        <p className="text-[11px] text-stone-400">{describeCustomBoard(b, monsterName)}</p>
                        {b.note && <p className="text-[11px] text-violet-200 italic">{b.note}</p>}
                        <div className="flex flex-wrap gap-1">
                          <button type="button" disabled={!canLaunch} onClick={() => libraryTools?.launchBoard(b)} className={`${button} bg-red-800 border-red-600 text-white`} title={b.groups.length ? 'Abre el montaje con sus criaturas: retoca y empieza' : 'Elige las criaturas y colócalas en este tablero'}>
                            <Swords className="w-3 h-3" /> Lanzar
                          </button>
                          {confirming === b.id ? (
                            <>
                              <button type="button" onClick={() => { libraryTools?.removeBoard(b.id); setConfirming(null); }} className={`${button} border-red-700 text-red-200 ml-auto`}>Sí, quitarlo</button>
                              <button type="button" onClick={() => setConfirming(null)} className={`${button} border-stone-700 text-stone-300`}>No</button>
                            </>
                          ) : (
                            <button type="button" onClick={() => setConfirming(b.id)} className={`${button} border-stone-700 text-stone-400 ml-auto`} aria-label={`Quitar ${b.name} de la campaña`}><Trash2 className="w-3 h-3" /></button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <div className="space-y-1.5">
                {standIn && (
                  <p className="flex flex-wrap items-center gap-1.5 text-stone-300">
                    Aún no hay personajes: prepáralo para
                    <select value={standIn.count} onChange={e => standIn.onChange({ count: Number(e.target.value), level: standIn.level })} aria-label="Cuántos héroes" className="bg-[#1a1523] border border-stone-700 rounded px-1 py-0.5">
                      {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n}</option>)}
                    </select>
                    {standIn.count === 1 ? 'héroe' : 'héroes'} de nivel
                    <input type="number" min={1} max={20} value={standIn.level} onChange={e => standIn.onChange({ count: standIn.count, level: Number(e.target.value) || 1 })} aria-label="Nivel" className="w-12 bg-[#1a1523] border border-stone-700 rounded px-1 py-0.5" />
                  </p>
                )}
                <button type="button" onClick={tools.create} className="px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-600 text-white font-bold flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5" /> Preparar un encuentro
                </button>
              </div>
            </>
          ) : tab === 'library' ? (
            <>
              <p className="text-stone-400">Zonas y tableros de tu Biblioteca (en tu cuenta). Lo que añades a la campaña es una copia: si luego cambias tu Biblioteca, la campaña no cambia.</p>
              <div className="space-y-1.5">
                <p className="font-semibold text-stone-300 flex items-center gap-1.5"><BookMarked className="w-3.5 h-3.5 text-violet-300" /> Añadir zonas al mundo</p>
                <label className="flex items-center gap-1.5 text-stone-300">
                  <input type="checkbox" checked={known} onChange={e => setKnown(e.target.checked)} className="accent-violet-500" />
                  Los jugadores ya la conocen (si no, aparece como lugar desconocido y la descubren al llegar o cuando la nombres)
                </label>
                <LibraryList library={zoneLibrary} kind="zone" onUse={addZone} useLabel="Añadir al mundo" disabledIds={zonesInWorld} />
              </div>
              {zones.length > 0 && (
                <div className="space-y-1">
                  <p className="font-semibold text-stone-300">Zonas propias en este mundo</p>
                  <ul className="space-y-1">
                    {zones.map(n => (
                      <li key={n.id} className="p-1.5 rounded border border-stone-800 bg-black/20 flex items-start gap-1.5">
                        <span className="flex-1 min-w-0">
                          <span className="text-stone-100 font-semibold">{n.name}</span>
                          <span className="block text-[11px] text-stone-400">{zoneNotes(n)}{n.zone.boardId && boards.some(b => b.id === n.zone.boardId) ? ` · tablero: ${boards.find(b => b.id === n.zone.boardId).name}` : ''}</span>
                        </span>
                        {confirming === n.id ? (
                          <>
                            <button type="button" onClick={() => { const res = libraryTools.removeZone(n.id); setConfirming(null); setMessage({ ok: res.ok, text: res.ok ? res.text : res.error }); }} className={`${button} border-red-700 text-red-200`}>Sí, quitarla</button>
                            <button type="button" onClick={() => setConfirming(null)} className={`${button} border-stone-700 text-stone-300`}>No</button>
                          </>
                        ) : (
                          <button type="button" onClick={() => setConfirming(n.id)} className={`${button} border-stone-700 text-stone-400`} title="Quitarla del mapa (su tablero se queda en la campaña)" aria-label={`Quitar ${n.name} del mundo`}><Trash2 className="w-3 h-3" /></button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="space-y-1.5 pt-1">
                <p className="font-semibold text-stone-300">Copiar tableros a la campaña</p>
                <LibraryList library={boardLibrary} kind="board" onUse={copyBoard} useLabel="Copiar" />
              </div>
            </>
          ) : (
            <>
              <p className="text-stone-400">Tus trampas y eventos de la campaña: guarda aquí los del catálogo cambiados o los tuyos. «A todos» los lanza sobre {heroes.length ? 'el grupo' : 'el grupo (cuando haya personajes)'}; para elegir a quién, usa la Mesa del DM.</p>
              <ul className="space-y-1" aria-label="Trampas y eventos preparados">
                {events.map(t => (
                  <li key={t.id} className="flex items-center gap-1 p-1.5 rounded border border-stone-800 bg-black/20">
                    <span className="flex-1 min-w-0">
                      <span className="text-stone-100 font-semibold">{t.kind === 'event' ? '🌩️' : '⚙️'} {t.name}</span>
                      <span className="block text-[10px] text-stone-400 truncate">{describeTrap(t)}</span>
                    </span>
                    <button type="button" disabled={!heroes.length} onClick={() => say(tools.spring(t, heroes.map(h => h.id)))} className={`${button} bg-violet-700 border-violet-500 text-white`}>
                      <Zap className="w-3 h-3" /> A todos
                    </button>
                    <button type="button" onClick={() => tools.removeEvent(t.id)} className={`${button} border-stone-700 text-stone-500`} aria-label={`Borrar ${t.name}`}><Trash2 className="w-3 h-3" /></button>
                  </li>
                ))}
              </ul>
              <div className="pt-1">
                <p className="font-semibold text-stone-300 mb-1">Preparar otra</p>
                <TrapPicker value={trap} onChange={t => { setTrap(t); setMessage(null); }} events={events} onSaveEvent={t => { const res = tools.saveEvent(t); if (res?.ok) setTrap(null); return res; }} />
              </div>
            </>
          )}
          {message && <p className={message.ok ? 'text-violet-200' : 'text-red-300'} role="status">{message.text}</p>}
        </div>
      </div>
    </div>
  );
}
