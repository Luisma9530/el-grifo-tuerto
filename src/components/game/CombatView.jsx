import React, { useEffect, useRef, useState } from 'react';
import { FlaskConical, Footprints, Shield, Skull, Swords, Wand2, Heart, Flag, Hand, Unlock, Brain, Zap, Wind, Undo2 } from 'lucide-react';
import { attackOptions, damageLabel, rageBonus } from '../../utils/combat';
import { spellRows, spellSummary, spellCures } from '../../utils/spellcasting';
import { formatModifier } from '../../utils/characterBuilder';
import { activeEnemies, isPlayerTurn, escapableCondition, escapeBonus, currentHeroUid, concentrationOf, openingPending, OFFENSIVE_KINDS, mapChoices, areaSpellOf, areaPreview } from '../../utils/encounter';
import { rangeCells, describeArea, needsAim } from '../../utils/battleAreas';
import { positionOf } from '../../utils/battlemap';
import BattleMap from './BattleMap';
import { withoutHiddenTraps } from '../../utils/dmFightView';
import { speedZeroReason, conditionName } from '../../utils/conditions';
import ConditionBadges from './ConditionBadges';
import { normalizeEquipment, fleeDC } from '../../utils/equipment';
import EquipmentPanel from './EquipmentPanel';
import { healingDice, curingEffect, describeCuringEffect } from '../../utils/items';

const LOG_COLORS = {
  info: 'text-stone-400', hit: 'text-emerald-300', crit: 'text-emerald-200 font-semibold', miss: 'text-stone-400',
  heal: 'text-sky-300', down: 'text-amber-300 font-semibold', morale: 'text-amber-200', end: 'text-amber-100 font-semibold',
  enemyHit: 'text-red-300', enemyCrit: 'text-red-200 font-semibold', enemyMiss: 'text-stone-500',
  duncan: 'text-amber-100/90 italic font-serif', injury: 'text-red-400 font-bold',
  condition: 'text-fuchsia-300', conditionEnd: 'text-teal-300', herodown: 'text-red-300 font-semibold',
  surprise: 'text-orange-300 font-semibold', opening: 'text-yellow-200 font-semibold',
  tactic: 'text-orange-200/80 italic', enemyHeal: 'text-rose-300', enemySpell: 'text-red-300 font-semibold',
  move: 'text-stone-500', flee: 'text-amber-200 font-semibold', trap: 'text-violet-300 font-semibold'
};

const ACTION_TABS = [
  { id: 'attacks', label: 'Atacar', icon: Swords },
  { id: 'spells', label: 'Conjuros', icon: Wand2 },
  { id: 'gear', label: 'Equipo', icon: Hand },
  { id: 'other', label: 'Otras', icon: Shield }
];

/**
 * Change what the hero holds. House rule: it takes the whole turn, so the
 * choice is staged here and confirmed with one button.
 */
function SwapGear({ character, disabled, onSwap }) {
  const current = normalizeEquipment(character);
  const [draft, setDraft] = useState(current);
  const changed = draft.hands.main !== current.hands.main || draft.hands.off !== current.hands.off;
  return (
    <div className="space-y-2">
      <EquipmentPanel character={draft} onChange={setDraft} showLimbs={false} lockArmor="La armadura no se cambia en mitad de un combate." />
      <div className="flex items-center gap-2">
        <button disabled={disabled || !changed} onClick={() => onSwap(draft.hands)}
          className="flex-1 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:bg-stone-800 disabled:text-stone-500 text-stone-950 text-xs font-bold">
          Cambiar de equipo · gasta tu acción
        </button>
        {changed && (
          <button onClick={() => setDraft(current)} className="px-3 py-2 rounded-lg border border-stone-700 text-stone-300 text-xs">Deshacer</button>
        )}
      </div>
    </div>
  );
}

/**
 * Room for the side-by-side layout: the fight's own box (not the window, since the
 * columns of the game screen take part of it) must be at least this big.
 */
const WIDE_LAYOUT = { width: 700, height: 430 };
// The right-hand column of that layout: who fights, the log and the actions
const sideWidth = 'w-[clamp(20rem,45%,36rem)]';

/** True while the element is big enough for the side-by-side layout (false without ResizeObserver). */
function useWideLayout(ref) {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const check = () => setWide(el.clientWidth >= WIDE_LAYOUT.width && el.clientHeight >= WIDE_LAYOUT.height);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return wide;
}

const STATUS_LABELS = { dead: 'Abatido', fled: 'Ha huido', surrendered: 'Se ha rendido' };

/** Caught off guard at the start of the fight (shown during the first round). */
function SurprisedBadge() {
  return (
    <span className="inline-flex items-center rounded border border-orange-500/60 bg-orange-950/40 px-1.5 py-0.5 text-[10px] font-semibold text-orange-200"
      title="No lo vio venir: tiró la iniciativa con desventaja.">
      😱 Sorprendido
    </span>
  );
}

function EnemyCard({ enemy, selected, onSelect, isTurn, nameOf, surprised = false, compact = false }) {
  const out = enemy.status !== 'active';
  // With a human DM the players see how hurt it looks, not its hit points (dmFightView.js)
  const hidden = enemy.hp == null;
  const percent = hidden ? 0 : Math.max(0, Math.round((enemy.hp / enemy.maxHp) * 100));
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={out}
      aria-pressed={selected}
      className={`text-left ${compact ? 'px-2 py-1.5 rounded-lg' : 'p-2.5 rounded-xl'} border transition-colors ${
        out ? 'bg-stone-950/60 border-stone-900 opacity-50' :
        selected ? 'bg-red-500/15 border-red-400' : 'bg-[#17131f] border-stone-800 hover:border-red-700/60'
      } ${isTurn ? 'ring-2 ring-amber-400/70' : ''}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className={`text-xs font-semibold truncate ${out ? 'text-stone-500 line-through' : 'text-stone-100'}`}>{enemy.name}</span>
        <span className="text-[10px] font-mono text-stone-400 shrink-0">CA {enemy.ac}</span>
      </div>
      {(enemy.elite || enemy.baseName !== enemy.name.replace(/ \d+$/, '')) && (
        <p className="text-[10px] text-stone-500 truncate">
          {enemy.baseName}{enemy.elite && <span className="ml-1 text-amber-400 font-semibold">· élite</span>}
        </p>
      )}
      {enemy.trait && <p className="text-[10px] italic text-stone-400 truncate" title={enemy.trait}>{enemy.trait}</p>}
      {out ? (
        <p className="text-[10px] text-stone-500 mt-1">{STATUS_LABELS[enemy.status]}</p>
      ) : (
        <>
          {hidden ? (
            <p className="text-[10px] text-stone-400 mt-1">{enemy.health || 'Herido'}{enemy.skipTurns ? ' · pierde su turno' : ''}</p>
          ) : (
            <>
              <div className={compact ? 'mt-1 flex items-center gap-1.5' : ''}>
                <div className={`${compact ? 'flex-1' : 'mt-1.5'} h-1.5 rounded-full bg-stone-900 overflow-hidden`}>
                  <div className={`h-full ${percent > 50 ? 'bg-emerald-500' : percent > 25 ? 'bg-amber-500' : 'bg-red-500'}`} style={{ width: `${percent}%` }} />
                </div>
                {compact && <span className="text-[10px] font-mono text-stone-400 leading-none shrink-0">{enemy.hp}/{enemy.maxHp} PG</span>}
              </div>
              {(!compact || enemy.skipTurns) && (
                <p className="text-[10px] font-mono text-stone-500 mt-0.5">{compact ? 'Pierde su turno' : `${enemy.hp}/${enemy.maxHp} PG${enemy.skipTurns ? ' · pierde su turno' : ''}`}</p>
              )}
            </>
          )}
          <ConditionBadges creature={enemy} nameOf={nameOf} focusable={false} size="xs" className="mt-1" />
          {surprised && <div className="mt-1"><SurprisedBadge /></div>}
          {enemy.fleeing && <p className="mt-1 text-[10px] font-semibold text-amber-300">🏃 Huyendo hacia el borde</p>}
        </>
      )}
    </button>
  );
}

/** A hero of the party in the fight: HP, AC, conditions, concentration; the one whose turn it is is highlighted. */
function HeroCard({ hero, encounter, isTurn, nameOf, surprised = false, compact = false }) {
  const conc = concentrationOf(encounter, hero.id || 'player');
  const down = hero.hp <= 0;
  return (
    <div className={`flex items-center ${compact ? 'gap-2 px-2 py-1.5 rounded-lg' : 'gap-3 p-2.5 rounded-xl'} border ${isTurn ? 'bg-sky-950/40 border-amber-400 ring-2 ring-amber-400/50' : 'bg-[#121620] border-sky-900/40'} ${down ? 'opacity-70' : ''}`}>
      <span className={`${compact ? 'text-lg' : 'text-xl'} ${down ? 'grayscale' : ''}`}>{hero.avatar || '🛡️'}</span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-sky-100 truncate">{hero.name}{isTurn ? ' · su turno' : ''}</span>
          <span className="font-mono text-stone-300 flex items-center gap-1 shrink-0"><Heart className="w-3 h-3 text-red-400" /> {hero.hp}/{hero.maxHp} · CA {hero.ac}</span>
        </div>
        <div className="mt-1 h-1.5 rounded-full bg-stone-900 overflow-hidden">
          <div className="h-full bg-gradient-to-r from-emerald-600 to-emerald-400" style={{ width: `${Math.max(0, Math.round((hero.hp / hero.maxHp) * 100))}%` }} />
        </div>
        <div className={`${compact ? 'mt-1 empty:hidden' : 'mt-1.5'} flex flex-wrap items-center gap-1`}>
          <ConditionBadges creature={hero} nameOf={nameOf} />
          {surprised && <SurprisedBadge />}
          {conc && (
            <span className="inline-flex items-center gap-1 rounded border border-purple-600/60 bg-purple-950/40 px-1.5 py-0.5 text-[10px] font-semibold text-purple-200"
              title={`${hero.name} se concentra en ${conc.name}: si recibe daño, salvación de Constitución (CD 10 o la mitad del daño) para mantenerlo.`}>
              <Brain className="w-3 h-3" /> Concentración: {conc.name}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The combat screen (it replaces the chronicle while a fight is on).
 * onAction(action) — see playerAction in encounter.js; onFinish() closes a finished fight.
 * finishLabel: text of that button; endActions: more buttons for a finished fight
 * (e.g. "Revivir en el simulador"); banner: a line above the fight (the simulator's notice).
 * A human DM's screen: `dmPanel` (their tools, under the board), `board` (props that
 * replace the board's: placing creatures and traps, the moves of a creature they play)
 * and `turnNote` (the line of whose turn it is, when it is not a hero's).
 * Layout: with room (WIDE_LAYOUT, measured on its own box) the board fills the left and the
 * right-hand column holds who fights, the log and the actions (with the DM's tools), so the
 * page never scrolls; on a phone they go one under the other. Either way a new line of the
 * log scrolls only the log's box, never the page.
 */
export default function CombatView({ encounter, heroes: heroesIn = null, character: lone = null, onAction, onFinish, busy, finishLabel = 'Volver a la crónica', endActions = null, banner = null, waitingFor = null, canFinish = true, dmPanel = null, board = null, turnNote = null }) {
  const heroes = heroesIn || (lone ? [lone] : []);
  const turnUid = currentHeroUid(encounter);
  // The hero whose turn it is acts; between turns, the first one still standing is shown
  const character = heroes.find(h => (h.id || 'player') === turnUid) || heroes.find(h => h.hp > 0) || heroes[0];
  const group = heroes.length > 1;
  const living = activeEnemies(encounter);
  // The opening strike (before the initiative): what the player wrote, or a choice when it was not clear
  const opening = openingPending(encounter) ? encounter.opening : null;
  const suggest = opening?.suggest || {};
  const [allyUid, setAllyUid] = useState(null);
  const [targetUid, setTargetUid] = useState(opening ? suggest.targetUid || null : living[0]?.uid || null);
  const [raging, setRaging] = useState(false);
  const [tab, setTab] = useState(suggest.type === 'spell' || (opening?.choices?.spells?.length && !opening.choices.options?.length) ? 'spells' : 'attacks');
  // Online: the hero of this turn is played by somebody else (`waitingFor`: who)
  const playerTurn = isPlayerTurn(encounter) && !busy && !waitingFor;
  const over = encounter.status !== 'active';
  const currentTurn = encounter.order[encounter.turn];

  // Keep a living target selected (for the opening strike, the player picks it when it was not clear)
  const waitPick = Boolean(opening) && !suggest.targetUid && targetUid === null;
  useEffect(() => {
    if (waitPick) return;
    if (!living.some(e => e.uid === targetUid)) setTargetUid(living[0]?.uid || null);
  }, [living, targetUid, waitPick]);

  // Side by side when the screen is big enough (see the layout at the end)
  const root = useRef(null);
  const wide = useWideLayout(root);

  // A new line of the log: scroll the log's own box to it (never the page, so the board stays in view)
  const logBox = useRef(null);
  const logShown = useRef(false);
  useEffect(() => {
    const box = logBox.current;
    if (!box) return;
    const top = box.scrollHeight;
    if (typeof box.scrollTo === 'function') box.scrollTo({ top, behavior: logShown.current ? 'smooth' : 'auto' });
    else box.scrollTop = top;
    logShown.current = true;
  }, [encounter.log.length, wide]);

  const spells = spellRows(character).filter(s => !s.blocked && (!opening || OFFENSIVE_KINDS.includes(s.kind)));
  const surprisedNow = uid => encounter.round === 1 && !over && (encounter.surprise?.uids || []).includes(uid);
  const suggested = (kind, id) => Boolean(opening) && (kind === 'attack'
    ? suggest.optionId === id || Boolean(opening.choices?.options?.includes(id))
    : suggest.spellId === id || Boolean(opening.choices?.spells?.includes(id)));
  // Potions, and items that cure or protect (Antidote, Antitoxin): all of them a Bonus Action
  const potions = (character.inventory || []).filter(i => healingDice(i) || curingEffect(i));
  const act = action => onAction({ ...action, targetUid });
  // Potions and healing spells: on themselves, or on an ally
  const ally = group ? heroes.find(h => h.id === allyUid && h.id !== character.id) : null;
  const actOnAlly = action => onAction({ ...action, targetUid: ally ? ally.id : targetUid });
  const nameOf = uid => heroes.find(h => (h.id || 'player') === uid)?.name || encounter.enemies.find(e => e.uid === uid)?.name || 'alguien';
  const held = escapableCondition(character);
  const stuck = speedZeroReason(character);
  // Drinking a potion is a Bonus Action: one per turn, and the turn goes on
  const bonusUsed = Boolean(encounter.bonusUsed);
  const actionUsed = Boolean(encounter.actionUsed);
  // Attack, spell, change gear, dodge or flee: one per turn
  const canAct = playerTurn && !actionUsed;
  // The battle map: where the hero of this turn can go and whom they reach
  const hasMap = Boolean(encounter.map);
  const choices = hasMap && !over ? mapChoices(encounter, heroes) : null;
  const reachOf = choices && targetUid ? choices.inReach[targetUid] : null;
  const outOfReach = optionId => Boolean(choices) && !opening && Boolean(targetUid) && !(reachOf?.optionIds || []).includes(optionId);
  const canMove = playerTurn && !opening && Boolean(choices?.left) && !stuck;
  // Aiming a spell with an area on the board: { spellId, at } until the player casts or cancels it
  const [aiming, setAiming] = useState(null);
  const aimKey = `${encounter.round}:${encounter.turn}:${turnUid}:${actionUsed}`;
  const [aimFor, setAimFor] = useState(aimKey);
  if (aimFor !== aimKey) { setAimFor(aimKey); setAiming(null); }
  const areaOf = spell => (hasMap && !opening ? areaSpellOf(character, spell.id) : null);
  const preview = aiming && canAct ? areaPreview(encounter, heroes, turnUid, aiming.spellId, aiming.at) : null;
  const aimingSpell = aiming ? spells.find(s => s.id === aiming.spellId) : null;
  const startAim = spell => {
    const area = areaOf(spell);
    // Spells that come out of the caster start pointing at the target; the rest wait for a square
    const target = targetUid ? positionOf(encounter.map, targetUid) : null;
    setAiming({ spellId: spell.id, at: needsAim(area) && target ? { x: target.x, y: target.y } : null });
  };
  const castAimed = () => {
    if (!preview?.ok) return;
    onAction({ type: 'spell', spellId: aiming.spellId, ...(aiming.at ? { area: aiming.at } : {}), targetUid: preview.uids.find(u => living.some(e => e.uid === u)) || targetUid });
    setAiming(null);
  };

  // The pieces of the screen; `wide` puts them side by side (see the layout below)
  const boardBlock = hasMap ? (
    <BattleMap
      encounter={dmPanel ? encounter : withoutHiddenTraps(encounter)}
      heroes={heroes}
      choices={choices}
      turnUid={over || !isPlayerTurn(encounter) ? null : turnUid}
      targetUid={targetUid}
      onSelectTarget={setTargetUid}
      onMove={canMove ? to => onAction({ type: 'move', to }) : null}
      nameOf={nameOf}
      fit={wide}
      aim={aiming && canAct ? {
        range: rangeCells(encounter.map, preview?.area || areaOf(aimingSpell || {}), positionOf(encounter.map, turnUid)),
        cells: preview?.ok ? preview.cells : null,
        at: aiming.at,
        onAim: cell => setAiming(a => ({ ...a, at: cell }))
      } : null}
      {...(board || {})}
    />
  ) : null;

  const aimBlock = aiming && canAct && aimingSpell ? (
    <div className="w-full max-w-[28rem] mx-auto shrink-0 rounded-lg border border-orange-500/50 bg-orange-950/30 p-2 space-y-1.5" role="status">
      <p className="text-xs text-orange-100">
        <strong>{aimingSpell.name}</strong> ({describeArea(areaOf(aimingSpell))}):{' '}
        {needsAim(areaOf(aimingSpell)) ? 'toca la casilla donde apuntarla. ' : ''}
        {preview?.ok
          ? (preview.uids.length ? `Alcanza a ${preview.uids.map(nameOf).join(', ')}.` : 'No alcanzaría a nadie.')
          : preview?.error || ''}
        {preview?.ok && preview.allies.length > 0 && <span className="text-red-300 font-semibold"> ¡Cuidado: también a {preview.allies.map(nameOf).join(', ')}!</span>}
      </p>
      <div className="flex gap-2">
        <button disabled={!preview?.ok} onClick={castAimed} className="px-3 py-1 rounded-lg bg-orange-600 hover:bg-orange-500 text-stone-950 text-xs font-bold disabled:opacity-40">Lanzar aquí</button>
        <button onClick={() => setAiming(null)} className="px-3 py-1 rounded-lg border border-stone-600 text-stone-300 text-xs">Cancelar</button>
      </div>
    </div>
  ) : null;

  const combatants = (
    <>
      {/* Enemies */}
      <div className={`grid gap-2 ${wide ? 'grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]' : 'grid-cols-2 md:grid-cols-3'}`}>
        {encounter.enemies.map(enemy => (
          <EnemyCard
            key={enemy.uid}
            enemy={enemy}
            selected={enemy.uid === targetUid}
            isTurn={currentTurn?.uid === enemy.uid && !over && !opening}
            onSelect={() => setTargetUid(enemy.uid)}
            nameOf={nameOf}
            surprised={surprisedNow(enemy.uid)}
            compact={wide}
          />
        ))}
      </div>

      {/* The party */}
      <div className={`grid gap-2 ${!group ? 'grid-cols-1' : wide ? 'grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]' : 'grid-cols-1 sm:grid-cols-2'}`}>
        {heroes.map(hero => (
          <HeroCard key={hero.id || 'player'} hero={hero} encounter={encounter} nameOf={nameOf} isTurn={!over && (hero.id || 'player') === turnUid} surprised={surprisedNow(hero.id || 'player')} compact={wide} />
        ))}
      </div>
    </>
  );

  // The log scrolls on its own: a new line moves only this box, never the page or the board
  const logBlock = (
    <div ref={logBox} className={`rounded-xl bg-black/30 border border-stone-800 p-3 overflow-y-auto text-xs space-y-1 ${wide ? 'flex-1 min-h-[7rem]' : 'max-h-56'}`}
      aria-live="polite" aria-label="Registro del combate" tabIndex={0}>
      {encounter.log.map((entry, index) => (
        <p key={index} className={LOG_COLORS[entry.kind] || 'text-stone-300'}>
          <span className="text-stone-600 font-mono mr-1.5">R{entry.round}</span>{entry.text}
        </p>
      ))}
    </div>
  );

  const header = (
    <div className={`px-4 ${wide ? 'py-2' : 'py-2.5'} shrink-0 border-b border-red-950/60 bg-[#140d14] flex items-center gap-3 overflow-x-auto`}>
      <span className="font-cinzel font-bold text-red-200 text-sm shrink-0 flex items-center gap-1.5">
        {opening ? <><Zap className="w-4 h-4 text-yellow-300" /> Golpe de apertura</> : <><Swords className="w-4 h-4" /> Ronda {encounter.round}</>}
      </span>
      <div className="flex items-center gap-1.5 text-[10px] font-mono">
        {encounter.order.map((slot, index) => {
          const enemy = slot.kind === 'enemy' ? encounter.enemies.find(e => e.uid === slot.uid) : null;
          if (enemy && enemy.status !== 'active') return null;
          const current = index === encounter.turn && !over && !opening;
          return (
            <span key={slot.uid || 'player'}
              className={`px-2 py-0.5 rounded border whitespace-nowrap ${
                current ? 'bg-amber-500/20 border-amber-400 text-amber-200' :
                slot.kind === 'player' ? 'border-sky-800/60 text-sky-300' : 'border-stone-800 text-stone-400'
              }`}>
              {slot.initiative} · {slot.kind === 'player' ? nameOf(slot.uid || 'player') : enemy.name}
            </span>
          );
        })}
      </div>
    </div>
  );

  // Actions: what the hero of this turn does, or the end of the fight
  const controls = (
      <>
        {over ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-amber-100 flex items-center gap-2">
              {encounter.status === 'victory' || encounter.status === 'truce' ? <Flag className={`w-4 h-4 ${encounter.status === 'truce' ? 'text-sky-400' : 'text-emerald-400'}`} /> : <Skull className="w-4 h-4 text-red-400" />}
              {encounter.status === 'victory'
                ? `¡Victoria! +${encounter.xp} PX${group ? ' para repartir' : ''}`
                : encounter.status === 'fled' ? (group ? 'El grupo ha escapado del combate.' : 'Has escapado del combate.')
                  : encounter.status === 'truce' ? 'El combate acaba en tregua: nadie gana.'
                    : (group ? 'Todo el grupo ha caído.' : 'Has caído en combate.')}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {endActions}
              {canFinish ? (
                <button onClick={onFinish} className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-stone-950 text-sm font-cinzel font-bold">
                  {finishLabel}
                </button>
              ) : (
                <span className="text-xs text-stone-400">El anfitrión cerrará el combate.</span>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* On a phone the turn line goes below the tabs, on its own full-width line */}
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 mb-2">
              <div className="flex flex-wrap gap-1 text-xs">
                {ACTION_TABS.filter(t => (t.id !== 'spells' || spells.length > 0) && (!opening || t.id === 'attacks' || t.id === 'spells')).map(t => {
                  const TabIcon = t.icon;
                  return (
                    <button key={t.id} onClick={() => setTab(t.id)} aria-pressed={tab === t.id}
                      className={`px-3 py-1.5 rounded-lg border flex items-center gap-1.5 ${tab === t.id ? 'bg-red-500/20 border-red-400 text-red-100' : 'border-stone-800 text-stone-400 hover:text-stone-200'}`}>
                      <TabIcon className="w-3.5 h-3.5" /> {t.label}
                    </button>
                  );
                })}
              </div>
              <span className={`basis-full sm:basis-auto sm:shrink-0 max-w-full sm:ml-auto sm:text-right text-[11px] font-mono ${playerTurn ? 'text-amber-300' : 'text-stone-500'}`}>
                {playerTurn
                  ? `${group ? `Turno de ${character.name}` : 'Tu turno'} · objetivo: ${living.find(e => e.uid === targetUid)?.name || '—'}${reachOf ? ' (a tu alcance)' : choices && targetUid && !opening ? ' (fuera de alcance)' : ''}${bonusUsed ? ' · acción adicional usada' : ''}`
                  : waitingFor && isPlayerTurn(encounter) ? `Turno de ${character.name} · lo juega ${waitingFor}` : turnNote || 'Los enemigos actúan…'}
              </span>
            </div>

            {opening && (
              <div className="mb-2 p-2 rounded-lg bg-yellow-950/30 border border-yellow-700/50 flex items-center justify-between gap-2">
                <p className="text-[11px] text-yellow-100">
                  <Zap className="w-3.5 h-3.5 inline -mt-0.5 mr-1 text-yellow-300" />
                  {`${character.name} ataca antes de la iniciativa: es su turno de la ronda 1.`}
                  {waitPick ? ' Elige a qué enemigo atacas: pulsa su carta.' : ''}
                  {opening.needs?.means ? ' Elige con qué atacas: lo marcado encaja con lo que escribiste.' : ''}
                  {living.some(e => e.surprised) ? ' Contra un enemigo sorprendido tiene ventaja.' : ''}
                </p>
                {playerTurn && (
                  <button onClick={() => onAction({ type: 'endTurn' })}
                    className="px-2.5 py-1 rounded-lg border border-yellow-700/60 text-yellow-100 hover:bg-yellow-900/40 text-[11px] font-bold shrink-0">
                    No atacar
                  </button>
                )}
              </div>
            )}

            {playerTurn && !opening && (actionUsed || bonusUsed || hasMap) && (
              <div className="mb-2 p-2 rounded-lg bg-sky-950/30 border border-sky-800/50 flex items-center justify-between gap-2">
                <p className="text-[11px] text-sky-200">
                  {actionUsed
                    ? `Ya has hecho tu acción. Aún puedes ${canMove ? 'moverte por el tablero, ' : ''}beber una poción (acción adicional, pestaña «Otras») o terminar el turno.`
                    : bonusUsed
                      ? 'Has bebido una poción (acción adicional). Ahora haz tu acción: atacar, un conjuro, esquivar, huir o cambiar de equipo.'
                      : canMove
                        ? 'Muévete pulsando una casilla verde del tablero (no gasta tu acción) y ataca a quien tengas a tu alcance.'
                        : 'Haz tu acción o termina el turno.'}
                </p>
                <button onClick={() => onAction({ type: 'endTurn' })}
                  className="px-2.5 py-1 rounded-lg bg-sky-700 hover:bg-sky-600 text-stone-50 text-[11px] font-bold shrink-0">
                  Terminar turno
                </button>
              </div>
            )}

            {group && (tab === 'spells' || tab === 'other') && (
              <div className="mb-2 flex flex-wrap items-center gap-1 text-[10px]" role="radiogroup" aria-label="Sobre quién usar pociones y curaciones">
                <span className="text-stone-500">Pociones, curaciones y restablecimientos sobre:</span>
                {heroes.map(h => {
                  const self = h.id === character.id;
                  const on = self ? !ally : ally?.id === h.id;
                  return (
                    <button key={h.id} type="button" role="radio" aria-checked={on} onClick={() => setAllyUid(self ? null : h.id)}
                      className={`px-1.5 py-0.5 rounded border ${on ? 'border-sky-400 text-sky-100 bg-sky-950/50' : 'border-stone-700 text-stone-400 hover:text-stone-200'}`}>
                      {self ? `${h.name} (sí mismo)` : `${h.name}${h.hp <= 0 ? ' 💤' : ''} ${h.hp}/${h.maxHp}`}
                    </button>
                  );
                })}
              </div>
            )}

            <div className={wide ? '' : 'max-h-64 overflow-y-auto'}>
              {tab === 'attacks' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {rageBonus(character) > 0 && (
                    <label className="sm:col-span-2 flex items-center gap-2 text-xs text-stone-300">
                      <input type="checkbox" checked={raging} onChange={e => setRaging(e.target.checked)} className="accent-red-500" />
                      En furia (+{rageBonus(character)} al daño con Fuerza)
                    </label>
                  )}
                  {attackOptions(character).length === 0 && (
                    <p className="sm:col-span-2 text-[11px] text-stone-500">No tienes con qué atacar: cambia de equipo en la pestaña «Equipo» (gasta tu acción).</p>
                  )}
                  {attackOptions(character).map(option => (
                    <button key={option.id} disabled={!canAct || !targetUid || outOfReach(option.id)}
                      onClick={() => act({ type: 'attack', optionId: option.id, raging })}
                      className={`text-left p-2 rounded-lg bg-[#1b1420] border hover:border-red-600/60 disabled:opacity-40 ${suggested('attack', option.id) ? 'border-yellow-500/70 ring-1 ring-yellow-500/40' : 'border-stone-800'}`}>
                      <span className="block text-xs font-semibold text-stone-100">{option.itemName}</span>
                      <span className="block text-[10px] font-mono text-stone-400">{formatModifier(option.attackBonus)} · {damageLabel(option)} {option.type}{outOfReach(option.id) ? ' · fuera de alcance' : ''}</span>
                    </button>
                  ))}
                </div>
              )}

              {tab === 'spells' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {spells.map(spell => (
                    <button key={spell.id} disabled={!canAct || (['attack', 'save', 'auto'].includes(spell.kind) && !targetUid && !areaOf(spell))}
                      onClick={() => (areaOf(spell) ? startAim(spell) : (spell.kind === 'heal' || spellCures(spell.id) ? actOnAlly : act)({ type: 'spell', spellId: spell.id }))}
                      className={`text-left p-2 rounded-lg bg-[#17121f] border hover:border-purple-500/60 disabled:opacity-40 ${suggested('spell', spell.id) ? 'border-yellow-500/70 ring-1 ring-yellow-500/40' : 'border-stone-800'}`}>
                      <span className="block text-xs font-semibold text-purple-100">{spell.name} <span className="text-stone-500 font-normal">· {spell.level === 0 ? 'truco' : `nivel ${spell.level}`}</span></span>
                      <span className="block text-[10px] font-mono text-stone-400">{spellSummary(spell)}{areaOf(spell) ? ` · ${describeArea(areaOf(spell))}` : ''}</span>
                    </button>
                  ))}
                </div>
              )}

              {tab === 'gear' && (
                <SwapGear
                  key={JSON.stringify([character.id, normalizeEquipment(character).hands, character.limbs])}
                  character={character}
                  disabled={!canAct}
                  onSwap={hands => act({ type: 'equip', hands })}
                />
              )}

              {tab === 'other' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {potions.length > 0 && (
                    <p className="sm:col-span-2 text-[10px] text-sky-300/80">
                      {bonusUsed
                        ? 'Ya has usado tu acción adicional este turno: podrás usar otra poción o remedio en tu siguiente turno.'
                        : 'Beber una poción o un remedio (antídoto, antitoxina) es una acción adicional: no gasta tu acción y puedes usarlo antes o después de ella (uno por turno).'}
                    </p>
                  )}
                  {potions.map(item => (
                    <button key={item.id} disabled={!playerTurn || bonusUsed} onClick={() => actOnAlly({ type: 'potion', itemId: item.id })}
                      title={bonusUsed ? 'Ya has usado tu acción adicional este turno' : 'Acción adicional: no gasta tu acción'}
                      className="text-left p-2 rounded-lg bg-[#121a1a] border border-stone-800 hover:border-sky-600/60 disabled:opacity-40 flex items-center gap-2">
                      <FlaskConical className="w-4 h-4 text-sky-300" />
                      <span className="text-xs text-stone-100">{ally ? `Dar ${item.name} a ${ally.name}` : item.name}{item.uses !== undefined ? ` (${item.uses})` : ''} <span className="text-stone-500">· {healingDice(item) ? `${healingDice(item)} PG` : describeCuringEffect(item)} · acción adicional</span></span>
                    </button>
                  ))}
                  {hasMap && (
                    <>
                      <button disabled={!canAct || Boolean(stuck)} onClick={() => act({ type: 'dash' })}
                        className="text-left p-2 rounded-lg bg-[#141a16] border border-stone-800 hover:border-emerald-600/60 disabled:opacity-40 flex items-center gap-2">
                        <Wind className="w-4 h-4 text-emerald-300" />
                        <span className="text-xs text-stone-100">Correr <span className="text-stone-500">· el doble de movimiento este turno · gasta tu acción</span></span>
                      </button>
                      <button disabled={!canAct || Boolean(stuck) || choices?.disengaged} onClick={() => act({ type: 'disengage' })}
                        className="text-left p-2 rounded-lg bg-[#141618] border border-stone-800 hover:border-teal-600/60 disabled:opacity-40 flex items-center gap-2">
                        <Undo2 className="w-4 h-4 text-teal-300" />
                        <span className="text-xs text-stone-100">Retirada <span className="text-stone-500">· alejarte sin ataques de oportunidad · gasta tu acción</span></span>
                      </button>
                      <button disabled={!playerTurn || opening || !choices?.canLeave || Boolean(stuck)} onClick={() => onAction({ type: 'leave' })}
                        title={choices?.canLeave ? 'Sales del combate por el borde: los enemigos a tu lado pueden atacarte al irte' : 'Tienes que estar en el borde del tablero y que te quede movimiento'}
                        className="text-left p-2 rounded-lg bg-[#1c1614] border border-stone-800 hover:border-amber-600/60 disabled:opacity-40 flex items-center gap-2">
                        <Footprints className="w-4 h-4 text-amber-300" />
                        <span className="text-xs text-stone-100">Salir del tablero <span className="text-stone-500">· {choices?.canLeave ? 'huyes por el borde (con ataques de oportunidad)' : 'ponte en el borde con movimiento'}</span></span>
                      </button>
                    </>
                  )}
                  <button disabled={!canAct} onClick={() => act({ type: 'dodge' })}
                    className="text-left p-2 rounded-lg bg-[#16161c] border border-stone-800 hover:border-stone-500 disabled:opacity-40 flex items-center gap-2">
                    <Shield className="w-4 h-4 text-stone-300" />
                    <span className="text-xs text-stone-100">Esquivar <span className="text-stone-500">· desventaja a sus ataques</span></span>
                  </button>
                  {held && (
                    <button disabled={!canAct} onClick={() => act({ type: 'escape' })}
                      className="text-left p-2 rounded-lg bg-[#1a1416] border border-fuchsia-900/60 hover:border-fuchsia-500/60 disabled:opacity-40 flex items-center gap-2">
                      <Unlock className="w-4 h-4 text-fuchsia-300" />
                      <span className="text-xs text-stone-100">Liberarte <span className="text-stone-500">· {conditionName(held.id).toLowerCase()}, {escapeBonus(character).name} CD {held.duration.dc} · gasta tu acción</span></span>
                    </button>
                  )}
                  <button disabled={!canAct || fleeDC(character) == null || Boolean(stuck)} onClick={() => act({ type: 'flee' })}
                    className="text-left p-2 rounded-lg bg-[#1c1614] border border-stone-800 hover:border-amber-600/60 disabled:opacity-40 flex items-center gap-2">
                    <Footprints className="w-4 h-4 text-amber-300" />
                    <span className="text-xs text-stone-100">Huir <span className="text-stone-500">· {stuck ? `imposible: ${stuck.toLowerCase()} (velocidad 0)` : fleeDC(character) == null ? 'imposible con las dos piernas heridas' : `Destreza CD ${fleeDC(character)}`}</span></span>
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </>
  );

  const shell = 'h-full flex flex-col bg-[radial-gradient(ellipse_at_top,_#1d1018_0%,_#0b0a0e_100%)]';

  // A computer: the board on the left; on the right who fights, the log and the actions.
  // Everything fits on the screen and only the log (and a long list) scrolls inside its box.
  // The boxes of the right-hand column shrink (with their own scroll) rather than spill below the screen.
  if (wide) {
    return (
      <div ref={root} className={shell}>
        {banner}
        {header}
        <div className="flex-1 min-h-0 flex gap-3 p-3">
          <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-2">
            {boardBlock || <div className="min-h-0 overflow-y-auto space-y-2">{combatants}</div>}
            {aimBlock}
          </div>
          <div className={`${sideWidth} shrink-0 min-h-0 flex flex-col gap-2`}>
            {hasMap && <div className="shrink min-h-[3.5rem] max-h-[34%] overflow-y-auto space-y-2 pr-0.5" aria-label="Combatientes">{combatants}</div>}
            {logBlock}
            <div className={`shrink min-h-[6rem] ${dmPanel ? 'max-h-[55%]' : 'max-h-[48%]'} overflow-y-auto rounded-xl border border-red-950/60 bg-[#110d14] p-2.5 space-y-2`}>
              {dmPanel}
              <div>{controls}</div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // A phone or a narrow column: one under the other, the actions fixed at the bottom
  return (
    <div ref={root} className={shell}>
      {banner}
      {header}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
        {boardBlock}
        {dmPanel}
        {aimBlock}
        {combatants}
        {logBlock}
      </div>
      <div className="shrink-0 border-t border-red-950/60 bg-[#110d14] p-3">
        {controls}
      </div>
    </div>
  );
}
