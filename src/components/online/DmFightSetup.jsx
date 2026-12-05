import React, { useRef, useState } from 'react';
import { X, Shuffle, Swords, Undo2, Wand2, Map as MapIcon, Save, Eraser, Loader2, Ban } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import EncounterBuilder from '../game/EncounterBuilder';
import BattleMap from '../game/BattleMap';
import TrapPicker from './TrapPicker';
import { TERRAINS, positionOf, tokenAt } from '../../utils/battlemap';
import { placeTrap, removeTrap } from '../../utils/encounter';
import { draftFight, unplacedEnemies, placeInDraft, unplaceInDraft, autoPlace, toggleDraftControl } from '../../utils/dmCombat';
import { draftFromPrepared, preparedGroups, draftFromBoard } from '../../utils/dmPrepLaunch';
import { MAX_PREPARED_NAME, MAX_PREPARED_NOTE } from '../../utils/dmPrep';
import {
  BRUSHES, BOARD_SIZES, DEFAULT_BOARD_SIZE, MAX_BOARD_NAME, MAX_BOARD_NOTE, paintCell, clearTerrain, resizeDraft,
  boardFromDraft, boardProblem, normalizeCustomBoard, randomTerrain, strokeBrush
} from '../../utils/customBoard';

const newSeed = () => Math.floor(Math.random() * 4294967296);
const BOARD_PREFIX = 'board:';

/**
 * A human DM sets up a fight (see utils/dmCombat.js): the creatures from the
 * bestiary (EncounterBuilder), then the board: the DM places each creature on a
 * free square (or «Colocar solos»), marks which ones they will play, may hide
 * traps, paint squares (obstacles and difficult terrain of the rules) and starts
 * it. Nothing reaches the players until it starts.
 * onStart({ draft, groups }); rollDie(sides): the dice of the initiative
 *
 * Prepared fights (phase 4, utils/dmPrep.js): `prepared` opens it already filled in
 * (creatures, board, places, traps, the ones the DM plays) to touch up and start;
 * `mode: 'prepare'` saves it for later instead (onSavePrepared({ draft, groups, id, name, note }) → { ok, error? }),
 * with stand-in heroes when nobody has a character yet.
 *
 * Custom boards (utils/customBoard.js): `boards` are the campaign's copies; any of
 * them can be chosen as the board of the fight (`defaultBoardId`: the one of the
 * zone where the party is). `board` launches one with its own creatures (without
 * any, the DM picks them first). `mode: 'board'` is the board editor of the
 * Library: it starts on an empty board, lets the DM pick the size, and saves with
 * onSaveBoard(board) → Promise<{ ok, error? }>.
 */
export default function DmFightSetup({
  heroes, world, terrain: placeTerrain = 'open', events = [], onSaveEvent = null, rollDie, onStart, onClose,
  prepared = null, mode = 'play', onSavePrepared = null,
  boards = [], defaultBoardId = null, board = null, onSaveBoard = null
}) {
  const preparing = mode === 'prepare';
  const editing = mode === 'board';
  const boardOf = id => boards.find(b => b.id === id) || null;
  // What opens: a prepared fight, a custom board (to edit or to play) or nothing yet (once, when it opens)
  const [launch] = useState(() => {
    if (prepared) return draftFromPrepared(prepared, heroes, rollDie, newSeed());
    if (board && normalizeCustomBoard(board)) {
      const own = draftFromBoard(board, heroes, rollDie, newSeed());
      if (own.groups.length || editing) return own;
    }
    if (editing) return { draft: clearTerrain(draftFight([], heroes, { terrain: 'dungeon', seed: newSeed(), size: DEFAULT_BOARD_SIZE }, rollDie)), groups: [], missing: 0 };
    return null;
  });
  const [groups, setGroups] = useState(() => (launch?.draft ? launch.groups : prepared ? preparedGroups(prepared) : null));
  // The board of the fight: a terrain the game builds a board for, or `board:<id>` (a custom board of the campaign)
  const startLayout = () => {
    if (board?.id && boardOf(board.id)) return `${BOARD_PREFIX}${board.id}`;
    if (prepared?.terrain) return prepared.terrain;
    if (!editing && defaultBoardId && boardOf(defaultBoardId)) return `${BOARD_PREFIX}${defaultBoardId}`;
    return editing ? (launch?.draft?.map?.terrain || 'dungeon') : placeTerrain;
  };
  const [layout, setLayout] = useState(startLayout);
  const [draft, setDraftState] = useState(() => launch?.draft || null);
  // The latest draft, for strokes faster than a render (several squares between two renders)
  const draftRef = useRef(draft);
  const setDraft = next => { draftRef.current = next; setDraftState(next); };
  const strokeRef = useRef(null);
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState(null);
  const [tool, setTool] = useState(editing ? 'terrain' : 'creature'); // 'creature' | 'trap' | 'terrain'
  const [brush, setBrush] = useState(BRUSHES[0].id);
  const [trap, setTrap] = useState(null);
  const [error, setError] = useState(launch?.missing ? `${launch.missing === 1 ? 'Una criatura o trampa no ha podido volver a su sitio' : `${launch.missing} criaturas o trampas no han podido volver a su sitio`} (lo ocupa un héroe o ya no está en el bestiario): colócalas tú o deja que lo haga el juego.` : null);
  const [name, setName] = useState(prepared?.name || board?.name || '');
  const [note, setNote] = useState(prepared?.note || board?.note || '');
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  useEscapeKey(!picking && !(groups === null || !draft), onClose);

  const customBoard = layout.startsWith(BOARD_PREFIX) ? boardOf(layout.slice(BOARD_PREFIX.length)) : null;

  /** A new draft for these creatures on the chosen board. */
  const make = (list, place = layout, seed = newSeed()) => {
    let fresh;
    if (editing && draft) {
      // The editor keeps the board as it is painted (and the places of the creatures that stay)
      fresh = draftFromBoard({ ...boardFromDraft(draft, list), name: 'x' }, heroes, rollDie, seed).draft;
    } else if (place.startsWith(BOARD_PREFIX) && boardOf(place.slice(BOARD_PREFIX.length))) {
      fresh = draftFromBoard(boardOf(place.slice(BOARD_PREFIX.length)), heroes, rollDie, seed, { groups: list }).draft;
    } else {
      fresh = draftFight(list, heroes, { terrain: place, seed, ...(editing ? { size: DEFAULT_BOARD_SIZE } : {}) }, rollDie);
    }
    setDraft(fresh);
    setSelected(unplacedEnemies(fresh)[0]?.uid || null);
    setError(null);
    setSaved(null);
  };

  if (!groups || !draft || picking) {
    return (
      <EncounterBuilder
        character={heroes[0]}
        party={heroes}
        world={world}
        allowElite
        startLabel={editing ? 'Ponerlas en el tablero' : 'Colocar en el tablero'}
        note={editing
          ? `Las criaturas de este tablero (para ${heroes.length} héroes de nivel ${heroes[0].level}). Puedes dejarlo sin criaturas y elegirlas al usarlo.`
          : preparing
            ? `Preparas un encuentro para más adelante${heroes.some(h => h.placeholder) ? ` (para ${heroes.length} héroes de nivel ${heroes[0].level}: aún no hay personajes)` : ''}: elige las criaturas y luego colócalas.`
            : `Elige las criaturas: luego las colocas en el tablero${customBoard ? ` «${customBoard.name}»` : ''}. Los jugadores no ven nada hasta que empiece el combate.`}
        initialGroups={groups}
        onStart={list => { setGroups(list); setPicking(false); make(list); }}
        onClose={() => { if (draft && groups) setPicking(false); else onClose(); }}
      />
    );
  }

  const unplaced = unplacedEnemies(draft);
  const nameOf = uid => heroes.find(h => h.id === uid)?.name || draft.enemies.find(e => e.uid === uid)?.name || '';
  const currentBrush = BRUSHES.find(b => b.id === brush);
  // Painting squares: a tap paints (or clears with the same brush); a stroke dragged over the
  // board does the same on every square it crosses (BattleMap's editor.onPaint)
  const onPaint = (cell, phase) => {
    const current = draftRef.current;
    if (phase === 'start') {
      strokeRef.current = strokeBrush(current, cell, brush);
      setError(null);
      setSaved(null);
    }
    const res = paintCell(current, cell, strokeRef.current || brush, { toggle: false });
    if (res.ok) { if (res.draft !== current) setDraft(res.draft); } else if (phase === 'start') setError(res.error);
  };
  const onCell = cell => {
    setError(null);
    setSaved(null);
    if (tool === 'terrain') {
      onPaint(cell, 'start');
      return;
    }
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
    if (!selected) { setError(draft.enemies.length ? 'Elige una criatura de la lista (o pulsa una del tablero).' : 'Aún no hay criaturas: pulsa «Elegir criaturas».'); return; }
    const res = placeInDraft(draft, selected, cell);
    if (!res.ok) { setError(res.error); return; }
    setDraft(res.draft);
    // Next: the first one still off the board
    setSelected(unplacedEnemies(res.draft)[0]?.uid || null);
  };

  const saveBoard = async () => {
    const problem = boardProblem(draft);
    if (problem) { setError(problem); return; }
    if (!name.trim()) { setError('Ponle un nombre al tablero.'); return; }
    setSaving(true);
    try {
      const res = await onSaveBoard?.(boardFromDraft(draft, groups, { name, note }));
      if (res?.ok) onClose(); else setError(res?.error || 'No se pudo guardar.');
    } finally {
      setSaving(false);
    }
  };

  const hint = tool === 'terrain'
    ? `Pulsa o arrastra por las casillas para poner «${currentBrush?.name}» (sobre una que ya lo tiene: lo quitas).`
    : tool === 'trap'
      ? (trap ? `Pulsa una casilla libre para esconder «${trap.name}» (otra vez en la trampa: la quitas).` : 'Elige una trampa a la derecha.')
      : selected ? `Pulsa una casilla libre para poner a ${nameOf(selected)}.` : unplaced.length ? 'Elige una criatura.' : draft.enemies.length ? 'Todas colocadas: pulsa una para moverla.' : 'Sin criaturas por ahora.';
  const tools = [['creature', 'Criaturas'], ['trap', 'Trampas'], ['terrain', 'Casillas']];
  const kicker = editing
    ? 'Tablero de tu Biblioteca · se guarda en tu cuenta'
    : preparing ? 'Preparar encuentro · se guarda con la campaña' : prepared ? `Encuentro preparado · ${prepared.name}` : board ? `Tablero · ${board.name}` : 'Montar combate · solo lo ves tú';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/90" onClick={onClose}>
      <div className="w-full max-w-4xl max-h-[94vh] flex flex-col rounded-2xl bg-[#131018] border-2 border-violet-900/60" onClick={e => e.stopPropagation()}
        role="dialog" aria-modal="true" aria-labelledby="dm-setup-title">
        <header className="p-4 border-b border-violet-950/60 flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-widest text-violet-300/80">{kicker}</p>
            <h2 id="dm-setup-title" className="font-cinzel text-lg font-bold text-stone-100">{editing ? 'Dibuja el tablero' : 'Coloca a las criaturas'}</h2>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800" aria-label="Cerrar"><X className="w-5 h-5" /></button>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[#131018] rounded-b-2xl p-4 grid gap-4 md:grid-cols-[1fr_17rem] text-xs text-stone-200">
          <div className="space-y-2">
            <BattleMap encounter={draft} heroes={heroes} choices={null} turnUid={null} targetUid={null} onSelectTarget={null} onMove={null}
              nameOf={nameOf} editor={{ onCell, selected: tool === 'creature' ? selected : null, ...(tool === 'terrain' ? { onPaint } : {}) }} />
            <p className="text-[11px] text-stone-400 text-center">{hint}</p>
            {editing && <p className="text-[11px] text-stone-500 text-center">Los héroes empiezan en las filas de abajo y pueden salir del combate por cualquier borde, como en todos los tableros.</p>}
            {error && <p className="text-red-300 text-center" role="alert">{error}</p>}
          </div>
          <div className="space-y-3">
            <div className="flex gap-1" role="radiogroup" aria-label="Qué colocas">
              {tools.map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={tool === id} onClick={() => { setTool(id); setError(null); }}
                  className={`flex-1 px-2 py-1 rounded-lg border ${tool === id ? 'bg-violet-500/20 border-violet-400 text-violet-100' : 'border-stone-700 text-stone-400'}`}>{label}</button>
              ))}
            </div>
            {tool === 'creature' && (
              <ul className="space-y-1" aria-label="Criaturas del combate">
                {draft.enemies.length === 0 && <li className="text-stone-400">Sin criaturas.</li>}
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
            )}
            {tool === 'trap' && <TrapPicker value={trap} onChange={setTrap} events={events} onSaveEvent={onSaveEvent} />}
            {tool === 'terrain' && (
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Qué pintas">
                  {BRUSHES.map(b => (
                    <button key={b.id} type="button" role="radio" aria-checked={brush === b.id} title={b.note} onClick={() => setBrush(b.id)}
                      className={`px-1.5 py-1 rounded border text-left truncate ${brush === b.id ? 'bg-violet-500/20 border-violet-400 text-violet-100' : 'border-stone-800 text-stone-300 hover:border-stone-600'}`}>
                      {b.icon} {b.name}
                    </button>
                  ))}
                </div>
                {currentBrush && <p className="text-[11px] text-stone-400">{currentBrush.note}.</p>}
                <button type="button" onClick={() => { setDraft(clearTerrain(draft)); setSaved(null); }} className="px-2 py-1 rounded-lg border border-stone-700 text-stone-300 hover:bg-stone-800 flex items-center gap-1">
                  <Eraser className="w-3.5 h-3.5" /> Vaciar casillas
                </button>
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {draft.enemies.length > 0 && (
                <button type="button" onClick={() => { setDraft(autoPlace(draft, { all: true })); setSelected(null); }} className="px-2 py-1 rounded-lg border border-violet-700 text-violet-100 hover:bg-violet-950/40 flex items-center gap-1">
                  <Wand2 className="w-3.5 h-3.5" /> Colocar solos
                </button>
              )}
              {!customBoard && (
                <button type="button" onClick={() => (editing ? setDraft(randomTerrain(draft, newSeed())) : make(groups, layout))}
                  className="px-2 py-1 rounded-lg border border-stone-700 text-stone-300 hover:bg-stone-800 flex items-center gap-1" title={editing ? 'Un tablero al azar de este terreno para empezar (cambia las casillas)' : 'Otro tablero del mismo terreno (se vuelve a colocar todo)'}>
                  <Shuffle className="w-3.5 h-3.5" /> {editing ? 'Casillas al azar' : 'Otro tablero'}
                </button>
              )}
              <button type="button" onClick={() => setPicking(true)} className="px-2 py-1 rounded-lg border border-stone-700 text-stone-300 hover:bg-stone-800 flex items-center gap-1">
                <Undo2 className="w-3.5 h-3.5" /> {draft.enemies.length ? 'Cambiar criaturas' : 'Elegir criaturas'}
              </button>
              {editing && draft.enemies.length > 0 && (
                <button type="button" onClick={() => { setGroups([]); make([]); }} className="px-2 py-1 rounded-lg border border-stone-700 text-stone-300 hover:bg-stone-800 flex items-center gap-1">
                  <Ban className="w-3.5 h-3.5" /> Sin criaturas
                </button>
              )}
            </div>
            {editing ? (
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5"><MapIcon className="w-3.5 h-3.5 text-stone-400" /> Aspecto
                  <select value={draft.map.terrain} onChange={e => { setDraft({ ...draft, map: { ...draft.map, terrain: e.target.value } }); setLayout(e.target.value); }} className="flex-1 bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100">
                    {Object.entries(TERRAINS).map(([id, t]) => <option key={id} value={id}>{t.name}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-1.5">Tamaño
                  <select value={draft.map.size} onChange={e => { setDraft(resizeDraft(draft, Number(e.target.value))); setSelected(null); }} className="flex-1 bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100" aria-label="Tamaño del tablero">
                    {BOARD_SIZES.map(n => <option key={n} value={n}>{n}×{n} casillas ({String(n * 1.5).replace('.', ',')} m)</option>)}
                  </select>
                </label>
              </div>
            ) : (
              <label className="flex items-center gap-1.5"><MapIcon className="w-3.5 h-3.5 text-stone-400" /> Tablero
                <select value={layout} onChange={e => { setLayout(e.target.value); make(groups, e.target.value); }} className="flex-1 bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100">
                  <optgroup label="El juego lo dibuja">
                    {Object.entries(TERRAINS).map(([id, t]) => <option key={id} value={id}>{t.name}</option>)}
                  </optgroup>
                  {boards.length > 0 && (
                    <optgroup label="Tus tableros">
                      {boards.map(b => <option key={b.id} value={`${BOARD_PREFIX}${b.id}`}>{b.name} ({b.size}×{b.size}){b.id === defaultBoardId ? ' · el de esta zona' : ''}</option>)}
                    </optgroup>
                  )}
                </select>
              </label>
            )}
            {editing ? (
              <div className="space-y-1.5 p-2 rounded-lg border border-violet-900/60 bg-violet-950/20">
                <input value={name} onChange={e => { setName(e.target.value); setSaved(null); }} maxLength={MAX_BOARD_NAME} placeholder="Nombre (p. ej. Sala del trono)" aria-label="Nombre del tablero"
                  className="w-full bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100" />
                <textarea value={note} onChange={e => { setNote(e.target.value); setSaved(null); }} maxLength={MAX_BOARD_NOTE} rows={2} placeholder="Nota para ti: para qué zona o qué momento…" aria-label="Nota del tablero"
                  className="w-full bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100 resize-y" />
                <button type="button" disabled={saving} onClick={saveBoard}
                  className="w-full px-3 py-2 rounded-xl bg-violet-700 hover:bg-violet-600 text-white font-cinzel font-bold flex items-center justify-center gap-1.5 disabled:opacity-60">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Guardar en mi Biblioteca
                </button>
                <p className="text-[11px] text-stone-400">Las campañas que ya lo usan tienen su propia copia: cambiarlo aquí no las cambia.</p>
              </div>
            ) : preparing ? (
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
                <button type="button" disabled={!draft.enemies.length} onClick={() => onStart({ draft, groups })}
                  className="w-full px-3 py-2 rounded-xl bg-red-700 hover:bg-red-600 text-white font-cinzel font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                  <Swords className="w-4 h-4" /> ¡Empezar combate!
                </button>
                {onSavePrepared && draft.enemies.length > 0 && (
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
            {unplaced.length > 0 && <p className="text-[11px] text-stone-400">Las que sigan sin colocar las pondrá el juego en su lado del tablero{preparing || editing ? ' al usarlo' : ''}.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

