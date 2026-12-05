import React, { useState, Suspense, lazy } from 'react';
import { Store, Map as MapIcon, Flag, ScrollText, BookMarked } from 'lucide-react';
import { QuestJournal } from './lazyParts';
import { currentNode, shopsAt, SHOP_TYPES } from '../../utils/shops';
import { unseenQuestCount } from '../../utils/quests';
import { canTravelTo, isKnown } from '../../utils/mapFog';
import { roadPairs, isCustomZone } from '../../utils/customZones';

// Only when the player opens it (the account, the Library)
const ZonePickerDialog = lazy(() => import('../library/ZonePickerDialog'));

const UNKNOWN_NAME = 'Lugar desconocido';

/** A member on the map: their initial on their colour (yours with a white ring). */
function MemberToken({ member }) {
  return (
    <span
      title={`${member.name}${member.mine ? ' (tuyo)' : ''}`}
      style={{ backgroundColor: member.color }}
      className={`w-4 h-4 shrink-0 rounded-full text-[9px] leading-none font-bold text-stone-950 flex items-center justify-center border ${
        member.mine ? 'border-white ring-1 ring-white/60' : 'border-stone-900 opacity-80'
      }`}
    >
      {member.initial}
    </span>
  );
}

/**
 * `onOpenShop(type)`: open a shop of the current location.
 * `shopsLocked`: why the shops can't be opened now (a fight...), or null.
 * Three tabs: the map (with the shops of the place), the quests and the campaign diary.
 * The map (see mapFog.js): places the party does not know yet show as unknown (an
 * unknown place next to a known one along the road can be explored by travelling
 * there); `members` [{ id, name, initial, color, nodeId, mine }] (memberMarkers) are
 * drawn as tokens where each one is, also when the party is apart (see splitParty.js).
 * `meetingNodeId` is the meeting point once this scene has a reason to go there,
 * `travelLocked` why travelling has to wait.
 * `unknownToPlayers` (a human DM's map, without fog): ids of the places the players have not
 * discovered yet, marked so the DM tells them apart.
 */
export default function WorldMapPanel({
  world, onTravelToNode, summary = '', events = [], onOpenShop, shopsLocked = null,
  quests = [], onAbandonQuest = () => {}, onQuestSeen = () => {},
  members = [], meetingNodeId = null, travelLocked = null, unknownToPlayers = null,
  // Add a zone of the account's Library to this world (utils/libraryImport.js): (item, { known }) → { ok, text?, error? }; null: not here
  onAddZone = null,
  // Take one of them out (only while nobody of the party is there): (nodeId) → { ok, text?, error? }; null: not here
  onRemoveZone = null
}) {
  const [pickingZone, setPickingZone] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [zoneNote, setZoneNote] = useState(null);
  const ownZones = onRemoveZone ? world.mapNodes.filter(isCustomZone) : [];
  const hiddenFromPlayers = node => Boolean(unknownToPlayers?.includes(node.id));
  const [tab, setTab] = useState('map'); // 'map' | 'quests' | 'diary'
  const travel = node => {
    if (travelLocked || !canTravelTo(world, node)) return;
    onTravelToNode(node);
  };
  const known = node => isKnown(world, node.id);
  const membersAt = nodeId => members.filter(m => m.nodeId === nodeId);
  const apartMembers = new Set(members.map(m => m.nodeId)).size > 1;
  const placeName = nodeId => {
    const node = world.mapNodes.find(n => n.id === nodeId);
    return node ? (known(node) ? node.name : UNKNOWN_NAME) : '';
  };
  const nodeTitle = node => {
    const who = membersAt(node.id).map(m => m.name);
    const base = known(node) ? `${node.name} - ${node.desc}` : `${UNKNOWN_NAME}${canTravelTo(world, node) ? ' · puedes explorarlo' : ''}`;
    return `${base}${who.length ? ` · Aquí: ${who.join(', ')}` : ''}${node.id === meetingNodeId ? ' · Punto de encuentro' : ''}${hiddenFromPlayers(node) ? ' · Los jugadores aún no lo han descubierto' : ''}`;
  };
  const here = currentNode(world);
  const shops = shopsAt(here, world);
  const news = unseenQuestCount(quests);
  const tabs = [
    { id: 'map', label: 'Mapa', icon: MapIcon },
    { id: 'quests', label: 'Misiones', icon: Flag, badge: news },
    { id: 'diary', label: 'Diario', icon: ScrollText }
  ];
  return (
    <div className="h-full flex flex-col bg-[#120f18] border-l border-amber-950/60 overflow-hidden text-stone-200">
      
      {/* Tabs: map, quests (with news), diary */}
      <div className="flex border-b border-amber-950/60 text-xs font-medium bg-[#16121e] shrink-0" role="tablist">
        {tabs.map(({ id, label, icon, badge }) => {
          const TabIcon = icon;
          return (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
              tab === id ? 'border-amber-500 text-amber-300 bg-amber-500/10 font-semibold' : 'border-transparent text-stone-400 hover:text-stone-200'
            }`}
          >
            <TabIcon className="w-3.5 h-3.5" />
            <span>{label}</span>
            {badge > 0 && <span className="min-w-4 h-4 px-1 rounded-full bg-amber-500 text-stone-950 text-[9px] font-bold flex items-center justify-center" aria-label={`${badge} novedades`}>{badge}</span>}
          </button>
          );
        })}
      </div>

      <div className="flex-1 p-4 overflow-y-auto space-y-5">
        {tab === 'map' && (<>
        {/* Shops of the place (only where there are some) */}
        {shops.length > 0 && onOpenShop && (
          <div className="p-2.5 rounded-xl bg-[#17131f] border border-amber-900/30">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-stone-400 flex items-center gap-1 mr-0.5">
                <Store className="w-3.5 h-3.5" /> Aquí:
              </span>
              {shops.map(type => (
                <button
                  key={type}
                  onClick={() => onOpenShop(type)}
                  disabled={Boolean(shopsLocked)}
                  title={shopsLocked || `Entrar en ${SHOP_TYPES[type].name.toLowerCase()}`}
                  className="px-2 py-1 rounded-lg bg-[#1f1829] hover:bg-amber-950/50 border border-amber-800/50 text-amber-200 text-[11px] font-semibold disabled:opacity-40 transition-colors"
                >
                  {SHOP_TYPES[type].icon} {SHOP_TYPES[type].name}
                </button>
              ))}
            </div>
            {shopsLocked && <p className="mt-1.5 text-[10px] text-amber-300/80">{shopsLocked}</p>}
          </div>
        )}

        {onAddZone && (
          <button type="button" onClick={() => setPickingZone(true)} className="w-full px-2.5 py-1.5 rounded-xl bg-[#17131f] hover:bg-violet-950/40 border border-violet-900/40 text-violet-200 text-[11px] font-semibold flex items-center justify-center gap-1.5">
            <BookMarked className="w-3.5 h-3.5" /> Añadir una zona de mi Biblioteca
          </button>
        )}
        {ownZones.length > 0 && (
          <ul className="space-y-1" aria-label="Tus zonas en este mundo">
            {ownZones.map(n => (
              <li key={n.id} className="flex items-center gap-1.5 text-[11px] text-stone-300">
                <span className="flex-1 min-w-0 truncate">🗺️ {n.name}</span>
                {removing === n.id ? (
                  <>
                    <button type="button" onClick={() => { const res = onRemoveZone(n.id); setRemoving(null); setZoneNote(res.ok ? { ok: true, text: res.text } : { ok: false, text: res.error }); }} className="px-1.5 py-0.5 rounded border border-red-700 text-red-200">Sí, quitarla</button>
                    <button type="button" onClick={() => setRemoving(null)} className="px-1.5 py-0.5 rounded border border-stone-700 text-stone-300">No</button>
                  </>
                ) : (
                  <button type="button" onClick={() => { setRemoving(n.id); setZoneNote(null); }} className="px-1.5 py-0.5 rounded border border-stone-800 text-stone-400 hover:text-red-300" title="Quitarla del mapa (su tablero se queda en la campaña)" aria-label={`Quitar ${n.name} del mundo`}>Quitar</button>
                )}
              </li>
            ))}
          </ul>
        )}
        {zoneNote && <p className={`text-[11px] ${zoneNote.ok ? 'text-emerald-300' : 'text-red-300'}`} role="status">{zoneNote.text}</p>}
        {pickingZone && onAddZone && (
          <Suspense fallback={null}>
            <ZonePickerDialog onPick={onAddZone} onClose={() => setPickingZone(false)}
              chosenIds={world.mapNodes.filter(isCustomZone).map(n => n.zone.libraryId).filter(Boolean)} />
          </Suspense>
        )}

        {/* Dynamic Parchment Visual Map */}
        <div className="relative w-full h-52 rounded-2xl bg-[#181320] border-2 border-amber-900/40 p-3 overflow-hidden shadow-inner flex items-center justify-center">
          {/* Decorative parchment background grid */}
          <div className="absolute inset-0 opacity-15 bg-[radial-gradient(#d97706_1px,transparent_1px)] [background-size:16px_16px]" />

          {/* Compass rose decorative overlay */}
          <div className="absolute top-2 right-2 text-amber-600/30 text-2xl select-none font-cinzel">
            ✦ N
          </div>

          {/* SVG Connection Lines between nodes (roads into the unknown are faint) */}
          <svg className="absolute inset-0 w-full h-full pointer-events-none">
            {roadPairs(world).map(([a, b]) => {
              const prev = world.mapNodes.find(n => n.id === a);
              const node = world.mapNodes.find(n => n.id === b);
              const dim = node.status === 'locked' || !known(node) || !known(prev);
              return (
                <line
                  key={`line-${a}-${b}`}
                  x1={`${prev.x}%`}
                  y1={`${prev.y}%`}
                  x2={`${node.x}%`}
                  y2={`${node.y}%`}
                  stroke={dim ? '#382c46' : '#d97706'}
                  strokeWidth="2"
                  strokeDasharray={dim ? '4 4' : '2 2'}
                  opacity={dim ? 0.35 : 0.7}
                />
              );
            })}
          </svg>

          {/* Render interactive map nodes */}
          {world.mapNodes.map((node) => {
            const isCurrent = node.status === 'current';
            const isLocked = node.status === 'locked';
            const isKnownNode = known(node);
            const reachable = canTravelTo(world, node);
            const present = membersAt(node.id);

            return (
              <div
                key={node.id}
                style={{ left: `${node.x}%`, top: `${node.y}%` }}
                onClick={() => travel(node)}
                title={nodeTitle(node)}
                className={`absolute -translate-x-1/2 -translate-y-1/2 group transition-all ${
                  reachable && !travelLocked ? 'cursor-pointer hover:scale-125' : isCurrent ? '' : 'cursor-not-allowed'
                } ${isKnownNode && isLocked ? 'opacity-50' : ''}`}
              >
                {/* Node icon / beacon */}
                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs shadow-md border ${
                  isCurrent
                    ? 'bg-amber-600 border-yellow-300 text-stone-950 ring-4 ring-amber-500/30 font-bold'
                    : !isKnownNode
                    ? `bg-stone-950/80 border-dashed text-stone-500 ${reachable ? 'border-stone-500' : 'border-stone-800 opacity-60'}`
                    : isLocked
                    ? 'bg-stone-900 border-stone-700 text-stone-500'
                    : 'bg-[#241a2e] border-amber-600/70 text-amber-300'
                }`}>
                  {isCurrent ? '📍' : !isKnownNode ? '❔' : isLocked ? '🔒' : node.id === meetingNodeId ? '🧭' : '🏛️'}
                </div>
                {/* A human DM's map: not discovered by the players yet */}
                {hiddenFromPlayers(node) && (
                  <span className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-violet-700 border border-violet-300 text-[8px] flex items-center justify-center pointer-events-none" aria-label="sin descubrir por los jugadores">👁</span>
                )}

                {/* Who is there: one token per member (yours with a white ring) */}
                {present.length > 0 && (
                  <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 flex -space-x-1 pointer-events-none">
                    {present.map(m => <MemberToken key={m.id} member={m} />)}
                  </div>
                )}

                {/* Node name tooltip on hover */}
                <div className="absolute top-10 left-1/2 -translate-x-1/2 hidden group-hover:block z-20 whitespace-nowrap px-2 py-1 rounded bg-stone-950 border border-amber-600/50 text-[10px] text-amber-200 shadow-xl pointer-events-none">
                  {isKnownNode ? node.name : UNKNOWN_NAME}
                </div>
              </div>
            );
          })}
        </div>

        {/* Who is who: each member's colour and where they are */}
        {members.length > 0 && (
          <ul className="flex flex-wrap gap-x-3 gap-y-1 -mt-2" aria-label="Dónde está cada uno">
            {members.map(m => (
              <li key={m.id} className="flex items-center gap-1.5 text-[10px] text-stone-300">
                <MemberToken member={m} />
                <span className={m.mine ? 'font-semibold text-stone-100' : ''}>{m.name}{m.mine && members.some(o => !o.mine) ? ' (tú)' : ''}</span>
                {apartMembers && <span className="text-stone-500">· {placeName(m.nodeId)}</span>}
              </li>
            ))}
          </ul>
        )}

        {unknownToPlayers?.length > 0 && (
          <p className="-mt-1 text-[10px] text-violet-300">👁 Ves todo el mapa: los lugares marcados ({unknownToPlayers.length}) los jugadores aún no los han descubierto.</p>
        )}

        {/* Current Location & Explored Nodes list */}
        <details>
          <summary className="cursor-pointer select-none text-[11px] font-mono uppercase text-stone-400 tracking-wider mb-2 hover:text-amber-300">
            Lugares conocidos ({world.mapNodes.filter(known).length} de {world.mapNodes.length})
          </summary>
          <div className="space-y-2">
            {world.mapNodes.filter(n => known(n) || canTravelTo(world, n)).map((node) => (
              <div
                key={node.id}
                onClick={() => travel(node)}
                className={`p-2.5 rounded-xl border text-xs flex items-start justify-between gap-2 transition-colors ${
                  node.status === 'current'
                    ? 'bg-amber-950/40 border-amber-500/60 text-amber-200'
                    : !known(node)
                    ? 'bg-stone-950/40 border-dashed border-stone-700 hover:border-amber-600/40 cursor-pointer text-stone-400'
                    : node.status === 'locked'
                    ? 'bg-stone-900/40 border-stone-800 text-stone-500'
                    : 'bg-[#17131f] border-stone-800 hover:border-amber-600/40 cursor-pointer text-stone-300'
                }`}
              >
                <div>
                  <div className="font-cinzel font-bold text-xs flex items-center gap-1.5">
                    {node.status === 'current' && <span className="text-amber-400">● Actual:</span>}
                    <span>{known(node) ? node.name : UNKNOWN_NAME}</span>
                  </div>
                  {hiddenFromPlayers(node) && <p className="text-[10px] text-violet-300 mt-0.5">👁 Los jugadores aún no lo han descubierto.</p>}
                  <p className="text-[10px] text-stone-400 mt-0.5 leading-tight">
                    {known(node) ? node.desc : 'Un camino que nadie del grupo ha recorrido todavía.'}
                  </p>
                  {node.id === meetingNodeId && <p className="text-[10px] text-emerald-300 mt-0.5">🧭 Punto de encuentro: allí os llevan vuestros motivos.</p>}
                  {membersAt(node.id).length > 0 && (
                    <p className="text-[10px] text-sky-300 mt-0.5 flex items-center gap-1">
                      <span className="flex -space-x-1">{membersAt(node.id).map(m => <MemberToken key={m.id} member={m} />)}</span>
                      {membersAt(node.id).map(m => m.name).join(', ')}
                    </p>
                  )}
                </div>
                {canTravelTo(world, node) && !travelLocked && (
                  <button className="text-[10px] text-amber-400 hover:text-amber-300 font-bold shrink-0 self-center">
                    {known(node) ? 'Viajar →' : 'Explorar →'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </details>

        {/* Faction Reputations */}
        <details>
          <summary className="cursor-pointer select-none text-[11px] font-mono uppercase text-stone-400 tracking-wider mb-2 hover:text-amber-300">
            Reputación con facciones
          </summary>
          <div className="space-y-2">
            {world.factions.map((fac, idx) => (
              <div key={idx} className="p-2.5 rounded-xl bg-[#17131f] border border-stone-800">
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-medium text-stone-300">{fac.name}</span>
                  <span className={`text-[10px] font-mono font-bold ${fac.color}`}>
                    {fac.status} ({fac.rep}%)
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-stone-900 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      fac.status === 'Hostil' ? 'bg-red-500' :
                      fac.status === 'Amistoso' ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                    style={{ width: `${fac.rep}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </details>

        </>)}

        {tab === 'quests' && (<>
        {/* Quest journal: opened and closed by the story; the player can only abandon one */}
        <Suspense fallback={null}>
          <QuestJournal quests={quests} onAbandon={onAbandonQuest} onSeen={onQuestSeen} />
        </Suspense>

        </>)}

        {tab === 'diary' && (<>
        {/* Campaign diary: Duncan's summary + facts recorded by the game */}
        <div className="p-3 rounded-xl bg-[#17131f] border border-amber-900/30">
          <span className="text-[11px] font-mono uppercase text-stone-400 tracking-wider block mb-1.5">Diario de campaña</span>
          {summary ? (
            <p className="text-xs text-stone-300 leading-relaxed whitespace-pre-line">{summary}</p>
          ) : (
            <p className="text-[11px] text-stone-500 italic">
              Con la IA conectada, Maese Duncan irá resumiendo aquí lo importante de la partida.
            </p>
          )}
          {events.length > 0 && (
            <ul className="mt-2 pt-2 border-t border-stone-800 space-y-0.5">
              {events.slice(-6).reverse().map((event, index) => (
                <li key={`${index}-${event}`} className="text-[11px] text-stone-400">· {event}</li>
              ))}
            </ul>
          )}
        </div>

        </>)}

      </div>
    </div>
  );
}
