import React, { useState } from 'react';
import { X, Plus, Trash2, Save, Loader2, MapPin } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { TERRAINS } from '../../utils/battlemap';
import { PRESET_WORLDS } from '../../data/gameData';
import {
  normalizeZone, MAX_ZONE_NAME, MAX_ZONE_DESC, MAX_HAZARDS, MAX_HAZARD, MAX_CONNECTIONS
} from '../../utils/customZones';

const input = 'w-full bg-stone-950 border border-stone-700 rounded-lg px-2 py-1.5 text-sm text-stone-100 focus:outline-none focus:border-violet-400';
// The places of the preset worlds, as suggestions for a connection (any name can be written)
const PLACE_NAMES = [...new Set(PRESET_WORLDS.flatMap(w => (w.mapNodes || []).map(n => n.name)))].sort((a, b) => a.localeCompare(b, 'es'));

/**
 * Make or change a zone of the Library (see utils/customZones.js): name, description,
 * terrain, dangers, connections (to another zone of the Library or to a place of a
 * world, by its name) and, maybe, one of the player's boards for the fights there.
 * @param zone    the zone to change (null: a new one)
 * @param selfId  its Library id (to leave it out of its own connections)
 * @param zones   rows of the player's zones; boards: rows of their boards
 * @param onSave  (zone) => Promise<boolean>  (true: saved, close)
 */
export default function ZoneEditor({ zone = null, selfId = null, zones = [], boards = [], onSave, onClose, busy = false, error = null }) {
  useEscapeKey(true, onClose);
  const start = normalizeZone(zone) || { name: '', desc: '', terrain: 'forest', hazards: [], connections: [], board: null };
  const [name, setName] = useState(start.name);
  const [desc, setDesc] = useState(start.desc);
  const [terrain, setTerrain] = useState(start.terrain);
  const [hazards, setHazards] = useState(start.hazards);
  const [hazard, setHazard] = useState('');
  const [connections, setConnections] = useState(start.connections);
  const [place, setPlace] = useState('');
  const [board, setBoard] = useState(start.board);
  const [problem, setProblem] = useState(null);

  const otherZones = zones.filter(r => r.id !== selfId && !connections.some(c => c.type === 'zone' && c.libraryId === r.id));
  const addHazard = () => {
    const text = hazard.trim();
    if (!text || hazards.length >= MAX_HAZARDS) return;
    setHazards([...hazards, text.slice(0, MAX_HAZARD)]);
    setHazard('');
  };
  const addConnection = c => {
    if (connections.length >= MAX_CONNECTIONS) return;
    setConnections([...connections, c]);
  };
  const submit = async e => {
    e.preventDefault();
    const clean = normalizeZone({ name, desc, terrain, hazards, connections, board });
    if (!clean) { setProblem('Ponle un nombre a la zona.'); return; }
    setProblem(null);
    if (await onSave(clean)) onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/85" role="dialog" aria-modal="true" aria-labelledby="zone-editor-title">
      <form onSubmit={submit} className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-2xl bg-[#100d16] border-2 border-violet-900/50 p-5 space-y-3 text-xs text-stone-300">
        <div className="flex items-start justify-between gap-3">
          <h3 id="zone-editor-title" className="font-cinzel text-base font-bold text-violet-100 flex items-center gap-2">
            <MapPin className="w-5 h-5 text-violet-400" /> {zone ? 'Editar zona' : 'Nueva zona'}
          </h3>
          <button type="button" onClick={onClose} className="p-2 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800" aria-label="Cerrar"><X className="w-5 h-5" /></button>
        </div>
        <label className="block space-y-1">
          <span className="font-semibold text-stone-200">Nombre</span>
          <input value={name} onChange={e => setName(e.target.value)} maxLength={MAX_ZONE_NAME} placeholder="Cripta de los Susurros" className={input} />
        </label>
        <label className="block space-y-1">
          <span className="font-semibold text-stone-200">Descripción</span>
          <textarea value={desc} onChange={e => setDesc(e.target.value)} maxLength={MAX_ZONE_DESC} rows={4} placeholder="Cómo es, qué se ve, qué se oye…" className={`${input} resize-y`} />
          <span className="block text-right text-[10px] text-stone-500">{desc.length}/{MAX_ZONE_DESC}</span>
        </label>
        <label className="block space-y-1">
          <span className="font-semibold text-stone-200">Tipo de terreno</span>
          <select value={terrain} onChange={e => setTerrain(e.target.value)} className={input}>
            {Object.entries(TERRAINS).map(([id, t]) => <option key={id} value={id}>{t.name}</option>)}
          </select>
          <span className="block text-[11px] text-stone-500">Es también el tablero que dibuja el juego para un combate aquí, si no le pones uno tuyo.</span>
        </label>
        <div className="space-y-1">
          <span className="font-semibold text-stone-200">Peligros</span>
          <ul className="space-y-1">
            {hazards.map((h, i) => (
              <li key={`${h}-${i}`} className="flex items-center gap-1.5 p-1.5 rounded border border-stone-800 bg-black/20">
                <span className="flex-1 min-w-0">⚠️ {h}</span>
                <button type="button" onClick={() => setHazards(hazards.filter((_, j) => j !== i))} className="p-1 text-stone-500 hover:text-red-400" aria-label={`Quitar ${h}`}><Trash2 className="w-3.5 h-3.5" /></button>
              </li>
            ))}
          </ul>
          {hazards.length < MAX_HAZARDS && (
            <div className="flex gap-1.5">
              <input value={hazard} onChange={e => setHazard(e.target.value)} maxLength={MAX_HAZARD} placeholder="Suelo que cede, gas somnífero…" aria-label="Nuevo peligro"
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addHazard(); } }} className={input} />
              <button type="button" onClick={addHazard} className="px-2 rounded-lg border border-violet-700 text-violet-100" aria-label="Añadir el peligro"><Plus className="w-4 h-4" /></button>
            </div>
          )}
        </div>
        <div className="space-y-1">
          <span className="font-semibold text-stone-200">Conexiones</span>
          <p className="text-[11px] text-stone-500">Por dónde se llega. Si al añadirla a una campaña el lugar no existe en ese mundo, el camino queda pendiente y no se dibuja hasta que ese lugar esté.</p>
          <ul className="space-y-1">
            {connections.map((c, i) => (
              <li key={`${c.type}-${c.libraryId || c.name}`} className="flex items-center gap-1.5 p-1.5 rounded border border-stone-800 bg-black/20">
                <span className="flex-1 min-w-0">{c.type === 'zone' ? '🗺️ Zona' : '📍 Lugar'}: <strong className="text-stone-100">{c.name}</strong></span>
                <button type="button" onClick={() => setConnections(connections.filter((_, j) => j !== i))} className="p-1 text-stone-500 hover:text-red-400" aria-label={`Quitar la conexión con ${c.name}`}><Trash2 className="w-3.5 h-3.5" /></button>
              </li>
            ))}
          </ul>
          {connections.length < MAX_CONNECTIONS && (
            <div className="grid sm:grid-cols-2 gap-1.5">
              <select value="" onChange={e => { const r = zones.find(z => z.id === e.target.value); if (r) addConnection({ type: 'zone', libraryId: r.id, name: r.name }); }} className={input} aria-label="Conectar con otra zona de tu Biblioteca" disabled={!otherZones.length}>
                <option value="">{otherZones.length ? 'Otra zona de tu Biblioteca…' : 'No tienes otras zonas'}</option>
                {otherZones.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <div className="flex gap-1.5">
                <input value={place} onChange={e => setPlace(e.target.value)} list="zone-editor-places" maxLength={MAX_ZONE_NAME} placeholder="Un lugar del mundo" aria-label="Conectar con un lugar del mundo" className={input}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (place.trim()) { addConnection({ type: 'place', name: place.trim() }); setPlace(''); } } }} />
                <button type="button" onClick={() => { if (place.trim()) { addConnection({ type: 'place', name: place.trim() }); setPlace(''); } }} className="px-2 rounded-lg border border-violet-700 text-violet-100" aria-label="Añadir la conexión"><Plus className="w-4 h-4" /></button>
                <datalist id="zone-editor-places">{PLACE_NAMES.map(n => <option key={n} value={n} />)}</datalist>
              </div>
            </div>
          )}
        </div>
        <label className="block space-y-1">
          <span className="font-semibold text-stone-200">Tablero para los combates aquí</span>
          <select value={board?.libraryId || ''} onChange={e => { const r = boards.find(b => b.id === e.target.value); setBoard(r ? { libraryId: r.id, name: r.name } : null); }} className={input}>
            <option value="">Ninguno: el juego lo dibuja según el terreno</option>
            {board && !boards.some(b => b.id === board.libraryId) && <option value={board.libraryId}>{board.name || 'Un tablero que ya no está'}</option>}
            {boards.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <span className="block text-[11px] text-stone-500">Al añadir la zona a una campaña se copia también su tablero.</span>
        </label>
        {(problem || error) && <p className="text-red-300" role="alert">{problem || error}</p>}
        <button type="submit" disabled={busy} className="w-full px-3 py-2 rounded-xl bg-violet-700 hover:bg-violet-600 text-white font-cinzel font-bold flex items-center justify-center gap-1.5 disabled:opacity-60">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Guardar en mi Biblioteca
        </button>
        <p className="text-[11px] text-stone-500">Las campañas que ya la tienen guardan su propia copia: cambiarla aquí no las cambia.</p>
      </form>
    </div>
  );
}
