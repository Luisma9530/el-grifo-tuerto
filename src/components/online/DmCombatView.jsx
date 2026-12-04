import React, { useState } from 'react';
import { Drama, Bot, Trash2, Plus, Minus, Flag, Footprints, Wind, Undo2, Move, Swords, Sparkles } from 'lucide-react';
import CombatView from '../game/CombatView';
import EncounterBuilder from '../game/EncounterBuilder';
import TrapPicker from './TrapPicker';
import { dmEnemyChoices, dmControls, activeEnemies } from '../../utils/encounter';
import { tokenAt } from '../../utils/battlemap';

const button = 'px-2 py-1 rounded-lg border text-[11px] font-semibold disabled:opacity-40';

/**
 * The combat screen of a human DM (see utils/dmCombat.js and the DM's section of
 * encounter.js): the fight as everybody sees it plus the DM's tools under the
 * board. The DM sees every creature's hit points and the hidden traps; plays the
 * creatures they took (their moves on the board, their actions and spells, end of turn) and
 * gives them back to the AI; adds reinforcements, takes a creature out, changes
 * its hit points, moves it elsewhere, hides traps and ends the fight. When it is
 * over, the DM picks who carries the items of the loot.
 *
 * ops: { act(action), control(uid, byDm), reinforce(groups), remove(uid), hp(uid, amount), end(outcome),
 *        place(uid, cell), placeTrap(cell, trap), removeTrap(id), saveEvent(trap) } — each returns { ok, error? }
 * onFinish(receiverId): close a finished fight; the other props are CombatView's
 */
export default function DmCombatView({ encounter, heroes, world, ops, events = [], onFinish, ...rest }) {
  const [tool, setTool] = useState(null); // null | 'place' | 'trap'
  const [selected, setSelected] = useState(null);
  const [trap, setTrap] = useState(null);
  const [targetUid, setTargetUid] = useState(null);
  const [amounts, setAmounts] = useState({});
  const [reinforcing, setReinforcing] = useState(false);
  const [ending, setEnding] = useState(false);
  const [lootTo, setLootTo] = useState(encounter.returnTo || null);
  const [error, setError] = useState(null);
  const [casting, setCasting] = useState(null); // { uid, id }: the spell the DM is casting with its creature
  const [castTargets, setCastTargets] = useState([]);
  const [healUid, setHealUid] = useState(null);
  const over = encounter.status !== 'active';
  const choices = over ? null : dmEnemyChoices(encounter, heroes);
  const turnEnemy = choices ? encounter.enemies.find(e => e.uid === choices.uid) : null;
  const fighters = heroes.filter(h => (encounter.heroIds || []).includes(h.id));
  const targets = fighters.filter(h => h.hp > 0 && !(encounter.escaped || []).includes(h.id));
  const target = targets.find(h => h.id === targetUid) || targets.find(h => choices?.inReach[h.id]?.length) || targets[0] || null;
  const run = (res) => {
    setError(res?.ok === false ? res.error : null);
    return res;
  };
  // A spell of the creature the DM plays (see dmEnemySpell in encounter.js)
  const spell = casting && casting.uid === choices?.uid ? choices.spells.find(s => s.id === casting.id) || null : null;
  const cast = extra => {
    const res = run(ops.act({ type: 'spell', spellId: spell.id, ...extra }));
    if (res?.ok) { setCasting(null); setCastTargets([]); }
  };

  // The board: placing a creature or a trap, or the moves of the creature the DM plays
  let board = null;
  if (!over && tool === 'place') {
    board = {
      editor: {
        selected,
        onCell: cell => {
          const uid = tokenAt(encounter.map, cell);
          if (uid && encounter.map.tokens[uid].side === 'enemy') { setSelected(uid); setError(null); return; }
          if (!selected) { setError('Pulsa primero la criatura que quieres mover.'); return; }
          run(ops.place(selected, cell));
        }
      }
    };
  } else if (!over && tool === 'trap') {
    board = {
      editor: {
        selected: null,
        onCell: cell => {
          const there = (encounter.traps || []).find(t => !t.sprung && t.x === cell.x && t.y === cell.y);
          if (there) { run(ops.removeTrap(there.id)); return; }
          if (!trap) { setError('Elige primero la trampa.'); return; }
          run(ops.placeTrap(cell, trap));
        }
      }
    };
  } else if (choices && spell?.aim) {
    board = { editor: { selected: null, onCell: cell => cast({ aim: cell }) } };
  } else if (choices) {
    board = {
      choices: { left: choices.left, cells: choices.cells, inReach: {}, dashed: choices.dashed, disengaged: choices.disengaged },
      onMove: cell => run(ops.act({ type: 'move', to: cell })),
      turnUid: choices.uid,
      onSelectHero: setTargetUid
    };
  }

  const reach = target ? choices?.inReach[target.id] || [] : [];
  const panel = (
    <section className="max-w-[28rem] mx-auto rounded-xl border border-violet-800/60 bg-violet-950/20 p-2.5 space-y-2 text-xs text-stone-200" aria-label="Herramientas del DM">
      <h3 className="font-cinzel font-bold text-violet-100 flex items-center gap-1.5"><Drama className="w-3.5 h-3.5" /> Tú diriges el combate</h3>

      {choices && turnEnemy && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-950/20 p-2 space-y-1.5">
          <p className="text-amber-100 font-semibold">Turno de {turnEnemy.name} · lo llevas tú</p>
          <p className="text-[11px] text-stone-300">
            {choices.left ? `Muévelo pulsando una casilla verde (le quedan ${String(choices.left * 1.5).replace('.', ',')} m).` : 'Ya no le queda movimiento.'}
            {choices.actionUsed ? ' Ya ha usado su acción.' : ' Luego elige objetivo y acción.'}
          </p>
          {!choices.actionUsed && (
            <>
              <label className="flex items-center gap-1.5">Objetivo
                <select value={target?.id || ''} onChange={e => setTargetUid(e.target.value)} className="flex-1 bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1">
                  {targets.map(h => <option key={h.id} value={h.id}>{h.name}{choices.inReach[h.id]?.length ? '' : ' (fuera de alcance)'}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-1 gap-1">
                {choices.actions.map(a => (
                  <button key={a.id} type="button" disabled={!target || !a.ready || !reach.includes(a.id)}
                    onClick={() => run(ops.act({ type: 'attack', actionId: a.id, targetUid: target.id }))}
                    className="text-left px-2 py-1 rounded bg-[#1b1420] border border-stone-800 hover:border-red-600/60 disabled:opacity-40">
                    <Swords className="w-3 h-3 inline -mt-0.5 mr-1 text-red-300" />{a.name}
                    <span className="text-stone-500">{!a.ready ? ' · sin recargar' : !reach.includes(a.id) ? ' · fuera de alcance' : ''}</span>
                  </button>
                ))}
              </div>
            </>
          )}
          {choices.spells.length > 0 && (
            <div className="space-y-1" aria-label="Conjuros">
              <p className="text-[11px] text-sky-200 flex items-center gap-1"><Sparkles className="w-3 h-3" /> Conjuros (CD {choices.spells[0].dc})</p>
              {choices.spells.map(s => {
                const spent = s.bonus ? choices.bonusUsed : choices.actionUsed;
                return (
                  <button key={s.id} type="button" disabled={s.left <= 0 || spent} aria-pressed={spell?.id === s.id}
                    onClick={() => { setCasting(spell?.id === s.id ? null : { uid: choices.uid, id: s.id }); setCastTargets([]); setHealUid(choices.uid); setError(null); }}
                    className={`w-full text-left px-2 py-1 rounded border disabled:opacity-40 ${spell?.id === s.id ? 'bg-sky-950/50 border-sky-500' : 'bg-[#1b1420] border-stone-800 hover:border-sky-600/60'}`}>
                    {s.name}
                    <span className="text-stone-500"> · {s.left} {s.left === 1 ? 'uso' : 'usos'}{s.bonus ? ' · acción adicional' : ''}{s.area ? ` · ${s.area}` : ''}{s.save ? ` · salvación de ${s.save.toUpperCase()}` : ''}</span>
                  </button>
                );
              })}
              {spell && spell.kind === 'heal' && (
                <div className="flex items-center gap-1">
                  <select value={healUid || choices.uid} onChange={e => setHealUid(e.target.value)} aria-label="A quién cura" className="flex-1 bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1">
                    {activeEnemies(encounter).map(e => <option key={e.uid} value={e.uid}>{e.uid === choices.uid ? `${e.name} (a sí mismo)` : e.name} · {e.hp}/{e.maxHp} PG</option>)}
                  </select>
                  <button type="button" onClick={() => cast({ targetUid: healUid || choices.uid })} className={`${button} bg-sky-700 border-sky-500 text-white`}>Lanzar</button>
                </div>
              )}
              {spell && spell.kind !== 'heal' && spell.aim && <p className="text-[11px] text-sky-200">Pulsa en el tablero dónde lo lanza ({spell.area}). Alcanza a todos los que estén dentro, también a sus aliados.</p>}
              {spell && spell.kind !== 'heal' && !spell.aim && !spell.targets && (
                <button type="button" onClick={() => cast({})} className={`${button} bg-sky-700 border-sky-500 text-white`}>Lanzar ({spell.area || 'a su alrededor'})</button>
              )}
              {spell && spell.targets > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] text-sky-200">{spell.targets === 1 ? 'Elige a qué héroe:' : `Elige a quién alcanza (hasta ${spell.targets}):`}</p>
                  <div className="flex flex-wrap gap-1">
                    {targets.map(h => {
                      const on = castTargets.includes(h.id);
                      return (
                        <button key={h.id} type="button" aria-pressed={on}
                          onClick={() => setCastTargets(spell.targets === 1 ? [h.id] : on ? castTargets.filter(id => id !== h.id) : [...castTargets, h.id].slice(-spell.targets))}
                          className={`${button} ${on ? 'bg-sky-700 border-sky-500 text-white' : 'border-stone-700 text-stone-300'}`}>{h.name}</button>
                      );
                    })}
                  </div>
                  <button type="button" disabled={!castTargets.length} onClick={() => cast({ targetUids: castTargets })} className={`${button} bg-sky-700 border-sky-500 text-white`}>Lanzar</button>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-1">
            <button type="button" disabled={choices.actionUsed} onClick={() => run(ops.act({ type: 'dash' }))} className={`${button} border-emerald-800 text-emerald-200`}><Wind className="w-3 h-3 inline mr-0.5" />Correr</button>
            <button type="button" disabled={choices.actionUsed || choices.disengaged} onClick={() => run(ops.act({ type: 'disengage' }))} className={`${button} border-teal-800 text-teal-200`}><Undo2 className="w-3 h-3 inline mr-0.5" />Retirada</button>
            {choices.held && (
              <button type="button" disabled={choices.actionUsed} onClick={() => run(ops.act({ type: 'escape' }))} title={`Prueba de Fuerza o Destreza contra CD ${choices.held.dc}`} className={`${button} border-orange-800 text-orange-200`}>Liberarse (CD {choices.held.dc})</button>
            )}
            <button type="button" onClick={() => run(ops.act({ type: 'endTurn' }))} className={`${button} bg-amber-600 border-amber-500 text-stone-950`}>Terminar su turno</button>
          </div>
        </div>
      )}

      {/* Every creature: its real hit points, who plays it, take it out */}
      <ul className="space-y-1" aria-label="Criaturas">
        {activeEnemies(encounter).map(e => {
          const mine = dmControls(encounter, e.uid);
          const amount = amounts[e.uid] ?? '';
          const changeHp = sign => {
            const n = Math.abs(Math.round(Number(amount) || 0));
            if (n) run(ops.hp(e.uid, sign * n));
          };
          return (
            <li key={e.uid} className="p-1.5 rounded border border-stone-800 bg-black/20 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-stone-100 truncate">{e.name}</span>
                <span className="font-mono text-stone-400 shrink-0">{e.hp}/{e.maxHp} PG · CA {e.ac}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <button type="button" onClick={() => run(ops.control(e.uid, !mine))}
                  className={`${button} ${mine ? 'bg-violet-700 border-violet-500 text-white' : 'border-stone-700 text-stone-300'}`}
                  title={mine ? 'Devuélvesela a la IA' : 'Juega tú sus turnos'}>
                  {mine ? <><Drama className="w-3 h-3 inline mr-0.5" />La llevas tú</> : <><Bot className="w-3 h-3 inline mr-0.5" />IA</>}
                </button>
                <input type="number" min={1} value={amount} onChange={ev => setAmounts(a => ({ ...a, [e.uid]: ev.target.value }))} aria-label={`PG para ${e.name}`} placeholder="PG"
                  className="w-12 bg-[#1a1523] border border-stone-700 rounded px-1 py-0.5" />
                <button type="button" onClick={() => changeHp(-1)} className={`${button} border-red-900 text-red-200`} title="Dañar"><Minus className="w-3 h-3" /></button>
                <button type="button" onClick={() => changeHp(1)} className={`${button} border-emerald-900 text-emerald-200`} title="Curar"><Plus className="w-3 h-3" /></button>
                <button type="button" onClick={() => run(ops.remove(e.uid))} className={`${button} border-stone-700 text-stone-400 ml-auto`} title="Quitarla del combate (no da PX)">
                  <Trash2 className="w-3 h-3 inline mr-0.5" />Quitar
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap gap-1">
        <button type="button" onClick={() => setReinforcing(true)} className={`${button} border-red-800 text-red-200`}><Plus className="w-3 h-3 inline mr-0.5" />Refuerzos</button>
        <button type="button" aria-pressed={tool === 'place'} onClick={() => { setTool(tool === 'place' ? null : 'place'); setSelected(null); setError(null); }}
          className={`${button} ${tool === 'place' ? 'bg-violet-700 border-violet-500 text-white' : 'border-violet-800 text-violet-200'}`}><Move className="w-3 h-3 inline mr-0.5" />Recolocar criaturas</button>
        <button type="button" aria-pressed={tool === 'trap'} onClick={() => { setTool(tool === 'trap' ? null : 'trap'); setError(null); }}
          className={`${button} ${tool === 'trap' ? 'bg-violet-700 border-violet-500 text-white' : 'border-violet-800 text-violet-200'}`}>⚙️ Trampa oculta</button>
        <button type="button" onClick={() => setEnding(e => !e)} className={`${button} border-amber-700 text-amber-200 ml-auto`}><Flag className="w-3 h-3 inline mr-0.5" />Terminar combate</button>
      </div>
      {tool === 'place' && <p className="text-[11px] text-violet-200">Pulsa una criatura en el tablero y luego la casilla libre donde la quieres (sin gastar movimiento ni provocar ataques).</p>}
      {tool === 'trap' && (
        <div className="space-y-1">
          <p className="text-[11px] text-violet-200">Pulsa una casilla libre para esconder la trampa (solo tú la ves; salta cuando un héroe la pisa). Pulsa una trampa para quitarla.</p>
          <TrapPicker value={trap} onChange={setTrap} events={events} onSaveEvent={ops.saveEvent} />
        </div>
      )}
      {ending && (
        <div className="flex flex-wrap items-center gap-1 p-2 rounded-lg border border-amber-800/60 bg-amber-950/20">
          <span className="text-amber-100">¿Cómo acaba?</span>
          <button type="button" onClick={() => { run(ops.end('victory')); setEnding(false); }} className={`${button} bg-emerald-700 border-emerald-500 text-white`}>Victoria: el resto se retira</button>
          <button type="button" onClick={() => { run(ops.end('fled')); setEnding(false); }} className={`${button} border-stone-600 text-stone-200`}><Footprints className="w-3 h-3 inline mr-0.5" />El grupo se retira</button>
          <button type="button" onClick={() => { run(ops.end('truce')); setEnding(false); }} className={`${button} border-sky-700 text-sky-200`} title="Nadie gana: sin PX ni botín; las criaturas que quedan se marchan y los héroes siguen como están">🕊️ Tregua</button>
        </div>
      )}
      {error && <p className="text-red-300" role="alert">{error}</p>}
    </section>
  );

  const lootPicker = over && encounter.status === 'victory' && fighters.length > 1 ? (
    <label className="flex items-center gap-1.5 text-xs text-stone-300">Objetos del botín para
      <select value={lootTo || fighters[0].id} onChange={e => setLootTo(e.target.value)} className="bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100">
        {fighters.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
      </select>
    </label>
  ) : null;

  return (
    <>
      <CombatView
        {...rest}
        encounter={encounter}
        heroes={heroes}
        onFinish={() => onFinish(fighters.some(h => h.id === lootTo) ? lootTo : fighters[0]?.id || null)}
        dmPanel={over ? null : panel}
        board={board}
        turnNote={turnEnemy ? `Turno de ${turnEnemy.name} · lo llevas tú` : null}
        endActions={<>{lootPicker}{rest.endActions}</>}
      />
      {reinforcing && (
        <EncounterBuilder
          character={heroes[0]}
          party={fighters.length ? fighters : heroes}
          world={world}
          allowElite
          initialGroups={[]}
          startLabel="Que lleguen"
          note="Refuerzos: entran ya en el combate, con su iniciativa. Aparecen en el lado de los enemigos; luego puedes recolocarlos."
          onStart={groups => { run(ops.reinforce(groups)); setReinforcing(false); }}
          onClose={() => setReinforcing(false)}
        />
      )}
    </>
  );
}
