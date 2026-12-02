import React, { useState } from 'react';
import { X, Wifi } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import RoomPanel from './RoomPanel';

/**
 * The host's side panel: open a room for this campaign (name, and who narrates:
 * Duncan or the host as a human DM), then the room itself.
 * Without Supabase configured it explains what is missing.
 * defaultMode: 'duncan' | 'dm' (the campaign's)
 * gather: a party apart ({ nodes: [{ id, name }], defaultId }): with a human DM everyone plays
 *   together, so the DM chooses where they meet; null when the party is together
 * dmOnly: the party is still empty (a human DM's new campaign): Duncan can't be chosen
 */
export default function HostRoomDrawer({ isOpen, onClose, kind, online, defaultName = '', onOpenRoom, defaultMode = 'duncan', gather = null, dmOnly = false, ...panel }) {
  useEscapeKey(isOpen, onClose);
  const [name, setName] = useState(defaultName);
  const [picked, setMode] = useState(defaultMode);
  const mode = dmOnly ? 'dm' : picked;
  const [gatherId, setGatherId] = useState(null);
  const meetAt = gather?.nodes.some(n => n.id === gatherId) ? gatherId : gather?.defaultId || gather?.nodes[0]?.id || null;
  if (!isOpen) return null;
  const room = online.status === 'open' ? online.room : null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onClick={onClose}>
      <aside className="w-full sm:w-[26rem] h-full bg-[#120f18] border-l border-sky-900/60 shadow-2xl overflow-y-auto" onClick={e => e.stopPropagation()} aria-label="Sala online">
        <div className="sticky top-0 z-10 flex items-center justify-between px-4 py-3 bg-[#14101c] border-b border-sky-950">
          <h3 className="font-cinzel font-bold text-sky-100 flex items-center gap-2"><Wifi className="w-4 h-4 text-sky-300" /> Partida online</h3>
          <button onClick={onClose} aria-label="Cerrar" className="p-1.5 rounded-lg text-stone-400 hover:text-stone-200 hover:bg-stone-800"><X className="w-4 h-4" /></button>
        </div>

        {room ? (
          <RoomPanel room={room} isHost {...panel} />
        ) : !kind ? (
          <div className="p-4 text-sm text-stone-300 space-y-3">
            <p>El juego online aún no está configurado en este sitio.</p>
            <p className="text-xs text-stone-400">
              Quien lo despliega tiene que crear un proyecto gratuito de Supabase y poner sus variables
              <code className="mx-1 text-sky-300">VITE_SUPABASE_URL</code> y <code className="mx-1 text-sky-300">VITE_SUPABASE_ANON_KEY</code>
              en Vercel (y volver a desplegar). Mientras tanto la taberna funciona igual que siempre, en solitario o con tu grupo en esta pantalla.
            </p>
          </div>
        ) : (
          <form className="p-4 space-y-3 text-sm text-stone-300" onSubmit={e => { e.preventDefault(); onOpenRoom(name, mode, mode === 'dm' ? meetAt : null); }}>
            {dmOnly && <p className="text-xs text-violet-200">🎭 Diriges tú esta partida: aún no hay personajes, los crearán los jugadores al entrar.</p>}
            <fieldset className={`space-y-1.5 ${dmOnly ? 'hidden' : ''}`}>
              <legend className="text-xs text-stone-400 mb-1">¿Quién dirige la partida?</legend>
              {[
                { id: 'duncan', label: '🧔‍♂️ Duncan (la IA)', hint: 'Tú también juegas con tu personaje y Duncan narra para todos.' },
                { id: 'dm', label: '🎭 DM humano: dirijo yo', hint: 'No juegas con ningún personaje: narras, susurras a un jugador y decides los viajes. Duncan queda apagado.' }
              ].map(o => (
                <label key={o.id} className={`flex items-start gap-2 p-2 rounded-lg border text-xs cursor-pointer ${mode === o.id ? 'border-sky-500 bg-sky-950/30 text-sky-100' : 'border-stone-800 text-stone-300'}`}>
                  <input type="radio" name="room-mode" value={o.id} checked={mode === o.id} onChange={() => setMode(o.id)} className="mt-0.5 accent-sky-500" />
                  <span>
                    <span className="font-semibold">{o.label}</span>
                    <span className="block text-[10px] text-stone-400">{o.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {mode === 'dm' && gather && (
              <label className="block p-2 rounded-lg border border-violet-800/60 bg-violet-950/20 text-xs">
                <span className="text-violet-100 font-semibold">El grupo está separado: ¿dónde se junta?</span>
                <span className="block text-[10px] text-stone-400 mb-1">Con DM humano todos juegan juntos. Al abrir la sala, cada grupo llega a ese lugar (las bolsas se suman y los prólogos quedan en el historial).</span>
                <select value={meetAt || ''} onChange={e => setGatherId(e.target.value)} aria-label="Lugar donde se junta el grupo"
                  className="w-full bg-[#1a1523] border border-stone-700 rounded px-2 py-1 text-stone-100">
                  {gather.nodes.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
                </select>
              </label>
            )}
            {mode === 'dm' ? (
              <p>
                Abre una sala para esta campaña: tus amigos entran con su nombre y el código (hasta 4 jugadores, sin contarte)
                y cada uno juega con un personaje del grupo o se crea uno. Todos empiezan juntos. Tu navegador lleva la partida
                y la guarda aquí (y en la nube si la tienes enlazada) como campaña con DM humano. Si te desconectas, la partida
                se pausa para todos hasta que vuelvas.
              </p>
            ) : (
              <p>
                Abre una sala para esta campaña: tus amigos entran con su nombre y el código (hasta 4 jugadores) y cada uno
                juega con un personaje del grupo. Tu navegador lleva la partida: Duncan usa <strong>tu</strong> clave de Gemini,
                que nunca se envía a nadie, y la campaña se sigue guardando aquí. Si un amigo tiene clave, puede prestártela
                para la sesión y Duncan tendrá más cuota.
              </p>
            )}
            {kind === 'local' && (
              <p className="text-xs text-amber-200 bg-amber-950/30 border border-amber-900/50 rounded-lg p-2">
                Modo de prueba: la sala solo conecta pestañas de este mismo navegador.
              </p>
            )}
            <label className="block">
              <span className="text-xs text-stone-400">Tu nombre en la mesa</span>
              <input value={name} onChange={e => setName(e.target.value)} maxLength={20} required
                className="mt-1 w-full bg-[#1a1523] border border-stone-700 focus:border-sky-500 rounded-lg px-3 py-2 text-sm text-stone-100 focus:outline-none" />
            </label>
            {online.error && <p className="text-xs text-red-300">{online.error}</p>}
            <button type="submit" disabled={!name.trim() || online.status === 'opening'}
              className="w-full py-2.5 rounded-xl bg-sky-700 hover:bg-sky-600 disabled:opacity-50 text-white font-bold">
              {online.status === 'opening' ? 'Abriendo la sala…' : 'Abrir sala online'}
            </button>
          </form>
        )}
      </aside>
    </div>
  );
}
