import React, { useState } from 'react';
import { OBSTACLES, TERRAINS, SQUARE_M } from '../../utils/battlemap';

const metres = squares => `${String(squares * SQUARE_M).replace('.', ',')} m`;
const initials = name => String(name || '?').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();

/**
 * The battle map of a fight (see utils/battlemap.js): obstacles, every creature,
 * the squares the hero whose turn it is can reach (orange: leaving an enemy's reach
 * there lets it make an opportunity attack) and the enemies in reach.
 * Tap a reachable square to move (an orange one asks for a second tap); tap an
 * enemy to target it.
 * @param choices  mapChoices() from encounter.js for the hero whose turn it is, or null
 * @param onMove   (cell) => void, or null when the player can't move now
 */
export default function BattleMap({ encounter, heroes, choices, turnUid, targetUid, onSelectTarget, onMove, nameOf }) {
  const map = encounter.map;
  const [armed, setArmed] = useState(null);
  if (!map) return null;
  const size = map.size;
  const cellOf = (x, y) => y * size + x;
  const obstacles = new Map(map.obstacles.map(o => [cellOf(o.x, o.y), o]));
  const tokens = new Map(Object.entries(map.tokens).map(([uid, t]) => [cellOf(t.x, t.y), { uid, ...t }]));
  const reachable = new Map((onMove && choices ? choices.cells : []).map(c => [cellOf(c.x, c.y), c]));
  const inReach = choices?.inReach || {};
  const heroOf = uid => heroes.find(h => (h.id || 'player') === uid);
  const enemyOf = uid => encounter.enemies.find(e => e.uid === uid);

  const tapCell = (x, y) => {
    const k = cellOf(x, y);
    const token = tokens.get(k);
    if (token?.side === 'enemy') { onSelectTarget?.(token.uid); return; }
    const spot = reachable.get(k);
    if (!spot) { setArmed(null); return; }
    if (spot.provokes.length && armed !== k) { setArmed(k); return; }
    setArmed(null);
    onMove({ x, y });
  };
  const armedSpot = armed != null ? reachable.get(armed) : null;

  return (
    <div className="space-y-1.5">
      <div
        className="grid w-full max-w-[28rem] mx-auto aspect-square rounded-lg overflow-hidden border border-stone-700 bg-[#1a1712] select-none"
        style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}
        role="grid"
        aria-label={`Tablero de combate: ${TERRAINS[map.terrain]?.name || 'campo'}`}
      >
        {Array.from({ length: size * size }, (_, k) => {
          const x = k % size;
          const y = Math.floor(k / size);
          const obstacle = obstacles.get(k);
          const token = tokens.get(k);
          const spot = reachable.get(k);
          const hero = token?.side === 'hero' ? heroOf(token.uid) : null;
          const enemy = token?.side === 'enemy' ? enemyOf(token.uid) : null;
          const reach = enemy ? inReach[enemy.uid] : null;
          const down = hero && hero.hp <= 0;
          const label = obstacle ? OBSTACLES[obstacle.kind]?.name
            : token ? `${nameOf(token.uid)}${down ? ' (inconsciente)' : ''}${reach ? (reach.disadvantage ? ', a tu alcance con desventaja' : ', a tu alcance') : ''}`
              : spot ? `Moverte aquí (${metres(spot.steps)})${spot.provokes.length ? `: provoca ataque de oportunidad de ${spot.provokes.map(nameOf).join(', ')}` : ''}`
                : `Casilla ${x + 1}, ${y + 1}`;
          const tint = spot ? (spot.provokes.length ? (armed === k ? 'bg-orange-500/50' : 'bg-orange-500/25') : 'bg-emerald-500/20 hover:bg-emerald-500/35') : ((x + y) % 2 ? 'bg-white/[0.02]' : '');
          return (
            <button
              key={k}
              type="button"
              role="gridcell"
              title={label}
              aria-label={label}
              onClick={() => tapCell(x, y)}
              disabled={!token && !spot}
              className={`relative flex items-center justify-center border-[0.5px] border-stone-800/60 text-[clamp(9px,2.6vw,14px)] leading-none ${tint} disabled:cursor-default`}
            >
              {obstacle && <span aria-hidden="true" className="opacity-80">{OBSTACLES[obstacle.kind]?.icon}</span>}
              {token && (
                <span
                  aria-hidden="true"
                  className={`w-[84%] h-[84%] rounded-full flex items-center justify-center font-bold text-[clamp(7px,2.1vw,11px)] border-2 ${
                    token.side === 'hero'
                      ? `bg-sky-800 text-sky-50 ${down ? 'opacity-50 grayscale' : ''}`
                      : 'bg-red-900 text-red-50'
                  } ${
                    token.uid === turnUid ? 'border-amber-300 ring-2 ring-amber-400/60'
                      : token.uid === targetUid ? 'border-yellow-200 ring-2 ring-yellow-300/70'
                        : reach ? (reach.disadvantage ? 'border-amber-500' : 'border-emerald-400')
                          : token.side === 'hero' ? 'border-sky-400/60' : 'border-red-500/60'
                  }`}
                >
                  {down ? '💤' : initials(hero?.name || enemy?.baseName || enemy?.name)}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="text-[10px] text-stone-400 text-center leading-snug">
        {TERRAINS[map.terrain]?.name} · casillas de 1,5 m
        {choices && onMove ? ` · te quedan ${metres(choices.left)} de movimiento${choices.dashed ? ' (corriendo)' : ''}${choices.disengaged ? ' · retirada: sin ataques de oportunidad' : ''}` : ''}
        {choices && onMove ? ' · verde: puedes ir; naranja: provoca ataque de oportunidad; borde verde: a tu alcance (ámbar, con desventaja)' : ''}
      </p>
      {armedSpot && (
        <p className="text-[11px] text-orange-200 text-center" role="status">
          Si vas ahí, {armedSpot.provokes.map(nameOf).join(' y ')} {armedSpot.provokes.length > 1 ? 'te atacarán' : 'te atacará'} al alejarte. Pulsa otra vez la casilla para moverte.
        </p>
      )}
    </div>
  );
}
