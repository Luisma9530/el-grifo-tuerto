import React, { useState } from 'react';
import { OBSTACLES, TERRAINS, DIFFICULT, COVER, SQUARE_M, tokenAt, extentOf } from '../../utils/battlemap';
import { zoneCells } from '../../utils/battleAreas';

const metres = squares => `${String(squares * SQUARE_M).replace('.', ',')} m`;
const initials = name => String(name || '?').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();

/**
 * The battle map of a fight (see utils/battlemap.js): obstacles, difficult
 * terrain, lasting zones, the DM's traps (hidden ones only reach the DM's screen;
 * a sprung one is seen by everyone), every creature (big ones over several squares), the
 * squares the hero whose turn it is can reach (orange: leaving an enemy's reach
 * there lets it make an opportunity attack) and the enemies in reach.
 * Tap a reachable square to move (an orange one asks for a second tap); tap an
 * enemy to target it. While aiming an area spell (`aim`), every tap picks where
 * the template goes instead.
 * @param choices  mapChoices() from encounter.js for the hero whose turn it is, or null
 * @param onMove   (cell) => void, or null when the player can't move now
 * @param aim      null, or { range: {x,y}[] | null, cells: {x,y}[] | null, at: {x,y} | null, onAim: (cell) => void }
 *   range: squares within the spell's range; cells: the squares the area would cover
 * @param editor   the DM placing creatures or traps: null, or { onCell: (cell) => void, selected: uid | null }
 *   (every tap goes to onCell)
 * @param onSelectHero  (uid) => void: tapping a hero picks it (the DM playing a creature), or null
 * @param fit      true: the board takes the room its parent leaves (as big as fits in its width and
 *   height, so the whole fight stays on screen); false: as wide as the column, up to 28rem
 */
export default function BattleMap({ encounter, heroes, choices, turnUid, targetUid, onSelectTarget, onMove, nameOf, aim = null, editor = null, onSelectHero = null, fit = false }) {
  const map = encounter.map;
  const [armed, setArmed] = useState(null);
  if (!map) return null;
  const size = map.size;
  const cellOf = (x, y) => y * size + x;
  const obstacles = new Map(map.obstacles.map(o => [cellOf(o.x, o.y), o]));
  const rough = new Map((map.difficult || []).map(d => [cellOf(d.x, d.y), d]));
  const traps = new Map((encounter.traps || []).map(t => [cellOf(t.x, t.y), t]));
  const zoned = new Map();
  (encounter.zones || []).forEach(z => zoneCells(map, z).forEach(c => zoned.set(cellOf(c.x, c.y), z)));
  const reachable = new Map((onMove && choices && !aim ? choices.cells : []).map(c => [cellOf(c.x, c.y), c]));
  const inRange = new Set((aim?.range || []).map(c => cellOf(c.x, c.y)));
  const inArea = new Set((aim?.cells || []).map(c => cellOf(c.x, c.y)));
  const inReach = choices?.inReach || {};
  const heroOf = uid => heroes.find(h => (h.id || 'player') === uid);
  const enemyOf = uid => encounter.enemies.find(e => e.uid === uid);
  const tokens = Object.entries(map.tokens).map(([uid, t]) => ({ uid, ...t, n: extentOf(t) }));

  const tapCell = (x, y) => {
    if (aim) { aim.onAim({ x, y }); return; }
    if (editor) { editor.onCell({ x, y }); return; }
    const k = cellOf(x, y);
    const uid = tokenAt(map, { x, y });
    if (uid && map.tokens[uid].side === 'enemy') { onSelectTarget?.(uid); return; }
    if (uid && map.tokens[uid].side === 'hero' && onSelectHero) { onSelectHero(uid); return; }
    const spot = reachable.get(k);
    if (!spot) { setArmed(null); return; }
    if (spot.provokes.length && armed !== k) { setArmed(k); return; }
    setArmed(null);
    onMove({ x, y });
  };
  const armedSpot = armed != null ? reachable.get(armed) : null;

  return (
    <div className={fit ? 'flex-1 min-h-0 flex flex-col gap-1.5' : 'space-y-1.5'}>
      {/* With `fit`, the box measures the free room (size containment): the board is the biggest
          square that fits in it with room left for the legend under it */}
      <div className={fit ? 'flex-1 min-h-0 [container-type:size] flex flex-col items-center gap-1.5' : 'space-y-1.5'}>
      <div className={`relative mx-auto aspect-square shrink-0 ${fit ? 'w-[min(100cqw,calc(100cqh-3.5rem))]' : 'w-full max-w-[28rem]'}`}>
        <div
          className="grid w-full h-full rounded-lg overflow-hidden border border-stone-700 bg-[#1a1712] select-none"
          style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}
          role="grid"
          aria-label={`Tablero de combate: ${TERRAINS[map.terrain]?.name || 'campo'}`}
        >
          {Array.from({ length: size * size }, (_, k) => {
            const x = k % size;
            const y = Math.floor(k / size);
            const obstacle = obstacles.get(k);
            const difficult = rough.get(k);
            const zone = zoned.get(k);
            const trap = traps.get(k);
            const uid = tokenAt(map, { x, y });
            const spot = reachable.get(k);
            const enemy = uid && map.tokens[uid].side === 'enemy' ? enemyOf(uid) : null;
            const hero = uid && map.tokens[uid].side === 'hero' ? heroOf(uid) : null;
            const reach = enemy ? inReach[enemy.uid] : null;
            const down = hero && hero.hp <= 0;
            const parts = [];
            if (obstacle) parts.push(`${OBSTACLES[obstacle.kind]?.name}${OBSTACLES[obstacle.kind]?.low ? ' (bajo: media cobertura)' : ' (da cobertura)'}`);
            if (uid) parts.push(`${nameOf(uid)}${down ? ' (inconsciente)' : ''}${reach ? (reach.disadvantage ? ', a tu alcance con desventaja' : ', a tu alcance') : ''}${reach?.cover ? ` (${COVER[reach.cover].name})` : ''}`);
            if (difficult) parts.push(`${DIFFICULT[difficult.kind]?.name}: terreno difícil`);
            if (zone) parts.push(`zona de ${zone.name}`);
            if (trap) parts.push(trap.sprung ? `trampa ya saltada: ${trap.trap?.name || 'trampa'}` : `trampa oculta (solo la ves tú): ${trap.trap?.name || 'trampa'}`);
            if (aim && inArea.has(k)) parts.push('dentro del área');
            if (spot) parts.push(`Moverte aquí (${metres(spot.steps)})${spot.provokes.length ? `: provoca ataque de oportunidad de ${spot.provokes.map(nameOf).join(', ')}` : ''}`);
            const label = parts.length ? parts.join(' · ') : `Casilla ${x + 1}, ${y + 1}`;
            const tint = aim
              ? (inArea.has(k) ? 'bg-orange-500/45' : inRange.has(k) ? 'bg-sky-400/10' : 'bg-black/30')
              : spot ? (spot.provokes.length ? (armed === k ? 'bg-orange-500/50' : 'bg-orange-500/25') : 'bg-emerald-500/20 hover:bg-emerald-500/35')
                : zone ? 'bg-fuchsia-600/25'
                  : difficult ? 'bg-amber-900/35'
                    : ((x + y) % 2 ? 'bg-white/[0.02]' : '');
            return (
              <button
                key={k}
                type="button"
                role="gridcell"
                title={label}
                aria-label={label}
                onClick={() => tapCell(x, y)}
                disabled={!aim && !editor && !uid && !spot}
                className={`relative flex items-center justify-center border-[0.5px] border-stone-800/60 ${fit ? 'text-[clamp(9px,2.6cqmin,20px)]' : 'text-[clamp(9px,2.6vw,14px)]'} leading-none ${tint} ${aim && inRange.has(k) ? 'cursor-crosshair' : ''} disabled:cursor-default`}
              >
                {obstacle && <span aria-hidden="true" className="opacity-80">{OBSTACLES[obstacle.kind]?.icon}</span>}
                {!obstacle && difficult && !uid && <span aria-hidden="true" className="opacity-45 text-[0.7em]">{DIFFICULT[difficult.kind]?.icon}</span>}
                {zone && !uid && !obstacle && <span aria-hidden="true" className="absolute inset-0 border border-fuchsia-400/40" />}
                {trap && !uid && <span aria-hidden="true" className={`absolute inset-0 flex items-center justify-center text-[0.8em] ${trap.sprung ? 'opacity-90' : 'opacity-60 bg-violet-700/25 border border-dashed border-violet-400/60'}`}>{trap.sprung ? '⚠️' : '⚙️'}</span>}
                {aim?.at && aim.at.x === x && aim.at.y === y && <span aria-hidden="true" className="absolute inset-0 ring-2 ring-inset ring-orange-300" />}
              </button>
            );
          })}
        </div>
        {/* Creatures over the squares (a big one covers several) */}
        <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
          {tokens.map(t => {
            const hero = t.side === 'hero' ? heroOf(t.uid) : null;
            const enemy = t.side === 'enemy' ? enemyOf(t.uid) : null;
            const reach = enemy ? inReach[enemy.uid] : null;
            const down = hero && hero.hp <= 0;
            const caught = aim && inArea.size && Array.from({ length: t.n * t.n }, (_, i) => cellOf(t.x + (i % t.n), t.y + Math.floor(i / t.n))).some(k => inArea.has(k));
            return (
              <div
                key={t.uid}
                className="absolute flex items-center justify-center"
                style={{ left: `${(t.x / size) * 100}%`, top: `${(t.y / size) * 100}%`, width: `${(t.n / size) * 100}%`, height: `${(t.n / size) * 100}%` }}
              >
                <span
                  className={`relative w-[84%] h-[84%] rounded-full flex items-center justify-center font-bold border-2 ${t.n > 1 ? (fit ? 'text-[clamp(10px,3.2cqmin,22px)]' : 'text-[clamp(10px,3.2vw,16px)]') : (fit ? 'text-[clamp(7px,2.2cqmin,15px)]' : 'text-[clamp(7px,2.1vw,11px)]')} ${
                    t.side === 'hero'
                      ? `bg-sky-800 text-sky-50 ${down ? 'opacity-50 grayscale' : ''}`
                      : 'bg-red-900 text-red-50'
                  } ${
                    caught ? 'border-orange-300 ring-2 ring-orange-400/80'
                      : editor?.selected === t.uid ? 'border-violet-300 ring-2 ring-violet-400/80'
                      : t.uid === turnUid ? 'border-amber-300 ring-2 ring-amber-400/60'
                        : t.uid === targetUid ? 'border-yellow-200 ring-2 ring-yellow-300/70'
                          : reach ? (reach.disadvantage ? 'border-amber-500' : 'border-emerald-400')
                            : t.side === 'hero' ? 'border-sky-400/60' : 'border-red-500/60'
                  }`}
                >
                  {down ? '💤' : initials(hero?.name || enemy?.baseName || enemy?.name)}
                  {reach?.cover && <span className="absolute -top-0.5 -right-0.5 text-[0.75em]">🛡️</span>}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <p className={`text-[10px] text-stone-400 text-center leading-snug ${fit ? 'w-[min(100cqw,calc(100cqh-3.5rem))]' : ''}`}>
        {TERRAINS[map.terrain]?.name} · casillas de 1,5 m{(map.difficult || []).length ? ' · marrón: terreno difícil (mover cuesta el doble)' : ''}{(encounter.zones || []).length ? ' · morado: zona de un conjuro' : ''}
        {aim ? ' · azul: alcance del conjuro; naranja: lo que cubre el área' : ''}
        {!aim && choices && onMove ? ` · te quedan ${metres(choices.left)} de movimiento${choices.dashed ? ' (corriendo)' : ''}${choices.disengaged ? ' · retirada: sin ataques de oportunidad' : ''}` : ''}
        {!aim && choices && onMove ? ' · verde: puedes ir; naranja: provoca ataque de oportunidad; borde verde: a tu alcance (ámbar, con desventaja); 🛡️: tiene cobertura' : ''}
      </p>
      </div>
      {armedSpot && !aim && (
        <p className="text-[11px] text-orange-200 text-center" role="status">
          Si vas ahí, {armedSpot.provokes.map(nameOf).join(' y ')} {armedSpot.provokes.length > 1 ? 'te atacarán' : 'te atacará'} al alejarte. Pulsa otra vez la casilla para moverte.
        </p>
      )}
    </div>
  );
}
