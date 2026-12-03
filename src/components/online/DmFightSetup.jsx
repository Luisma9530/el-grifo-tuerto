import React, { useState } from 'react';
import { X, Shuffle, Swords, Undo2, Wand2, Map as MapIcon, Save } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import EncounterBuilder from '../game/EncounterBuilder';
import BattleMap from '../game/BattleMap';
import TrapPicker from './TrapPicker';
import { TERRAINS, positionOf, tokenAt } from '../../utils/battlemap';
import { placeTrap, removeTrap } from '../../utils/encounter';
import { draftFight, unplacedEnemies, placeInDraft, unplaceInDraft, autoPlace, toggleDraftControl } from '../../utils/dmCombat';
import { draftFromPrepared, preparedGroups } from '../../utils/dmPrepLaunch';
import { MAX_PREPARED_NAME, MAX_PREPARED_NOTE } from '../../utils/dmPrep';

const newSeed = () => Math.floor(Math.random() * 4294967296);

/**
 * A human DM sets up a fight (see utils/dmCombat.js): the creatures from the
 * bestiary (EncounterBuilder), then the board: the DM places each creature on a
 * free square (or «Colocar solos»), marks which ones they will play, may hide
 * traps and starts it. Nothing reaches the players until it starts.
 * onStart({ draft, groups }); rollDie(sides): the dice of the initiative
 *
 * Prepared fights (phase 4, utils/dmPrep.js): `prepared` opens it already filled in
 * (creatures, board, places, traps, the ones the DM plays) to touch up and start;
 * `mode: 'prepare'` saves it for later instead (onSavePrepared({ draft, groups, id, name, note }) → { ok, error? }),
 * with stand-in heroes when nobody has a character yet.
 */
export default function DmFightSetup({
  heroes, world, terrain: placeTerrain = 'open', events = [], onSaveEvent = null, rollDie, onStart, onClose,
  prepared = null, mode = 'play', onSavePrepared = null
}) {
  useEscapeKey(true, onClose);
  const preparing = mode === 'prepare';
  // A prepared fight comes back as a draft (once, when it opens)
  const [launch] = useState(() => (prepared ? draftFromPrepared(prepared, heroes, rollDie, newSeed()) : null));
  const [groups, setGroups] = useState(() => (launch?.draft ? launch.groups : prepared ? preparedGroups(prepared) : null));
  const [terrain, setTerrain] = useState(prepared?.terrain || placeTerrain);
  const [draft, setDraft] = useState(() => launch?.draft || null);
  const [selected, setSelected] = useState(null);
  const [tool, setTool] = useState('creature'); // 'creature' | 'trap'
  const [trap, setTrap] = useState(null);
  const [error, setError] = useState(launch?.missing ? `${launch.missing === 1 ? 'Una criatura o trampa no ha podido volver a su sitio' : `${launch.missing} criaturas o trampas no han podido volver a su sitio`} (lo ocupa un héroe o ya no está en el bestiario): colócalas tú o deja que lo haga el juego.` : null);
  const [name, setName] = useState(prepared?.name || '');
  const [note, setNote] = useState(prepared?.note || '');
  const [saved, setSaved] = useState(null);

  const make = (list, place = terrain, seed = newSeed()) => {
    const fresh = draftFight(list, heroes, { terrain: place, seed }, rollDie);
    setDraft(fresh);
    setSelected(unplacedEnemies(fresh)[0]?.uid || null);
    setError(null);
  };

  if (!groups || !draft) {
    return (
      <EncounterBuilder
        character={heroes[0]}
        party={heroes}
        world={world}
        allowElite
        startLabel="Colocar en el tablero"
        note={preparing
          ? `Preparas un encuentro para más adelante${heroes.some(h => h.placeholder) ? ` (para ${heroes.length} héroes de nivel ${heroes[0].level}: aún no hay personajes)` : ''}: elige las criaturas y luego colócalas.`
          : 'Elige las criaturas: luego las colocas en el tablero. Los jugadores no ven nada hasta que empiece el combate.'}
        initialGroups={groups}
        onStart={list => { setGroups(list); make(list); }}
        onClose={onClose}
      />
    );
  }

  const unplaced = unplacedEnemies(draft);
  const nameOf = uid => heroes.find(h => h.id === uid)?.name || draft.enemies.find(e => e.uid === uid)?.name || '';
  const onCell = cell => {
    setError(null);
    if (tool === 'trap') {
      const there = (draft.traps || []).find(t => t.x === cell.x && t.y === cell.y);
      if (there) { setDraft(removeTrap(draft, there.id)); return; }
      if (!trap) { setError('Elige primero la trampa.'); return; }
      const res = placeTrap(draft, cell, trap);
      if (res.ok) setDraft(res.encounter); else setError(res.error);
      return;
    }
    const uid = tokenAt(draft.map, cell);
    if (uid && draft.map.tokens[uid].side === 'enemy' && uid !== selected) { setSelected(uid); return; }
    if (!selected) { setError('Elige una criatura de la lista (o pulsa una del tablero).'); return; }
    const res = placeInDraft(draft, selected, cell);
    if (!res.ok) { setError(res.error); return; }
    setDraft(res.draft);
    // Next: the first one still off the board
    setSelected(unplacedEnemies(res.draft)[0]?.uid || null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md" onClick={onClose}>
      <div className="w-full max-w-4xl max-h-[94vh] flex flex-col rounded-2xl bg-[#131018] border-2 border-violet-900/60 shadow-2xl" onClick={e => e.stopPropagation()}
        role="dialog" aria-modal="true" aria-labelledby="dm-setup-title">
        <header className="p-4 border-b border-violet-950/60 flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-widest text-violet-300/80">{preparing ? 'Preparar encuentro · se guarda con la campaña' : prepared ? `Encuentro preparado · ${prepared.name}` : 'Montar combate · solo lo ves tú'}</p>
            <h2 id="dm-setup-title" className="font-cinzel text-lg font-bold text-stone-100">Coloca a las criaturas</h2>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800" aria-label="Cerrar"><X className="w-5 h-5" /></button>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto p-4 grid gap-4 md:grid-cols-[1fr_17rem] text-xs text-stone-200">
          <div className="space-y-2">
            <BattleMap encounter={draft} heroes={heroes} choices={null} turnUid={null} targetUid={null} onSelectTarget={null} onMove={null}
              nameOf={nameOf} editor={{ onCell, selected: tool === 'creature' ? selected : null }} />
            <p className="text-[11px] text-stone-400 text-center">
              {tool === 'trap'
                ? (trap ? `Pulsa una casilla libre para esconder «${trap.name}» (otra vez en la trampa: la quitas).` : 'Elige una trampa a la derecha.')
                : selected ? `Pulsa una casilla libre para poner a ${nameOf(selected)}.` : unplaced.length ? 'Elige una criatura.' : 'Todas colocadas: pulsa una para moverla.'}
            </p>
            {error && <p className="text-red-300 text-center" role="alert">{error}</p>}
          </div>
          <div className="space-y-3">
            <div className="flex gap-1" role="radiogroup" aria-label="Qué colocas">
              {[['creature', 'Criaturas'], ['trap', 'Trampas ocultas']].map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={tool === id} onClick={() => { setTool(id); setError(null); }}
                  className={`flex-1 px-2 py-1 rounded-lg border ${tool === id ? 'bg-violet-500/20 border-violet-400 text-violet-100' : 'border-stone-700 text-stone-400'}`}>{label}</button>
              ))}
            </div>
            {tool === 'creature' ? (
              <ul className="space-y-1" aria-label="Criaturas del combate">
                {draft.enemies.map(e => {
                  const at = positionOf(draft.map, e.uid);
                  const mine = (draft.dmControlled || []).includes(e.uid);
                  return (
                    <li key={e.uid} className={`p-1.5 rounded border ${selected === e.uid ? 'border-violet-400 bg-violet-950/30' : 'border-stone-800 bg-black/20'}`}>
                      <div className="flex items-center justify-between gap-1">
                        <button type="button" onClick={() => setSelected(e.uid)} className="text-left font-semibold text-stone-100 hover:text-violet-200 truncate">{e.name}</button>
                        <span className={`text-[10px] ${at ? 'text-emerald-300' : 'text-amber-300'}`}>{at ? 'en el tablero' : 'sin colocar'}</span>
                      </div>
                      <div className="flex items-center justify-between gap-1 mt-0.5 text-[11px]">
                        <label className="flex items-center gap-1 cursor-pointer" title="Sus turnos los juegas tú; si no, la IA">
                          <input type="checkbox" checked={mine} onChange={() => setDraft(toggleDraftControl(draft, e.uid))} className="accent-violet-500" /> lo llevo yo
                        </label>
                        {at && <button type="button" onClick={() => setDraft(unplaceInDraft(draft, e.uid))} className="text-stone-400 hover:text-stone-200">quitar del tablero</button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <TrapPicker value={trap} onChange={setTrap} events={events} onSaveEvent={onSaveEvent} />
            )}
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => { setDraft(autoPlace(draft, { all: true })); setSelected(null); }} className="px-2 py-1 rounded-lg border border-violet-700 text-violet-100 hover:bg-violet-950/40 flex items-center gap-1">
                <Wand2 className="w-3.5 h-3.5" /> Colocar solos
              </button>
              <button type="button" onClick={() => make(groups, terrain)} className="px-2 py-1 rounded-lg border border-stone-700 text-stone-300 hover:bg-stone-800 flex items-center gap-1" title="Otro tablero del mismo terreno (se vuelve a colocar todo)">
                <Shuffle className="w-3.5 h-3.5" /> Otro tablero
              </button>
              <button type="button" onClick={() => setDraft(null)} className="px-2 py-1 rounded-lg border border-stone-700 text-stone-300 hover:bg-stone-800 flex items-center gap-1">
                <Undo2 className="w-3.5 h-3.5" /> Cambiar criaturas
              </button>
            </div>
            <label className="flex items-center gap-1.5"><MapIcon className="w-3.5 h-3.5 text-stone-400" /> Terreno
              <select value={terrain} onChange={e => { setTerrain(e.target.value); make(groups, e.target.value); }} className="flex-1 bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100">
                {Object.entries(TERRAINS).map(([id, t]) => <option key={id} value={id}>{t.name}</option>)}
              </select>
            </label>
            {preparing ? (
              <div className="space-y-1.5 p-2 rounded-lg border border-violet-900/60 bg-violet-950/20">
                <input value={name} onChange={e => { setName(e.target.value); setSaved(null); }} maxLength={MAX_PREPARED_NAME} placeholder="Nombre (p. ej. Emboscada en el puente)" aria-label="Nombre del encuentro"
                  className="w-full bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100" />
                <textarea value={note} onChange={e => { setNote(e.target.value); setSaved(null); }} maxLength={MAX_PREPARED_NOTE} rows={2} placeholder="Nota para ti: cuándo o dónde usarlo…" aria-label="Nota del encuentro"
                  className="w-full bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100 resize-y" />
                <button type="button" onClick={() => {
                  const res = onSavePrepared?.({ draft, groups, id: prepared?.id || null, name, note });
                  if (res?.ok) onClose(); else setError(res?.error || 'No se pudo guardar.');
                }}
                  className="w-full px-3 py-2 rounded-xl bg-violet-700 hover:bg-violet-600 text-white font-cinzel font-bold flex items-center justify-center gap-1.5">
                  <Save className="w-4 h-4" /> Guardar encuentro
                </button>
                <p className="text-[11px] text-stone-400">Los héroes no se guardan: al lanzarlo, el grupo de ese momento ocupa su lado del tablero.</p>
              </div>
            ) : (
              <>
                <button type="button" onClick={() => onStart({ draft, groups })}
                  className="w-full px-3 py-2 rounded-xl bg-red-700 hover:bg-red-600 text-white font-cinzel font-bold flex items-center justify-center gap-1.5">
                  <Swords className="w-4 h-4" /> ¡Empezar combate!
                </button>
                {onSavePrepared && (
                  <div className="flex items-center gap-1">
                    <input value={name} onChange={e => { setName(e.target.value); setSaved(null); }} maxLength={MAX_PREPARED_NAME} placeholder="Nombre para guardarlo" aria-label="Nombre para guardar el encuentro"
                      className="flex-1 min-w-0 bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100" />
                    <button type="button" title={prepared ? 'Guarda los cambios en este encuentro preparado' : 'Guárdalo entre tus encuentros preparados para usarlo otra vez'} onClick={() => {
                      const res = onSavePrepared({ draft, groups, id: prepared?.id || null, name, note });
                      setSaved(res?.ok ? 'Guardado entre tus encuentros preparados.' : null);
                      if (!res?.ok) setError(res?.error || 'No se pudo guardar.');
                    }} className="px-2 py-1 rounded-lg border border-violet-700 text-violet-100 hover:bg-violet-950/40 flex items-center gap-1">
                      <Save className="w-3.5 h-3.5" /> Guardar
                    </button>
                  </div>
                )}
                {saved && <p className="text-[11px] text-emerald-300" role="status">{saved}</p>}
              </>
            )}
            {unplaced.length > 0 && <p className="text-[11px] text-stone-400">Las que sigan sin colocar las pondrá el juego en su lado del tablero{preparing ? ' al lanzarlo' : ''}.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
