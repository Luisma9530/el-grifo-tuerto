// Combat encounters resolved entirely by the game (no AI): initiative, the
// heroes' turns, enemy turns, conditions, morale (fleeing / surrendering) and experience.
//
// Pure functions. Dice come from a `rollDie(sides)` callback. Every function
// returns new objects; the encounter is plain data so it can be saved with the
// campaign and resumed later.
//
// The party: one to four heroes, each with its own turn in the initiative. A
// hero is identified in the fight (turn order, condition sources and
// durations) by `heroUid(hero)`: its `id`, or 'player' (PLAYER) for a lone hero
// without one. The functions accept one hero or an array of heroes and always
// return the whole party as `heroes` (and `character`: the acting hero, or the
// only one).
//
// Conditions (see conditions.js) live on each hero (`character.conditions`, kept
// after the fight only when they last until a rest or longer) and on each enemy
// (`enemy.conditions`). Turn hooks: at the start of a turn the durations tied to
// it count down and a prone creature stands up; a creature that is incapacitated
// loses its turn; at the end of a turn it repeats its saving throws and the
// durations tied to the end of that turn count down.
//
// A hero who drops to 0 HP falls unconscious (condition `inconsciente`, duration
// 'down'): no death saving throws in this game; enemies leave them alone and
// pick another target; a healing spell or a potion from an ally wakes them up,
// and at the end of a won fight they get up with 1 HP. The fight is lost only
// when every hero is down.
//
// Enemy tactics (enemyTactics.js, no dice and no AI): each creature picks its
// target by its mind (beasts go for the closest, brutes for the most wounded,
// cunning ones for the most dangerous or the weakest), ranged creatures and
// casters step back from melee and shoot, casters spend their uses per fight on
// healing, area and control spells, and a hurt or beaten group may break: a
// morale check at half HP, another at a quarter, when its leader falls and when
// most of the group is down. Undead and constructs never flee nor surrender. A hero
// who attacks a creature in melee engages it (`engagedBy`).
//
// The battle map (battlemap.js; `encounter.map`, made when createEncounter gets a
// `battlefield`): every creature stands on a square. On a hero's turn
// `encounter.move` holds the movement left ({ uid, key, left, speed, dashed,
// disengaged }): moving is free (it doesn't spend the action) and Dash /
// Disengage are actions. Attacks need reach or range; ranged ones get
// Disadvantage at long range or with a hostile creature at the shooter's side;
// flanking gives Advantage in melee; leaving a hostile creature's reach lets it
// make an opportunity attack (its Reaction, `encounter.reacted` until its next
// turn). Heroes make their opportunity attacks automatically with their best melee
// weapon. Enemies move by enemyTactics.js (planEnemyMove). Giving a potion to an
// ally needs to stand next to them. With a map the hero's turn stays open while
// they still have movement (they end it themselves). Without a map (older tests,
// fights saved before it existed and not loaded yet) everything works as before.
//
// Phase 2 of the map: big creatures fill 2×2 to 4×4 squares and monsters use
// the reach of their stat block; difficult terrain costs twice the movement;
// obstacles give cover (+2 / +5 to AC and Dexterity saves, total cover: no
// target); a spell with an area (battleAreas.js) is aimed at a square
// (`action.area`, or the target's square) and catches every creature inside,
// allies included; a lasting one leaves a zone (`encounter.zones`) that hurts
// whoever enters it for the first time on a turn or ends a turn in it (once per
// turn per creature, `encounter.zoneHits`) while the caster concentrates (an enemy's lasts
// 10 rounds or until it falls). A hero on an edge square can leave the board
// ({ type: 'leave' }, opportunity attacks as usual): they are out of the fight
// (`encounter.escaped`), and when nobody else is left standing it ends as a flight.
//
// Fleeing on the board: a creature whose morale breaks and runs away (not one that
// surrenders) stays in the fight with `enemy.fleeing` until it gets out: on its
// turns it runs for the nearest edge it can reach (Dashing when walking is not
// enough), provoking opportunity attacks as anyone else, and leaves from an edge
// square with movement left (then `status: 'fled'`, same XP as before). Struck
// down on the way it is dead. With no way out it gets as close as it can and
// Dodges (`encounter.dodging`, Disadvantage on the attacks against it). The ones
// the human DM plays never break on their own (the DM decides). Without a board
// it is gone at once, as before.

import { resolveAttack, attackOptions } from './combat';
import { castSpell, parseDice, spellRows, spellCures, cureWithSpell } from './spellcasting';
import { drinkPotion, healingDice, curingEffect, applyCuringItem } from './items';
import { setHands, describeHands, fleeDC, setLimbStatus, normalizeEquipment, limbWithArticle, limbStatusLabel, LIMB_IDS, speedInMetres } from './equipment';
import { skillModifier } from './characterBuilder';
import {
  attackModifiers, checkModifiers, rollD20, rollSave, poisonExtra, describeMode, createCondition, addCondition, removeConditions,
  tickDurations, conditionsOf, hasCondition, isIncapacitated, speedZeroReason, activeIds, conditionName, describeDuration,
  abilityName, speedWithConditions
} from './conditions';
import { actionsWithConditions } from '../data/monsterConditions';
import { monsterSpells } from '../data/monsterSpells';
import { spellConditions, TOUCH_SPELLS } from '../data/spellConditions';
import {
  pickTarget, describeTarget, engagedWith, preferredRangedAttack, planSpells, spellUsesLeft, canPanic,
  movementStyle, planEnemyMove, bestMeleeAction, describeMove
} from './enemyTactics';
import {
  createBattleMap, normalizeBattleMap, removeToken, moveToken, placeNextTo, positionOf, distance, movementOptions,
  optionRange, monsterActionRange, monsterReach, attackGeometry, squaresOf, cellKey, hashSeed, inBounds, distanceField,
  TERRAINS, SQUARE_M, squaresForSize, coverBetween, coverBonus, COVER, onEdge, pathCost, isFree, obstacleAt, tokenAt, footprint, extentOf
} from './battlemap';
import { normalizeTrap, rollTrap, trapConditionSpec } from './traps';
import { spellArea, areaCells, creaturesInArea, describeArea, zonesOn, dangerCells, needsAim } from './battleAreas';
import { SPELL_RANGES, DEFAULT_SPELL_RANGE_M, IGNORES_COVER, TOUCH_HEALS } from '../data/spellAreas';

const mod = score => Math.floor(((Number(score) || 10) - 10) / 2);
/** "14+3" or "7−2" */
const withBonus = (roll, bonus) => `${roll}${bonus >= 0 ? '+' : '−'}${Math.abs(bonus)}`;
const lower = id => conditionName(id).toLowerCase();

/** The id of a lone hero without an id (older saves, tests). */
export const PLAYER = 'player';

/** How a hero is known in the fight. */
export const heroUid = hero => hero?.id || PLAYER;

/** Creatures that give up by running away rather than surrendering. */
const FLEEING_TYPES = ['bestia', 'monstruosidad', 'dragón', 'elemental', 'planta', 'feérico'];
export const MORALE_DC = 10;
/** A creature at this fraction of its hit points or less checks its morale again. */
export const DESPERATE_AT = 0.25;
export { FLEE_DC } from './equipment';
export const POTION_HEAL = '2d4+2';
/** Walking speed of a creature without one in its stat block (metres). */
export const DEFAULT_SPEED_M = 9;

/**
 * Grave wounds (house rule, rare on purpose): when an enemy lands a critical hit
 * with slashing damage, the game rolls a d20; on INJURY_THRESHOLD or less (1-2,
 * a 10 % of those criticals) a random limb (d4: right arm, left arm, right leg,
 * left leg) is disabled, or lost if it already was. If that hit also drops the
 * hero to 0 HP, the threshold is INJURY_THRESHOLD_DOWN (1-4, 20 %).
 */
export const INJURY_THRESHOLD = 2;
export const INJURY_THRESHOLD_DOWN = 4;
export const INJURY_DAMAGE_TYPE = 'cortante';

// ---------------------------------------------------------------------------
// Dice helpers
// ---------------------------------------------------------------------------

function rollNotation(notation, rollDie, multiplier = 1) {
  const parsed = parseDice(notation);
  if (!parsed) return { dice: [], sides: 0, bonus: 0, total: 0 };
  const dice = Array.from({ length: parsed.count * multiplier }, () => rollDie(parsed.sides));
  return { dice, sides: parsed.sides, bonus: parsed.bonus, total: dice.reduce((a, b) => a + b, 0) + parsed.bonus };
}

const averageOf = notation => {
  const parsed = parseDice(notation);
  return parsed ? Math.floor(parsed.count * (parsed.sides + 1) / 2) + parsed.bonus : 0;
};

/** Petrified creatures resist all damage (half, rounded down). */
const afterResistance = (creature, amount) => (hasCondition(creature, 'petrificado') ? Math.floor(amount / 2) : amount);

// ---------------------------------------------------------------------------
// The party
// ---------------------------------------------------------------------------

const asList = heroes => (Array.isArray(heroes) ? heroes : [heroes]);
const isDown = hero => (Number(hero?.hp) || 0) <= 0;
/** Heroes still standing. */
export const consciousHeroes = heroes => asList(heroes).filter(h => !isDown(h));

/** The value returned to the caller: the whole party, and the acting (or only) hero. */
const out = (input, heroes, actorUid = null) => ({
  heroes,
  character: Array.isArray(input) ? (heroes.find(h => heroUid(h) === actorUid) || heroes[0]) : heroes[0]
});

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

/** A creature's saving throw bonus (listed save, or its ability modifier). */
export const enemySaveBonus = (enemy, ability) => enemy.saves?.[ability] ?? mod(enemy.stats?.[ability]);

/** A hero's saving throw bonus (ability modifier + proficiency if proficient). */
export function playerSaveBonus(character, ability) {
  const proficient = (character.savingThrows || []).includes(ability);
  return mod(character.stats?.[ability]) + (proficient ? Number(character.proficiencyBonus) || 2 : 0);
}

const playerInitiativeBonus = character => mod(character.stats?.des)
  + ((character.feats || []).some(f => /alerta/i.test(f)) ? Number(character.proficiencyBonus) || 2 : 0);

/**
 * The creatures of some groups, ready to fight (initiative: its bonus, without the d20).
 * `existing`: the enemies already in the fight (reinforcements): the new ones get
 * uids nobody has and their names go on with the numbers of their kind.
 */
function buildEnemies(groups, existing = []) {
  const enemies = [];
  const taken = new Set(existing.map(e => e.uid));
  const named = new Set(existing.map(e => e.name));
  (groups || []).forEach(({ monster, count = 1, name, trait, elite }) => {
    if (!monster) return;
    const label = name || monster.name;
    // Already in the fight: "Goblin 3" comes after "Goblin 1" and "Goblin 2"
    const before = existing.filter(e => e.name === label || e.name.replace(/ \d+$/, '') === label).length;
    const numbered = count > 1 || before > 0;
    let n = before;
    for (let i = 1; i <= count; i++) {
      let index = existing.length + enemies.length + 1;
      while (taken.has(`${monster.id}-${index}`)) index++;
      const uid = `${monster.id}-${index}`;
      taken.add(uid);
      n++;
      while (numbered && named.has(`${label} ${n}`)) n++;
      const enemyName = numbered ? `${label} ${n}` : label;
      named.add(enemyName);
      enemies.push({
        uid,
        monsterId: monster.id,
        name: enemyName,
        baseName: monster.name,
        trait: trait || null,
        elite: Boolean(elite),
        type: monster.type,
        size: monster.size || 'Mediano',
        speed: Number.isFinite(monster.speed) ? monster.speed : DEFAULT_SPEED_M,
        cr: monster.cr,
        xp: monster.xp,
        ac: monster.ac,
        hp: monster.hp,
        maxHp: monster.hp,
        stats: monster.stats,
        saves: monster.saves || {},
        actions: actionsWithConditions(monster.id, monster.actions),
        multiattack: monster.multiattack || null,
        fearless: Boolean(monster.fearless),
        status: 'active', // active | dead | fled | surrendered
        conditions: [],
        moraleChecked: false,
        targetUid: null, // the hero it goes for (see the enemy targets rule above)
        recharge: Object.fromEntries((monster.actions || []).filter(a => a.recharge).map(a => [a.id, true])),
        initiative: monster.initiative ?? mod(monster.stats?.des) // + the d20, by the caller
      });
    }
  });
  return enemies;
}

/**
 * Start an encounter.
 * @param {{monster: object, count?: number, name?: string}[]} groups  creatures (from the bestiary)
 * @param {object | object[]} party  the hero, or the heroes (each with its own `id`)
 * @param {(sides: number) => number} rollDie
 * @param {{ surprise?: object, opening?: object }} [options]
 *   surprise: who doesn't see the fight coming (see "Surprise and the opening strike" below):
 *     { side: 'enemies' | 'heroes', who?: 'all' | string[], reason?, check? }
 *     who: monster ids, enemy uids or names (side 'enemies'); hero ids or names (side 'heroes')
 *     check: { skill: 'stealth' | 'deception', heroUid } (the party hides or lies) or
 *            { skill: 'stealth' } (the enemies lie in wait): the game rolls it against
 *            the passive Perception of each creature of the other side
 *   opening: { heroUid, suggest?, needs? } the hero who started the fight with an
 *     attack: that attack is played before the initiative (see openingAction)
 *   battlefield: { terrain, seed?, size?, layout? } the fight is played on a battle map (battlemap.js):
 *     terrain from terrainFor(); the same seed gives the same board. Without it, no map.
 * @returns the encounter state (a hero's turn, or the enemies act first:
 *          call `runEnemyTurns` right after to let them act until a hero's turn;
 *          with a pending opening strike it is that hero's move)
 */
export function createEncounter(groups, party, rollDie, { surprise = null, opening = null, battlefield = null } = {}) {
  const heroes = asList(party);
  const enemies = buildEnemies(groups);

  // Surprise: who is caught off guard (after the hidden side's check, if any).
  // A surprised creature rolls its initiative with Disadvantage (2024 rules).
  const caught = surprisedUids(surprise, enemies, heroes, rollDie);
  enemies.forEach(e => {
    const surprised = caught.uids.includes(e.uid);
    e.initiative += surprised ? rollD20(rollDie, { disadvantage: ['sorprendido'] }).raw : rollDie(20);
    if (surprised) e.surprised = true;
  });

  // Initiative is a Dexterity check: poisoned, invisible, incapacitated, exhausted... and surprised
  const heroSlots = heroes.map((hero, index) => {
    const initiativeMods = checkModifiers(hero, { ability: 'des', initiative: true });
    if (caught.uids.includes(heroUid(hero))) initiativeMods.disadvantage.push('sorprendido');
    const initiative = rollD20(rollDie, initiativeMods).raw + playerInitiativeBonus(hero) - initiativeMods.penalty;
    return { kind: 'player', uid: heroUid(hero), initiative, index };
  });
  const order = [
    ...heroSlots,
    ...enemies.map(e => ({ kind: 'enemy', uid: e.uid, initiative: e.initiative }))
  ]
    .sort((a, b) => b.initiative - a.initiative || (a.kind === b.kind ? (a.index ?? 0) - (b.index ?? 0) : a.kind === 'player' ? -1 : 1))
    .map(slot => { const copy = { ...slot }; delete copy.index; return copy; });
  const nameOfSlot = o => (o.kind === 'player' ? heroes.find(h => heroUid(h) === o.uid)?.name : enemies.find(e => e.uid === o.uid)?.name);

  const encounter = {
    round: 1,
    turn: 0,
    order,
    enemies,
    heroIds: heroes.map(heroUid),
    status: 'active', // active | victory | defeat | fled | truce (only ended by a human DM)
    dodging: [],         // heroes that took the Dodge action (until their next turn)
    concentrations: {},  // heroUid -> { spellId, name, token } while that hero concentrates on a spell
    immunities: [],      // "enemyUid:actionId:heroUid": that hero resisted it and is immune for this fight
    xp: 0,
    ...(caught.side ? {
      surprise: {
        side: caught.side,
        uids: caught.uids,
        names: caught.uids.map(uid => nameOfSlot({ kind: caught.side === 'enemies' ? 'enemy' : 'player', uid })),
        reason: caught.reason,
        check: caught.check
      }
    } : {}),
    log: [
      { round: 1, kind: 'info', text: `¡Comienza el combate! Iniciativa: ${order.map(o => `${nameOfSlot(o)} ${o.initiative}`).join(', ')}.` },
      ...caught.log.map(text => ({ round: 1, kind: 'surprise', text }))
    ]
  };
  if (battlefield) {
    encounter.map = createBattleMap({
      heroUids: heroes.map(heroUid),
      enemyUids: enemies.map(e => e.uid),
      terrain: battlefield.terrain,
      ...(Number.isInteger(battlefield.size) ? { size: battlefield.size } : {}),
      ...(battlefield.layout ? { layout: battlefield.layout } : {}),
      seed: Number.isFinite(battlefield.seed) ? battlefield.seed : hashSeed([...heroes.map(heroUid), ...enemies.map(e => e.uid)].join('|')),
      surprise: caught.uids.length ? caught.side : null,
      sizes: sizesOf(enemies)
    });
    encounter.log.push({ round: 1, kind: 'info', text: `🗺️ Se lucha en un tablero de ${encounter.map.size}×${encounter.map.size} casillas (${TERRAINS[encounter.map.terrain].name.toLowerCase()}).` });
  }
  return addOpening(encounter, heroes, opening);
}

/**
 * Give a new encounter its opening strike (see below): the hero who started the
 * fight attacking plays it before the initiative. Nothing changes without a
 * hero of the fight, or once the fight has begun.
 * @param {{ heroUid, suggest?, needs?, choices? }} opening  see detectOpeningStrike in surprise.js
 */
export function addOpening(encounter, party, opening) {
  const heroes = asList(party);
  if (!opening?.heroUid || !isHeroUid(heroes, opening.heroUid) || encounter.opening || encounter.status !== 'active') return encounter;
  const attacker = heroOf(heroes, opening.heroUid);
  const caught = encounter.surprise?.side === 'enemies' && encounter.surprise.uids?.length;
  // On a map the attacker is already next to the one they strike (or the closest enemy)
  let map = encounter.map;
  if (map) {
    const from = positionOf(map, opening.heroUid);
    const targets = encounter.enemies.filter(e => e.status === 'active');
    const target = targets.find(e => e.uid === opening.suggest?.targetUid)
      || (opening.choices?.targets?.length === 1 ? targets.find(e => e.uid === opening.choices.targets[0]) : null)
      || [...targets].sort((a, b) => distance(positionOf(map, a.uid), from) - distance(positionOf(map, b.uid), from))[0];
    if (target) map = placeNextTo(map, opening.heroUid, target.uid);
  }
  return pushLog(
    {
      ...encounter,
      ...(map ? { map } : {}),
      opening: { heroUid: opening.heroUid, done: false, suggest: opening.suggest || null, needs: opening.needs || null, choices: opening.choices || null }
    },
    'opening', `⚡ Golpe de apertura: ${attacker.name} ataca antes de la iniciativa${caught ? ', con ventaja contra quien no lo ve venir' : ''}.`
  );
}

// ---------------------------------------------------------------------------
// Surprise and the opening strike
// ---------------------------------------------------------------------------
//
// SURPRISE (2024 rules): a creature that doesn't see the fight coming rolls its
// initiative with Disadvantage. Who is surprised is decided by Duncan (validated,
// see cleanSurprise in surprise.js) or by the local engine (an attack in a quiet
// scene; an ambush while exploring). When the hidden side makes a check (Stealth
// to sneak up, Deception to strike mid-conversation, the ambushers' Stealth), a
// creature whose passive Perception (10 + Wisdom modifier, + Perception for a
// hero) is equal or higher than the check notices it and is not surprised.
//
// THE OPENING STRIKE: the attack the player wrote to start the fight ("le clavo
// la daga al tabernero") is played by the game before the initiative, and it is
// that hero's turn of round 1 (their slot of round 1 is skipped; from round 2 on they
// act in their normal order; giving it up keeps the turn): a
// weapon attack or an offensive spell (attack roll, saving throw or automatic
// hit) against one enemy. Against a surprised enemy the attack roll has
// Advantage ("objetivo desprevenido"). Its damage, conditions and concentration
// count: the target may start the fight hurt or dead. While it is pending the
// fight waits for that hero (currentHeroUid is that hero): see openingAction.

/** Passive Perception: 10 + Wisdom modifier (+ Perception for a hero). */
export const passivePerception = (creature, isHero) => 10 + (isHero ? skillModifier(creature, 'perception') : mod(creature.stats?.sab));

const SKILL_NAMES = { stealth: 'Sigilo', deception: 'Engaño' };

/** Who is surprised: { side, uids, log, reason, check } (side null: nobody). */
function surprisedUids(surprise, enemies, heroes, rollDie) {
  const none = { side: null, uids: [], log: [], reason: '', check: null };
  if (!surprise || !['enemies', 'heroes'].includes(surprise.side)) return none;
  const side = surprise.side;
  const list = Array.isArray(surprise.who) ? surprise.who.map(w => String(w).toLowerCase()) : [];
  const all = !list.length || list.includes('all') || list.includes('todos');
  const matches = (...keys) => all || keys.some(k => k && list.includes(String(k).toLowerCase()));
  let candidates = side === 'enemies'
    ? enemies.filter(e => matches(e.monsterId, e.uid, e.name, e.baseName))
    : heroes.filter(h => matches(heroUid(h), h.name));
  if (!candidates.length) return none;
  const reason = typeof surprise.reason === 'string' ? surprise.reason.trim().replace(/\s+/g, ' ').slice(0, 120) : '';
  const log = [];
  let check = null;
  const skill = SKILL_NAMES[surprise.check?.skill] ? surprise.check.skill : null;
  if (skill) {
    let bonus;
    let by;
    let mods = { advantage: [], disadvantage: [], penalty: 0 };
    if (side === 'enemies') {
      // The hero who sneaks up or lies
      const hero = heroOf(heroes, surprise.check.heroUid) || heroes[0];
      bonus = skillModifier(hero, skill);
      mods = checkModifiers(hero, { ability: skill === 'stealth' ? 'des' : 'car', skillId: skill });
      by = hero.name;
    } else {
      // The ambushers: one roll with the worst Dexterity among them (as quiet as the clumsiest)
      bonus = Math.min(...enemies.map(e => mod(e.stats?.des)));
      by = 'Los atacantes';
    }
    const roll = rollD20(rollDie, mods);
    const total = roll.raw + bonus - mods.penalty;
    check = { skill, total, by };
    const noticed = [];
    candidates = candidates.filter(c => {
      const pp = passivePerception(c, side === 'heroes');
      if (pp >= total) noticed.push(`${c.name} (${pp})`);
      return pp < total;
    });
    log.push(`${by} ${side === 'enemies' ? `tira ${SKILL_NAMES[skill]}` : 'tiran Sigilo'}: ${withBonus(roll.raw, bonus - mods.penalty)} = ${total}${describeMode({ ...roll, ...mods })} contra la Percepción pasiva${noticed.length ? `; se dan cuenta: ${noticed.join(', ')}` : ': nadie se da cuenta'}.`);
  }
  if (!candidates.length) return { ...none, side, log: [...log, 'Nadie queda sorprendido.'], reason, check };
  const names = candidates.map(c => c.name);
  const many = names.length > 1;
  const whoText = side === 'enemies'
    ? `${names.join(', ')} ${many ? 'no lo ven venir: quedan sorprendidos' : 'no lo ve venir: queda sorprendido'}`
    : heroes.length > 1 && candidates.length === heroes.length
      ? 'El grupo cae en una emboscada: quedan sorprendidos'
      : `${names.join(', ')} ${many ? 'caen en una emboscada: quedan sorprendidos' : 'cae en una emboscada: queda sorprendido'}`;
  log.push(`😱 ¡Sorpresa! ${whoText}${reason ? ` (${reason})` : ''} y ${many ? 'tiran' : 'tira'} la iniciativa con desventaja.`);
  return { side, uids: candidates.map(c => (side === 'enemies' ? c.uid : heroUid(c))), log, reason, check };
}

/** The opening strike is still to be played. */
export const openingPending = encounter => Boolean(encounter?.status === 'active' && encounter.opening && !encounter.opening.done);

/** Spells that can open a fight: an attack roll, a saving throw or an automatic hit, against an enemy. */
export const OFFENSIVE_KINDS = ['attack', 'save', 'auto'];

/**
 * Play (or give up) the opening strike, then the initiative starts: the enemies
 * that won it act until a hero's turn. Same results as playerAction.
 * @param {object} action  { type: 'attack', optionId, targetUid, raging? } | { type: 'spell', spellId, targetUid }
 *   | { type: 'endTurn' } (the hero gives it up)
 */
function openingAction(encounter, party, action, rollDie) {
  const heroes = asList(party);
  const uid = encounter.opening.heroUid;
  const hero = heroOf(heroes, uid);
  let next = encounter;
  let hs = heroes;
  let animations = [];
  let result;
  const lost = lostTurnReason(hero);
  if (lost || action.type === 'endTurn') {
    next = pushLog(next, 'opening', lost ? `${hero.name} está ${lost} y no llega a atacar.` : `${hero.name} se lo piensa mejor y no ataca antes de la iniciativa.`);
    result = { skipped: true };
  } else {
    const spell = action.type === 'spell' ? spellRows(hero).find(s => s.id === action.spellId) : null;
    if (!['attack', 'spell'].includes(action.type) || (spell && !OFFENSIVE_KINDS.includes(spell.kind))) {
      return { ok: false, error: 'El golpe de apertura tiene que ser un ataque o un conjuro ofensivo.' };
    }
    const target = next.enemies.find(e => e.uid === action.targetUid && e.status === 'active');
    if (!target) return { ok: false, error: 'Elige a qué enemigo atacas.' };
    // On a map the opening strike happens where it was narrated: the attacker steps next to the target
    if (next.map && !heroActionGeometry(next, hs, uid, action, target).ok) next = { ...next, map: placeNextTo(next.map, uid, target.uid) };
    // A surprised target is caught off guard: Advantage on the attack roll (see attackModifiers)
    next = updateEnemy(next, target.uid, { unaware: Boolean(target.surprised) });
    const res = resolveHeroAction(next, hs, uid, action, rollDie);
    if (!res.ok) return res;
    ({ encounter: next, heroes: hs, animations } = res);
    next = { ...next, enemies: next.enemies.map(e => { const { unaware: _u, ...rest } = e; return rest; }) };
    const after = next.enemies.find(e => e.uid === target.uid);
    const damage = Math.max(0, target.hp - Math.max(0, after.hp));
    const used = spell?.name || attackOptions(hero).find(o => o.id === action.optionId)?.name || 'su arma';
    result = {
      targetUid: target.uid, target: target.name, with: used, damage, hp: Math.max(0, after.hp), maxHp: after.maxHp,
      status: after.status, surprised: Boolean(target.surprised)
    };
    const outcome = after.status === 'dead' ? `${target.name} cae antes de poder reaccionar`
      : after.status !== 'active' ? `${target.name} ${after.status === 'fled' ? 'huye' : 'se rinde'} antes de que empiece la pelea`
        : after.fleeing ? `${target.name} huye hacia el borde antes de que empiece la pelea`
        : damage ? `${target.name} empieza el combate herido (${after.hp}/${after.maxHp} PG)` : `${target.name} sale ileso`;
    next = pushLog(next, 'opening', `⚡ Golpe de apertura de ${hero.name} (${used.toLowerCase()}): ${damage ? `${damage} de daño` : 'no hace daño'}; ${outcome}.`, { uid: target.uid });
  }
  next = { ...next, opening: { ...next.opening, done: true, result }, actionUsed: false, bonusUsed: false };
  next = checkEnd(next, hs);
  if (next.status !== 'active') return { ok: true, encounter: next, ...out(party, hs, uid), animations };
  const ran = runTurns(next, hs, rollDie);
  return { ok: true, encounter: ran.encounter, ...out(party, ran.heroes, uid), animations };
}

/** One line for the chronicle and the campaign memory: who surprised whom, and the opening strike ('' if neither). */
export function describeSurprise(encounter, party) {
  const heroes = asList(party);
  const parts = [];
  const s = encounter?.surprise;
  if (s?.uids?.length) {
    parts.push(s.side === 'enemies'
      ? `${heroes.length > 1 ? 'el grupo' : heroes[0]?.name || 'el héroe'} sorprende a ${s.names.join(', ')}`
      : `${s.names.join(', ')} ${s.names.length > 1 ? 'caen' : 'cae'} en una emboscada`);
  }
  const r = encounter?.opening?.result;
  const who = heroOf(heroes, encounter?.opening?.heroUid)?.name;
  if (r && !r.skipped && who) {
    parts.push(`golpe de apertura de ${who} contra ${r.target} (${r.with.toLowerCase()}): ${r.damage ? `${r.damage} de daño` : 'sin daño'}${r.status === 'dead' ? `, y ${r.target} cae` : ''}`);
  }
  if (!parts.length) return '';
  const text = parts.join('; ');
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

// ---------------------------------------------------------------------------
// Saves
// ---------------------------------------------------------------------------

const UID_KEYS = new Set(['sourceUid', 'of', 'target', 'targetUid', 'actorUid', 'uid']);

/** Replace a creature id in condition sources, durations and log targets (deep). */
function renameUid(value, from, to) {
  if (Array.isArray(value)) return value.map(v => renameUid(v, from, to));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, UID_KEYS.has(k) && v === from ? to : renameUid(v, from, to)]));
}

/** Rename the lone hero's old id ('player') in a hero's own conditions. */
export const renameHeroUid = (hero, from, to) => (from === to ? hero : { ...hero, conditions: renameUid(hero.conditions || [], from, to) });

/**
 * Bring a fight in progress saved by an older version (one hero, known as
 * 'player') up to date for the party whose ids are `heroIds` (the first one is
 * the old hero): turn order slots, condition sources and durations, the Dodge,
 * concentration and gaze immunities. Fights already in the new format are kept.
 */
export function normalizeEncounter(encounter, heroIds = []) {
  if (!encounter || typeof encounter !== 'object' || !Array.isArray(encounter.order)) return encounter;
  const lead = heroIds[0] || PLAYER;
  const old = !Array.isArray(encounter.heroIds);
  if (!old) return encounter;
  const enemies = renameUid(encounter.enemies || [], PLAYER, lead);
  const order = encounter.order.map(slot => (slot.kind === 'player' ? { ...slot, uid: slot.uid || lead } : slot));
  const conc = encounter.concentration;
  const { concentration: _c, ...rest } = encounter;
  return {
    ...rest,
    enemies,
    order,
    heroIds: [lead],
    dodging: Array.isArray(encounter.dodging) ? encounter.dodging : encounter.dodging ? [lead] : [],
    concentrations: encounter.concentrations || (conc ? { [lead]: conc } : {}),
    immunities: (encounter.immunities || []).map(i => (String(i).split(':').length === 2 ? `${i}:${lead}` : i)),
    log: renameUid(encounter.log || [], PLAYER, lead)
  };
}

// ---------------------------------------------------------------------------
// State helpers
// ---------------------------------------------------------------------------

export const activeEnemies = encounter => encounter.enemies.filter(e => e.status === 'active');
/** A hero acts now: their turn, or the opening strike before the initiative. */
export const isPlayerTurn = encounter => encounter.status === 'active' && (openingPending(encounter) || encounter.order[encounter.turn]?.kind === 'player');
/** The hero whose turn it is (uid; the attacker while the opening strike is pending), or null on an enemy's turn. */
export const currentHeroUid = encounter => (openingPending(encounter) ? encounter.opening.heroUid
  : isPlayerTurn(encounter) ? encounter.order[encounter.turn].uid || PLAYER : null);
/** The spell a hero concentrates on ({ spellId, name, token }) or null. */
export const concentrationOf = (encounter, uid) => encounter?.concentrations?.[uid] || null;
export const isDodging = (encounter, uid) => Array.isArray(encounter.dodging) && encounter.dodging.includes(uid);

const pushLog = (encounter, kind, text, extra = {}) => ({
  ...encounter,
  log: [...encounter.log, { round: encounter.round, kind, text, ...extra }]
});

const updateEnemy = (encounter, uid, patch) => ({
  ...encounter,
  enemies: encounter.enemies.map(e => (e.uid === uid ? { ...e, ...patch } : e)),
  // A creature that dies, flees or surrenders leaves the board
  ...(encounter.map && patch.status && patch.status !== 'active' ? { map: removeToken(encounter.map, uid) } : {})
});

const heroOf = (heroes, uid) => heroes.find(h => heroUid(h) === uid) || null;
const isHeroUid = (heroes, uid) => Boolean(uid) && heroes.some(h => heroUid(h) === uid);

/** The creature with this uid (a hero or an enemy). */
const creatureOf = (encounter, heroes, uid) => heroOf(heroes, uid) || encounter.enemies.find(e => e.uid === uid);

/** Replace a creature of the fight. */
const putCreature = (encounter, heroes, uid, creature) => (isHeroUid(heroes, uid)
  ? { encounter, heroes: heroes.map(h => (heroUid(h) === uid ? creature : h)) }
  : { encounter: { ...encounter, enemies: encounter.enemies.map(e => (e.uid === uid ? creature : e)) }, heroes });

const nameIn = (encounter, heroes) => uid => creatureOf(encounter, heroes, uid)?.name || 'alguien';
const saveBonusOf = (heroes, creature, uid, ability) => (isHeroUid(heroes, uid) ? playerSaveBonus(creature, ability) : enemySaveBonus(creature, ability));
const allUids = (encounter, heroes, { activeOnly = true } = {}) => [
  ...heroes.map(heroUid),
  ...encounter.enemies.filter(e => !activeOnly || e.status === 'active').map(e => e.uid)
];

/** XP of the creatures the party overcame (killed, routed or captured). */
const overcomeXp = (encounter, includeRouted = true) => encounter.enemies
  .filter(e => e.status === 'dead' || (includeRouted && (e.status === 'fled' || e.status === 'surrendered')))
  .reduce((sum, e) => sum + (e.xp || 0), 0);

// ---------------------------------------------------------------------------
// The battle map (see battlemap.js and the top of this file)
// ---------------------------------------------------------------------------

/** Squares on a side of the big creatures of a fight ({ uid: n }, for the board). */
const sizesOf = enemies => Object.fromEntries((enemies || []).map(e => [e.uid, squaresForSize(e.size)]).filter(([, n]) => n > 1));

/** Heroes who left the board (they are out of this fight). */
export const escapedFrom = encounter => encounter?.escaped || [];

/** Creatures that can still act: they flank, threaten and make opportunity attacks. */
export const canActIn = (encounter, heroes) => uid => {
  if (isHeroUid(heroes, uid)) {
    const hero = heroOf(heroes, uid);
    return !isDown(hero) && !isIncapacitated(hero);
  }
  const enemy = encounter.enemies.find(e => e.uid === uid);
  return Boolean(enemy) && enemy.status === 'active' && !isIncapacitated(enemy);
};

/** Squares a hero can walk in a turn (conditions, injured legs, heavy armor). */
export const heroSpeedSquares = hero => squaresOf(speedWithConditions(hero, speedInMetres(hero)));
/** Squares a creature can walk in a turn. */
export const enemySpeedSquares = enemy => squaresOf(speedWithConditions(enemy, Number.isFinite(enemy?.speed) ? enemy.speed : DEFAULT_SPEED_M));

/** The movement of the hero whose turn it is ({ uid, key, left, speed, dashed, disengaged }), or null. */
export const turnMovement = encounter => (encounter?.map && encounter.move && encounter.move.key === turnKey(encounter) ? encounter.move : null);

const reactionReady = (encounter, uid) => !(encounter.reacted || []).includes(uid);
const metres = squares => `${(squares * SQUARE_M).toLocaleString('es-ES')} m`;

/** The hero's best melee option (for opportunity attacks), or null. */
const meleeOptionOf = hero => attackOptions(hero)
  .filter(o => optionRange(o).reach > 0)
  .sort((a, b) => (averageOf(b.damage) + b.damageBonus) - (averageOf(a.damage) + a.damageBonus))[0] || null;

/** Enemies whose reach `moverUid` (a hero) would provoke when leaving it. */
function enemyThreats(encounter, heroes, moverUid) {
  return activeEnemies(encounter)
    .filter(e => !isIncapacitated(e) && reactionReady(encounter, e.uid) && !charmedByHero(e, moverUid) && monsterReach(e) > 0 && positionOf(encounter.map, e.uid))
    .map(e => ({ uid: e.uid, cell: positionOf(encounter.map, e.uid), reach: monsterReach(e) }));
}

/** Heroes whose reach `moverUid` (an enemy) would provoke when leaving it. */
function heroThreats(encounter, heroes, moverUid) {
  return heroes
    .filter(h => !isDown(h) && !isIncapacitated(h) && reactionReady(encounter, heroUid(h)) && positionOf(encounter.map, heroUid(h))
      && !conditionsOf(h).some(c => c.id === 'encantado' && c.sourceUid === moverUid))
    .map(h => ({ h, option: meleeOptionOf(h) }))
    .filter(x => x.option)
    .map(({ h, option }) => ({ uid: heroUid(h), cell: positionOf(encounter.map, heroUid(h)), reach: optionRange(option).reach }));
}

/** Reach and range of what a hero attacks with (a weapon option or a spell attack), or null if the map doesn't limit it. */
function heroActionRange(hero, action) {
  if (action.type === 'attack') {
    const option = attackOptions(hero).find(o => o.id === action.optionId);
    return option ? optionRange(option) : null;
  }
  if (action.type === 'spell') {
    const spell = spellRows(hero).find(s => s.id === action.spellId);
    if (!spell || !OFFENSIVE_KINDS.includes(spell.kind)) return null;
    return spellRange(action.spellId);
  }
  return null;
}

/** Reach of a single-target spell: touch spells need to be next to the target, the rest their range (data/spellAreas.js). */
export function spellRange(spellId) {
  if (TOUCH_SPELLS.includes(spellId)) return { reach: 1, normal: 0, long: 0 };
  const squares = squaresOf(SPELL_RANGES[spellId] || DEFAULT_SPELL_RANGE_M);
  return { reach: 0, normal: squares, long: squares };
}

/** "(media cobertura: +2 CA)" for a log line ('' without cover). */
const coverText = (cover, what = 'CA') => (cover && COVER[cover]?.bonus ? ` (${COVER[cover].name}: +${COVER[cover].bonus} ${what})` : '');

/** What the map says about a hero's attack on `target` (always ok without a map or a range). */
export function heroActionGeometry(encounter, heroes, uid, action, target) {
  if (!encounter?.map || !target) return { ok: true, advantage: [], disadvantage: [] };
  const hs = asList(heroes);
  const range = heroActionRange(heroOf(hs, uid), action);
  return range ? attackGeometry(encounter.map, uid, target.uid, range, canActIn(encounter, hs)) : { ok: true, advantage: [], disadvantage: [] };
}

/** An opportunity attack of `attackerUid` (its Reaction) on `moverUid`, who leaves its reach. */
function opportunityAttack(encounter, heroes, attackerUid, moverUid, rollDie) {
  const next = { ...encounter, reacted: [...new Set([...(encounter.reacted || []), attackerUid])] };
  const canAct = canActIn(next, heroes);
  if (isHeroUid(heroes, attackerUid)) {
    const hero = heroOf(heroes, attackerUid);
    const enemy = next.enemies.find(e => e.uid === moverUid);
    const option = meleeOptionOf(hero);
    if (!option || !enemy) return { encounter: next, heroes };
    const geo = attackGeometry(next.map, attackerUid, moverUid, optionRange(option), canAct);
    const res = resolveAttack(hero, option.id, rollDie, { targetAC: enemy.ac, target: enemy, targetUid: moverUid, position: { ...geo, ranged: false }, single: true, dodging: isDodging(next, moverUid) });
    if (!res.ok) return { encounter: next, heroes };
    const { attack } = res;
    const r = attack.rolls[0];
    const how = describeMode({ mode: attack.mode, advantage: attack.advantage ? attack.advantage.split(', ') : [], disadvantage: attack.disadvantage ? attack.disadvantage.split(', ') : [] });
    const logged = pushLog(next, r.crit ? 'crit' : r.hit ? 'hit' : 'miss',
      `⚔️ Ataque de oportunidad: ${enemy.name} se aleja y ${hero.name} le lanza un golpe con ${option.name.toLowerCase()}: ${withBonus(r.raw, r.total - r.raw)} = ${r.total} vs CA ${enemy.ac}${how} → ${r.hit ? `${attack.totalDamage} de daño` : 'falla'}.`,
      { uid: moverUid, opportunity: true });
    return damageEnemy(logged, heroes, moverUid, attack.totalDamage, rollDie, attackerUid);
  }
  const enemy = next.enemies.find(e => e.uid === attackerUid);
  const action = bestMeleeAction(enemy);
  if (!enemy || !action) return { encounter: next, heroes };
  const geo = attackGeometry(next.map, attackerUid, moverUid, monsterActionRange(enemy, action), canAct);
  const logged = pushLog(next, 'tactic', `⚔️ ${enemy.name} aprovecha que ${heroOf(heroes, moverUid).name} se aleja: ataque de oportunidad.`, { uid: attackerUid, target: moverUid, opportunity: true });
  return enemyAttack(logged, enemy, action, heroes, moverUid, rollDie, geo.ok ? geo : null);
}

/** The mover can go on after an opportunity attack (still standing and able to move). */
const stillMoving = (encounter, heroes, uid) => {
  const c = creatureOf(encounter, heroes, uid);
  if (!c) return false;
  if (isHeroUid(heroes, uid)) return !isDown(c) && !isIncapacitated(c) && !speedZeroReason(c);
  return c.status === 'active' && !isIncapacitated(c) && !speedZeroReason(c);
};

/**
 * Walk a path square by square: leaving a threat's reach triggers its
 * opportunity attack (before the step). Stops where the mover falls or is held.
 * @returns {{ encounter, heroes, walked: number }}  squares actually walked
 */
function walkPath(encounter, heroes, uid, path, threats, rollDie) {
  let next = encounter;
  let hs = heroes;
  const pending = [...threats];
  let at = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const now = pending.filter(t => distance(path[i], t.cell) <= t.reach && distance(path[i + 1], t.cell) > t.reach);
    for (const t of now) {
      pending.splice(pending.indexOf(t), 1);
      if (!canActIn(next, hs)(t.uid)) continue;
      next = { ...next, map: moveToken(next.map, uid, path[i]) };
      ({ encounter: next, heroes: hs } = opportunityAttack(next, hs, t.uid, uid, rollDie));
      if (!stillMoving(next, hs, uid) || next.status !== 'active') return { encounter: next, heroes: hs, walked: i };
    }
    // Stepping into a lasting zone: its save, once per turn
    if ((next.zones || []).length && zonesEntered(next, uid, path[i], path[i + 1]).length) {
      next = { ...next, map: moveToken(next.map, uid, path[i + 1]) };
      ({ encounter: next, heroes: hs } = zoneEnter(next, hs, uid, path[i], path[i + 1], rollDie));
      if (!stillMoving(next, hs, uid) || next.status !== 'active') return { encounter: next, heroes: hs, walked: i + 1 };
    }
    // A hero or a creature steps on a hidden trap of the DM: it springs and the mover stops there
    const trap = trapUnder(next, uid, path[i + 1]);
    if (trap) {
      next = { ...next, map: moveToken(next.map, uid, path[i + 1]) };
      ({ encounter: next, heroes: hs } = springTrap(next, hs, uid, trap, rollDie));
      return { encounter: next, heroes: hs, walked: i + 1 };
    }
    at = i + 1;
  }
  return { encounter: { ...next, map: moveToken(next.map, uid, path[at]) }, heroes: hs, walked: at };
}

/** The hero whose turn it is moves to `to` (see playerAction). */
function heroMove(encounter, heroes, uid, to, rollDie) {
  const move = turnMovement(encounter);
  const hero = heroOf(heroes, uid);
  if (!encounter.map) return { ok: false, error: 'Este combate no tiene tablero.' };
  if (!move || move.uid !== uid) return { ok: false, error: 'No es tu turno.' };
  const stuck = speedZeroReason(hero);
  if (stuck) return { ok: false, error: `No puedes moverte: estás ${stuck.toLowerCase()}.` };
  if (!to || !inBounds(encounter.map, to)) return { ok: false, error: 'Esa casilla no está en el tablero.' };
  const canAct = canActIn(encounter, heroes);
  const threats = move.disengaged ? [] : enemyThreats(encounter, heroes, uid);
  const options = movementOptions(encounter.map, uid, { steps: move.left, threats, canPass: u => !canAct(u) });
  const option = options.get(cellKey(to));
  if (!option || option.steps === 0) {
    return { ok: false, error: move.left ? `No llegas a esa casilla: te quedan ${metres(move.left)} de movimiento.` : 'Ya no te queda movimiento este turno.' };
  }
  let next = encounter;
  let hs = heroes;
  let walked;
  ({ encounter: next, heroes: hs, walked } = walkPath(next, hs, uid, option.path, threats, rollDie));
  const spent = pathCost(encounter.map, option.path.slice(0, walked + 1));
  if (next.move) next = { ...next, move: { ...next.move, left: Math.max(0, next.move.left - spent) } };
  if (walked) {
    const rough = spent > walked ? ' (por terreno difícil, le cuesta el doble)' : '';
    next = pushLog(next, 'move', `${hero.name} se mueve ${metres(walked)}${rough}${walked < option.path.length - 1 ? ' y no puede seguir' : ''}.`, { uid });
  }
  return { ok: true, encounter: next, heroes: hs };
}

/**
 * The hero whose turn it is leaves the board from an edge square (see the top of
 * the file): the threats around get their opportunity attacks, then the hero is
 * out of the fight and their turn ends.
 */
function heroLeave(encounter, heroes, uid, rollDie) {
  const move = turnMovement(encounter);
  const hero = heroOf(heroes, uid);
  if (!encounter.map) return { ok: false, error: 'Este combate no tiene tablero.' };
  if (!move || move.uid !== uid) return { ok: false, error: 'No es tu turno.' };
  const stuck = speedZeroReason(hero);
  if (stuck) return { ok: false, error: `No puedes moverte: estás ${stuck.toLowerCase()}.` };
  if (!move.left) return { ok: false, error: 'Ya no te queda movimiento para salir del tablero.' };
  const at = positionOf(encounter.map, uid);
  if (!onEdge(encounter.map, at)) return { ok: false, error: 'Para salir del combate tienes que estar en el borde del tablero.' };
  let next = encounter;
  let hs = heroes;
  // Leaving the board leaves everyone's reach
  const threats = move.disengaged ? [] : enemyThreats(encounter, heroes, uid).filter(t => distance(at, t.cell) <= t.reach);
  for (const t of threats) {
    if (!canActIn(next, hs)(t.uid)) continue;
    ({ encounter: next, heroes: hs } = opportunityAttack(next, hs, t.uid, uid, rollDie));
    if (!stillMoving(next, hs, uid) || next.status !== 'active') {
      return { ok: true, encounter: pushLog(next, 'info', `${hero.name} no consigue salir del tablero.`, { uid }), heroes: hs, stopped: true };
    }
  }
  next = { ...next, map: removeToken(next.map, uid), escaped: [...new Set([...escapedFrom(next), uid])], move: { ...next.move, left: 0 } };
  next = pushLog(next, 'flee', `🏃 ${hero.name} sale por el borde del tablero y abandona el combate.`, { uid });
  return { ok: true, encounter: next, heroes: hs, left: true };
}

/**
 * What the hero whose turn it is can do on the map now (for the combat view):
 * the cells they can move to (and whom each would provoke) and, for each enemy,
 * whether an attack option reaches it (skipped with `reach: false`). null without a map.
 * @returns {null | { left, cells: { x, y, steps, provokes: string[] }[], canLeave: boolean,
 *   inReach: { [enemyUid]: { optionIds: string[], disadvantage: boolean, advantage: boolean, cover } } }}
 *   steps: movement it costs (difficult terrain counts twice); canLeave: on an edge square with movement left
 */
export function mapChoices(encounter, party, { reach = true } = {}) {
  const heroes = asList(party);
  const uid = currentHeroUid(encounter);
  if (!encounter?.map || !uid || openingPending(encounter)) return null;
  const hero = heroOf(heroes, uid);
  if (!hero) return null;
  const move = turnMovement(encounter);
  const canAct = canActIn(encounter, heroes);
  const left = move?.uid === uid && !speedZeroReason(hero) ? move.left : 0;
  const threats = move?.disengaged ? [] : enemyThreats(encounter, heroes, uid);
  const cells = [...movementOptions(encounter.map, uid, { steps: left, threats, canPass: u => !canAct(u) }).values()]
    .filter(o => o.steps > 0)
    .map(o => ({ x: o.cell.x, y: o.cell.y, steps: o.steps, provokes: o.provokes }));
  const inReach = {};
  const options = reach ? attackOptions(hero) : [];
  if (reach) activeEnemies(encounter).forEach(e => {
    const fits = options.map(o => ({ o, geo: attackGeometry(encounter.map, uid, e.uid, optionRange(o), canAct) })).filter(x => x.geo.ok);
    if (fits.length) {
      inReach[e.uid] = {
        optionIds: fits.map(x => x.o.id),
        disadvantage: fits.every(x => x.geo.disadvantage.length),
        advantage: fits.some(x => x.geo.advantage.length),
        cover: fits[0].geo.cover || null
      };
    }
  });
  const canLeave = left > 0 && onEdge(encounter.map, positionOf(encounter.map, uid));
  return { left, cells, inReach, disengaged: Boolean(move?.disengaged), dashed: Boolean(move?.dashed), canLeave };
}

/**
 * Bring a saved fight's board up to date, or give an active fight without one a
 * new board (a fight saved before the map existed): heroes at the bottom,
 * enemies at the top, open ground. Finished fights are left alone.
 */
export function withBattleMap(encounter, { terrain = 'open', seed = null, heroes = [] } = {}) {
  if (!encounter || typeof encounter !== 'object' || !Array.isArray(encounter.enemies) || !Array.isArray(encounter.order)) return encounter;
  const heroUids = Array.isArray(encounter.heroIds) ? encounter.heroIds : [PLAYER];
  const enemyUids = encounter.enemies.filter(e => e.status === 'active').map(e => e.uid);
  const present = heroUids.filter(u => !(encounter.escaped || []).includes(u));
  const sizes = sizesOf(encounter.enemies);
  const fixed = normalizeBattleMap(encounter.map, { heroUids: present, enemyUids, sizes });
  if (fixed) return { ...encounter, map: fixed };
  if (encounter.status !== 'active') return encounter;
  const map = createBattleMap({ heroUids: present, enemyUids, terrain, sizes, seed: Number.isFinite(seed) ? seed : hashSeed([...heroUids, ...enemyUids].join('|')) });
  // Saved in the middle of a hero's turn: that hero gets their whole movement
  const uid = openingPending(encounter) ? null : currentHeroUid(encounter);
  const hero = uid ? heroOf(asList(heroes), uid) : null;
  const speed = hero ? heroSpeedSquares(hero) : squaresOf(DEFAULT_SPEED_M);
  const move = uid ? { uid, key: turnKey(encounter), left: speed, speed, dashed: false, disengaged: false } : null;
  return {
    ...encounter,
    map,
    move,
    log: [...(encounter.log || []), { round: encounter.round, kind: 'info', text: '🗺️ Este combate empezó antes de que existiera el tablero: se coloca a todos en un campo abierto, el grupo abajo y los enemigos arriba.' }]
  };
}

function checkEnd(encounter, heroes) {
  if (encounter.status !== 'active') return encounter;
  const gone = escapedFrom(encounter);
  const present = heroes.filter(h => !gone.includes(heroUid(h)));
  if (gone.length && present.every(isDown)) {
    // Everybody still standing left the board: the fight ends as a flight
    const xp = overcomeXp(encounter, false);
    const fallen = present.length ? ' Vuelven a por los caídos cuando los enemigos se marchan.' : '';
    const who = heroes.length === 1 ? `${heroes[0].name} ha escapado del combate.` : 'Los que seguían en pie han escapado del combate.';
    return pushLog({ ...encounter, status: 'fled', xp }, 'end', `${who}${fallen}${xp ? ` +${xp} PX por los enemigos abatidos.` : ''}`);
  }
  if (heroes.every(isDown)) {
    const text = heroes.length === 1
      ? `${heroes[0].name} cae inconsciente. El combate ha terminado.`
      : 'Todo el grupo ha caído. El combate ha terminado.';
    return pushLog({ ...encounter, status: 'defeat', xp: 0 }, 'end', text);
  }
  if (activeEnemies(encounter).length === 0) {
    const xp = overcomeXp(encounter);
    return pushLog({ ...encounter, status: 'victory', xp }, 'end', `¡Victoria! No queda ningún enemigo en pie. +${xp} PX.`);
  }
  return encounter;
}

// ---------------------------------------------------------------------------
// Conditions in a fight
// ---------------------------------------------------------------------------

/** Log lines for conditions that ended. */
function logEnded(encounter, who, removed, why = '') {
  let next = encounter;
  const seen = new Set();
  removed.forEach(c => {
    if (seen.has(c.id)) return;
    seen.add(c.id);
    next = pushLog(next, 'conditionEnd', `${who} ya no está ${lower(c.id)}${why}.`, { condition: c.id, change: 'end' });
  });
  return next;
}

/**
 * Apply condition specs (monster attack, spell...) to a creature of the fight.
 * A spec with `save` lets the target resist it with that saving throw.
 * @returns {{ encounter, heroes, applied: object[] }}
 */
function applySpecs(encounter, heroes, targetUid, specs, { sourceUid = null, actorUid = null, concentration = null, rollDie }) {
  let next = encounter;
  let hs = heroes;
  const applied = [];
  const suffix = `${sourceUid || 'x'}-${next.round}-${next.log.length}`;
  const source = sourceUid ? nameIn(next, hs)(sourceUid) : '';
  const targetIsHero = isHeroUid(hs, targetUid);
  for (const spec of specs) {
    let target = creatureOf(next, hs, targetUid);
    if (!target || (!targetIsHero && target.status !== 'active')) break;
    if (spec.save) {
      const save = rollSave(target, spec.save.ability, saveBonusOf(hs, target, targetUid, spec.save.ability), spec.save.dc, rollDie, poisonExtra({ conditions: [spec.id] }));
      next = pushLog(next, save.success ? 'miss' : 'condition',
        `${target.name}: salvación de ${abilityName(spec.save.ability)} ${save.text} → ${save.success ? `evita quedar ${lower(spec.id)}` : 'falla'}.`);
      if (save.success) continue;
    }
    const condition = createCondition({ ...spec, ...(spec.group ? { group: `${spec.group}-${suffix}` } : {}) }, { sourceUid, source, targetUid, actorUid, concentration });
    const result = addCondition(target, condition);
    if (result.immune) {
      next = pushLog(next, 'info', `${target.name} es inmune a la condición ${lower(spec.id)}.`);
      continue;
    }
    if (!result.added) continue;
    target = result.creature;
    ({ encounter: next, heroes: hs } = putCreature(next, hs, targetUid, target));
    applied.push(result.condition);
    const level = result.condition.id === 'agotamiento' ? ` (nivel ${result.condition.level})` : '';
    next = pushLog(next, 'condition', `${target.name} queda ${lower(spec.id)}${level}: ${describeDuration(result.condition, nameIn(next, hs))}.`, { condition: spec.id, change: 'add', target: targetUid });
  }
  // Linked conditions whose main condition was resisted are dropped
  const target = creatureOf(next, hs, targetUid);
  if (target) {
    const { creature, removed } = removeConditions(target, () => false);
    if (removed.length) ({ encounter: next, heroes: hs } = putCreature(next, hs, targetUid, creature));
  }
  return { encounter: next, heroes: hs, applied };
}

const setConcentration = (encounter, uid, value) => {
  const map = { ...(encounter.concentrations || {}) };
  if (value) map[uid] = value;
  else delete map[uid];
  return { ...encounter, concentrations: map };
};

/** End a hero's concentration: the conditions of that spell end on every creature. */
function endConcentration(encounter, heroes, uid, why) {
  const conc = concentrationOf(encounter, uid);
  if (!conc) return { encounter, heroes };
  const caster = heroOf(heroes, uid);
  let next = pushLog(setConcentration(encounter, uid, null), 'conditionEnd', `${caster?.name || 'Alguien'} pierde la concentración en ${conc.name}${why ? ` (${why})` : ''}.`);
  let hs = heroes;
  next = expireZones(next, hs);
  allUids(next, hs, { activeOnly: false }).forEach(id => {
    const creature = creatureOf(next, hs, id);
    const { creature: freed, removed } = removeConditions(creature, c => c.concentration === conc.token);
    if (!removed.length) return;
    ({ encounter: next, heroes: hs } = putCreature(next, hs, id, freed));
    next = logEnded(next, creature.name, removed);
  });
  return { encounter: next, heroes: hs };
}

/** A hero takes damage while concentrating: Constitution save, DC 10 or half the damage (max 30). */
function concentrationCheck(encounter, heroes, uid, amount, rollDie) {
  const conc = concentrationOf(encounter, uid);
  const hero = heroOf(heroes, uid);
  if (!conc || amount <= 0 || !hero || hero.hp <= 0) return { encounter, heroes };
  const dc = Math.min(30, Math.max(10, Math.floor(amount / 2)));
  const save = rollSave(hero, 'con', playerSaveBonus(hero, 'con'), dc, rollDie);
  if (save.success) {
    return { encounter: pushLog(encounter, 'info', `${hero.name} mantiene la concentración en ${conc.name} (Constitución ${save.text}).`), heroes };
  }
  return endConcentration(encounter, heroes, uid, `Constitución ${save.text}`);
}

/** A creature takes damage: sleep and charms end, some effects allow a new save. */
function conditionsAfterDamage(encounter, heroes, uid, rollDie) {
  let next = encounter;
  let hs = heroes;
  let creature = creatureOf(next, hs, uid);
  if (!creature || !conditionsOf(creature).length) return { encounter: next, heroes: hs };
  const ended = removeConditions(creature, c => c.endsOnDamage);
  if (ended.removed.length) {
    creature = ended.creature;
    ({ encounter: next, heroes: hs } = putCreature(next, hs, uid, creature));
    next = logEnded(next, creature.name, ended.removed, ' (el daño rompe el efecto)');
  }
  for (const c of conditionsOf(creature).filter(x => x.saveOnDamage && x.duration?.type === 'save')) {
    creature = creatureOf(next, hs, uid);
    const extra = poisonExtra({ conditions: [c.id] }, c.saveOnDamage === 'advantage' ? { advantage: ['por el daño'] } : {});
    const save = rollSave(creature, c.duration.ability, saveBonusOf(hs, creature, uid, c.duration.ability), c.duration.dc, rollDie, extra);
    if (!save.success) {
      next = pushLog(next, 'info', `${creature.name} repite la salvación al recibir daño: ${abilityName(c.duration.ability)} ${save.text} → sigue ${lower(c.id)}.`);
      continue;
    }
    const { creature: freed, removed } = removeConditions(creature, x => x.key === c.key);
    ({ encounter: next, heroes: hs } = putCreature(next, hs, uid, freed));
    next = logEnded(next, creature.name, removed, ` (supera la salvación de ${abilityName(c.duration.ability)} al recibir daño: ${save.text})`);
  }
  return { encounter: next, heroes: hs };
}

/**
 * Conditions that depend on another creature end when it is gone: a grapple ends if
 * the grappler falls, flees or is incapacitated; fear and charm end when their
 * source is no longer in the fight. Also a hero's concentration ends if that hero
 * is incapacitated (unconscious included).
 */
function cleanupSources(encounter, heroes) {
  let next = encounter;
  let hs = heroes;
  const gone = uid => {
    if (!uid || isHeroUid(hs, uid) || uid === PLAYER) return false;
    const src = next.enemies.find(e => e.uid === uid);
    return !src || src.status !== 'active';
  };
  allUids(next, hs).forEach(uid => {
    const creature = creatureOf(next, hs, uid);
    const { creature: freed, removed } = removeConditions(creature, c => {
      if (!c.sourceUid || c.keepsWithoutSource) return false;
      if (gone(c.sourceUid)) return true;
      if (c.id === 'agarrado') {
        const grappler = creatureOf(next, hs, c.sourceUid);
        return Boolean(grappler) && isIncapacitated(grappler);
      }
      return false;
    });
    if (!removed.length) return;
    ({ encounter: next, heroes: hs } = putCreature(next, hs, uid, freed));
    next = logEnded(next, creature.name, removed, ' (su causa ya no está)');
  });
  hs.forEach(hero => {
    const uid = heroUid(hero);
    if (concentrationOf(next, uid) && isIncapacitated(heroOf(hs, uid))) {
      ({ encounter: next, heroes: hs } = endConcentration(next, hs, uid, 'está incapacitado'));
    }
  });
  return { encounter: next, heroes: hs };
}

/** A turn starts or ends: count down the durations tied to it on every creature. Sleep may deepen. */
function tickAll(encounter, heroes, at, uid, rollDie) {
  let next = encounter;
  let hs = heroes;
  for (const target of allUids(next, hs)) {
    const creature = creatureOf(next, hs, target);
    const { creature: ticked, expired } = tickDurations(creature, at, uid);
    if (!expired.length) continue;
    ({ encounter: next, heroes: hs } = putCreature(next, hs, target, ticked));
    next = logEnded(next, creature.name, expired);
    // Sleep: when the first effect ends, a second save or it falls Unconscious
    for (const c of expired.filter(x => x.thenSave?.save)) {
      const current = creatureOf(next, hs, target);
      const { ability, dc } = c.thenSave.save;
      const save = rollSave(current, ability, saveBonusOf(hs, current, target, ability), dc, rollDie);
      next = pushLog(next, save.success ? 'info' : 'condition', `${current.name} repite la salvación de ${abilityName(ability)}: ${save.text} → ${save.success ? 'se sacude el efecto' : 'falla'}.`);
      if (!save.success) {
        ({ encounter: next, heroes: hs } = applySpecs(next, hs, target, c.thenSave.apply, { sourceUid: c.sourceUid, actorUid: uid, concentration: c.concentration, rollDie }));
      }
    }
  }
  return { encounter: next, heroes: hs };
}

/** Repeated saving throws at the end of a creature's turn. */
function endOfTurnSaves(encounter, heroes, uid, rollDie) {
  let next = encounter;
  let hs = heroes;
  const pending = conditionsOf(creatureOf(next, hs, uid)).filter(c => c.duration?.type === 'save');
  for (const c of pending) {
    const creature = creatureOf(next, hs, uid);
    if (!conditionsOf(creature).some(x => x.key === c.key)) continue;
    const d = c.duration;
    const save = rollSave(creature, d.ability, saveBonusOf(hs, creature, uid, d.ability), d.dc, rollDie, poisonExtra({ conditions: [c.id] }));
    const rounds = (d.rounds || 0) + 1;
    const fails = (d.fails || 0) + (save.success ? 0 : 1);
    const successes = (d.successes || 0) + (save.success ? 1 : 0);
    const needed = d.worsen ? 3 : 1;
    const label = `${creature.name} repite la salvación de ${abilityName(d.ability)} (${lower(c.id)}): ${save.text}`;
    if (successes >= needed) {
      const { creature: freed, removed } = removeConditions(creature, x => x.key === c.key);
      ({ encounter: next, heroes: hs } = putCreature(next, hs, uid, freed));
      next = pushLog(next, 'info', `${label} → la supera.`);
      next = logEnded(next, creature.name, removed);
      continue;
    }
    if (d.worsen && fails >= d.worsen.after) {
      const { creature: freed } = removeConditions(creature, x => x.key === c.key);
      ({ encounter: next, heroes: hs } = putCreature(next, hs, uid, freed));
      next = pushLog(next, 'condition', `${label} → falla por ${fails}.ª vez.`);
      ({ encounter: next, heroes: hs } = applySpecs(next, hs, uid, [{ id: d.worsen.to, duration: 'permanent' }], { sourceUid: c.sourceUid, actorUid: uid, rollDie }));
      continue;
    }
    if (d.maxRounds && rounds >= d.maxRounds) {
      const { creature: freed, removed } = removeConditions(creature, x => x.key === c.key);
      ({ encounter: next, heroes: hs } = putCreature(next, hs, uid, freed));
      next = logEnded(next, creature.name, removed, ' (se acaba la duración)');
      continue;
    }
    const updated = { ...c, duration: { ...d, rounds, fails, successes } };
    ({ encounter: next, heroes: hs } = putCreature(next, hs, uid, { ...creature, conditions: conditionsOf(creature).map(x => (x.key === c.key ? updated : x)) }));
    next = pushLog(next, 'info', `${label} → ${save.success ? `la supera (${successes} de ${needed})` : `falla y sigue ${lower(c.id)}`}.`);
  }
  return { encounter: next, heroes: hs };
}

/** A creature able to move stands up from prone at the start of its turn (half its movement). */
function standUp(encounter, heroes, uid) {
  const creature = creatureOf(encounter, heroes, uid);
  if (!conditionsOf(creature).some(c => c.id === 'derribado' && c.duration?.type === 'prone')) return { encounter, heroes };
  if (isIncapacitated(creature) || speedZeroReason(creature)) return { encounter, heroes };
  const { creature: up } = removeConditions(creature, c => c.id === 'derribado' && c.duration?.type === 'prone');
  const placed = putCreature(encounter, heroes, uid, up);
  return { encounter: pushLog(placed.encounter, 'conditionEnd', `${creature.name} se levanta del suelo (gasta la mitad de su movimiento).`, { condition: 'derribado', change: 'end' }), heroes: placed.heroes };
}

/** Start of a creature's turn. */
function beginTurn(encounter, heroes, uid, rollDie) {
  // Its Reaction comes back, and its Dodge ends
  let next = (encounter.reacted || []).includes(uid) ? { ...encounter, reacted: encounter.reacted.filter(u => u !== uid) } : encounter;
  if (isDodging(next, uid)) next = { ...next, dodging: next.dodging.filter(u => u !== uid) };
  let hs = heroes;
  ({ encounter: next, heroes: hs } = tickAll(next, hs, 'start', uid, rollDie));
  ({ encounter: next, heroes: hs } = standUp(next, hs, uid));
  return cleanupSources(next, hs);
}

/** End of a creature's turn. */
function finishTurn(encounter, heroes, uid, rollDie) {
  let next = encounter;
  let hs = heroes;
  ({ encounter: next, heroes: hs } = zoneTurnEnd(next, hs, uid, rollDie));
  ({ encounter: next, heroes: hs } = endOfTurnSaves(next, hs, uid, rollDie));
  ({ encounter: next, heroes: hs } = tickAll(next, hs, 'end', uid, rollDie));
  return cleanupSources(next, hs);
}

const turnKey = encounter => `${encounter.round}:${encounter.turn}`;

/** Start a hero's turn once (their Dodge ends, durations tick, they stand up). */
function beginPlayerTurn(encounter, heroes, uid, rollDie) {
  if (encounter.turnStarted === turnKey(encounter)) return { encounter, heroes };
  const started = { ...encounter, turnStarted: turnKey(encounter), dodging: (encounter.dodging || []).filter(id => id !== uid) };
  const wasProne = hasCondition(heroOf(heroes, uid), 'derribado');
  const begun = beginTurn(started, heroes, uid, rollDie);
  if (!begun.encounter.map) return begun;
  // The movement of the turn: standing up from prone costs half of it
  const hero = heroOf(begun.heroes, uid);
  const speed = heroSpeedSquares(hero);
  const left = hasCondition(hero, 'derribado') ? 0 : wasProne ? Math.floor(speed / 2) : speed;
  return { ...begun, encounter: { ...begun.encounter, move: { uid, key: turnKey(begun.encounter), left, speed, dashed: false, disengaged: false } } };
}

/** Why the creature loses its turn (null if it can act). */
function lostTurnReason(creature) {
  const ids = activeIds(creature);
  const id = ['petrificado', 'paralizado', 'aturdido', 'inconsciente', 'incapacitado'].find(c => ids.has(c));
  return id ? lower(id) : null;
}

/** Morale: a hurt creature (or one whose leader fell) may flee or surrender. */
function moraleCheck(encounter, uid, rollDie, reason, flags = ['moraleChecked']) {
  // A creature the human DM plays flees or gives up when the DM says so
  if (dmControls(encounter, uid)) return encounter;
  const enemy = encounter.enemies.find(e => e.uid === uid);
  if (!enemy || enemy.status !== 'active' || enemy.fleeing || !canPanic(enemy) || enemy[flags[0]]) return encounter;
  const roll = rollDie(20);
  const total = roll + enemySaveBonus(enemy, 'sab');
  let next = updateEnemy(encounter, uid, Object.fromEntries(flags.map(f => [f, true])));
  if (total >= MORALE_DC) {
    return pushLog(next, 'morale', `${enemy.name} ${reason} pero aguanta (moral ${withBonus(roll, total - roll)} = ${total} vs CD ${MORALE_DC}).`);
  }
  const flees = FLEEING_TYPES.includes(enemy.type);
  // On the board it runs for the edge on its turns (enemyFlees); without one it is gone at once
  if (flees && next.map && positionOf(next.map, uid)) {
    next = updateEnemy(next, uid, { fleeing: true, targetUid: null });
    return pushLog(next, 'morale', `${enemy.name} ${reason} y se viene abajo: huye despavorido hacia el borde del tablero (moral ${total} vs CD ${MORALE_DC}).`, { uid, outcome: 'fleeing' });
  }
  next = updateEnemy(next, uid, { status: flees ? 'fled' : 'surrendered' });
  return pushLog(next, 'morale', `${enemy.name} ${reason} y se viene abajo: ${flees ? 'huye despavorido' : 'suelta las armas y se rinde'} (moral ${total} vs CD ${MORALE_DC}).`, { uid, outcome: flees ? 'fled' : 'surrendered' });
}

/** A creature that broke and runs for the edge of the board (still in the fight until it gets out). */
export const isFleeing = enemy => Boolean(enemy) && enemy.status === 'active' && Boolean(enemy.fleeing);

/** A leader is stronger than every other creature of the encounter, or a named elite. */
function isLeaderOf(encounter, uid) {
  const enemy = encounter.enemies.find(e => e.uid === uid);
  if (!enemy || encounter.enemies.length < 2) return false;
  return enemy.elite || encounter.enemies.every(e => e.uid === uid || e.cr < enemy.cr);
}

/** Apply damage to an enemy (dealt by the hero `byUid`), then death, morale and the conditions that end with damage. */
function damageEnemy(encounter, heroes, uid, rawAmount, rollDie, byUid = null) {
  const enemy = encounter.enemies.find(e => e.uid === uid);
  if (!enemy || rawAmount <= 0) return { encounter, heroes };
  const amount = afterResistance(enemy, rawAmount);
  let next = encounter;
  if (amount < rawAmount) next = pushLog(next, 'info', `${enemy.name} está petrificado y solo recibe ${amount} de daño.`);
  const hp = Math.max(0, enemy.hp - amount);
  // It goes for whoever hurt it last
  next = updateEnemy(next, uid, { hp, ...(byUid ? { targetUid: byUid } : {}) });

  if (hp === 0) {
    next = updateEnemy(next, uid, { status: 'dead' });
    next = pushLog(next, 'down', `${enemy.name} cae y no se levanta.`, { uid, leader: isLeaderOf(encounter, uid), by: byUid });
    // A leader (a creature stronger than all the others) falling shakes the rest
    const isLeader = isLeaderOf(encounter, uid);
    const others = activeEnemies(next);
    if (isLeader) {
      others.forEach(o => { next = moraleCheck(next, o.uid, rollDie, `ve caer a ${enemy.name}`); });
    } else if (others.length && next.enemies.filter(e => e.status !== 'active' || e.fleeing).length * 2 > next.enemies.length) {
      // Most of the group is out of the fight: the rest wonder whether it is worth it
      others.forEach(o => { next = moraleCheck(next, o.uid, rollDie, 've caer a la mayoría de los suyos', ['routChecked']); });
    }
    return cleanupSources(next, heroes);
  }
  let hs = heroes;
  ({ encounter: next, heroes: hs } = conditionsAfterDamage(next, hs, uid, rollDie));
  // A creature that can't act can't run away either
  if (!isIncapacitated(next.enemies.find(e => e.uid === uid))) {
    if (hp <= enemy.maxHp * DESPERATE_AT) next = moraleCheck(next, uid, rollDie, 'está al borde de la muerte', ['desperateChecked', 'moraleChecked']);
    else if (hp <= enemy.maxHp / 2) next = moraleCheck(next, uid, rollDie, 'está malherido');
  }
  return cleanupSources(next, hs);
}

/** The condition of a hero at 0 HP. */
const DOWN_SPEC = { id: 'inconsciente', duration: { type: 'down' } };
export const isDownCondition = c => c?.id === 'inconsciente' && c.duration?.type === 'down';

/** A hero at 0 HP gets hit points back: they wake up. */
export function wakeUp(hero) {
  if (isDown(hero)) return hero;
  return removeConditions(hero, isDownCondition).creature;
}

/** A hero drops to 0 HP: unconscious until healed. */
function knockDown(encounter, heroes, uid) {
  const hero = heroOf(heroes, uid);
  if (!hero || !isDown(hero) || conditionsOf(hero).some(isDownCondition)) return { encounter, heroes };
  const { creature } = addCondition(hero, createCondition(DOWN_SPEC, { targetUid: uid }));
  const placed = putCreature(encounter, heroes, uid, creature);
  const others = consciousHeroes(placed.heroes).length;
  const next = pushLog(placed.encounter, 'herodown', `${hero.name} cae a 0 PG y queda inconsciente.${others ? ' Sus compañeros siguen luchando: una curación o una poción lo levantaría.' : ''}`, { condition: 'inconsciente', change: 'add', target: uid });
  return cleanupSources(next, placed.heroes);
}

/** A hero takes damage: concentration, effects that end with damage, unconscious at 0 HP. */
function damageHero(encounter, heroes, uid, amount, rollDie) {
  const hero = heroOf(heroes, uid);
  let next = encounter;
  let hs = heroes.map(h => (heroUid(h) === uid ? { ...h, hp: Math.max(0, h.hp - amount) } : h));
  if (amount <= 0 || !hero) return { encounter: next, heroes: hs };
  ({ encounter: next, heroes: hs } = concentrationCheck(next, hs, uid, amount, rollDie));
  ({ encounter: next, heroes: hs } = conditionsAfterDamage(next, hs, uid, rollDie));
  return knockDown(next, hs, uid);
}

/** A hero gets hit points (healed by an ally, a potion...): an unconscious hero wakes up. */
function healHero(encounter, heroes, uid, amount) {
  const hero = heroOf(heroes, uid);
  if (!hero || amount <= 0) return { encounter, heroes, healed: 0 };
  const maxHp = Math.max(1, Number(hero.maxHp) || 1);
  const hp = Math.min(maxHp, Math.max(0, Number(hero.hp) || 0) + amount);
  const wasDown = isDown(hero);
  const woken = wakeUp({ ...hero, hp });
  const placed = putCreature(encounter, heroes, uid, woken);
  const next = wasDown ? pushLog(placed.encounter, 'conditionEnd', `${hero.name} recupera el sentido.`, { condition: 'inconsciente', change: 'end' }) : placed.encounter;
  return { encounter: next, heroes: placed.heroes, healed: hp - (Number(hero.hp) || 0) };
}

/** Invisibility ends when the hero attacks or casts a spell. */
function revealHero(encounter, heroes, uid) {
  const hero = heroOf(heroes, uid);
  const { creature, removed } = removeConditions(hero, c => c.endsOnAttack);
  if (!removed.length) return { encounter, heroes };
  const placed = putCreature(encounter, heroes, uid, creature);
  return { encounter: logEnded(placed.encounter, hero.name, removed, ' (al atacar se deja ver)'), heroes: placed.heroes };
}

/** Turn a spell's condition spec into one with numbers: the repeated save and escape DC are the caster's. */
function spellSpec(spec, spell, dc) {
  const d = spec.duration;
  let duration = d;
  if (d && typeof d === 'object' && d.save === true) duration = { ...d, save: { ability: spell.save, dc } };
  if (d && typeof d === 'object' && d.escape === 'dc') duration = { escape: dc };
  return {
    ...spec,
    duration,
    ...(spec.thenSave ? { thenSave: { ...spec.thenSave, save: { ability: spell.save, dc } } } : {})
  };
}

// ---------------------------------------------------------------------------
// A hero's turn
// ---------------------------------------------------------------------------

/** What the hero can use to break free: the better of Athletics and Acrobatics. */
export function escapeBonus(character) {
  const athletics = skillModifier(character, 'athletics');
  const acrobatics = skillModifier(character, 'acrobatics');
  return athletics >= acrobatics
    ? { skillId: 'athletics', ability: 'fue', bonus: athletics, name: 'Atletismo' }
    : { skillId: 'acrobatics', ability: 'des', bonus: acrobatics, name: 'Acrobacias' };
}

/** The condition the hero can try to break free from (grappled first), or null. */
export const escapableCondition = character => {
  const list = conditionsOf(character).filter(c => c.duration?.type === 'escape');
  return list.find(c => c.id === 'agarrado') || list[0] || null;
};

/**
 * Resolve the action of the hero whose turn it is, then the enemies (and the
 * heroes who can't act) go on until it is a hero's turn again or the combat ends.
 *
 * The turn has an action and a Bonus Action (2024 rules). The only Bonus
 * Action here is a potion: drunk, or given to an ally (who wakes up if they
 * were unconscious), before or after the action, once per turn:
 *  - `encounter.actionUsed`: the hero already acted this turn;
 *  - `encounter.bonusUsed`: the hero already used a potion this turn.
 * The turn ends by itself once nothing else can be done (action used, and the
 * Bonus Action used or no potion left); otherwise it stays open until the
 * hero uses a potion or ends it with { type: 'endTurn' }. An incapacitated hero
 * (paralyzed, stunned, unconscious...) loses the turn whatever the action.
 * @param {object} action
 *   { type: 'attack', optionId, targetUid, raging? }   action
 *   { type: 'spell', spellId, targetUid?, area? }      action (a healing spell may target an ally; area: { x, y } where
 *                                                      an area spell is aimed on a map, the target's square by default)
 *   { type: 'equip', hands: { main, off } }            action (change what is in hand)
 *   { type: 'dodge' } | { type: 'flee' }               action (a successful flight gets the whole party out)
 *   { type: 'escape' }                                 action (break free of a grapple or restraint)
 *   { type: 'potion', itemId, targetUid? }             Bonus Action (targetUid: an ally, next to the hero on a map)
 *   { type: 'move', to: { x, y } }                     battle map: walk there (free, uses the movement left)
 *   { type: 'dash' } | { type: 'disengage' }           battle map: action (twice the movement / no opportunity attacks)
 *   { type: 'leave' }                                  battle map: leave the board from an edge square (out of the fight)
 *   { type: 'endTurn' }                                end the turn now
 * @returns {{ ok: false, error } | { ok: true, encounter, heroes, character, animations }}
 *   character: the acting hero (or the only one)
 *   animations: the hero's dice to show with the 3D dice, in order:
 *   [{ sides, value, modifier?, dc?, success?, label } | { dice: [{sides, value}], modifier, label }]
 */
export function playerAction(encounter, party, action, rollDie) {
  if (!isPlayerTurn(encounter)) return { ok: false, error: 'No es tu turno.' };
  const uid = currentHeroUid(encounter);
  if (!isHeroUid(asList(party), uid)) return { ok: false, error: 'Ese héroe no está en este combate.' };
  if (openingPending(encounter)) return openingAction(encounter, party, action, rollDie);
  const done = (enc, hs, animations) => ({ ok: true, encounter: enc, ...out(party, hs, uid), animations });

  const begun = beginPlayerTurn(encounter, asList(party), uid, rollDie);
  let next = begun.encounter;
  let hs = begun.heroes;
  const me = () => heroOf(hs, uid);
  const lost = lostTurnReason(me());
  if (lost) {
    next = pushLog(next, 'info', `${me().name} está ${lost} y no puede actuar este turno.`);
    return endHeroTurn({ ...next, actionUsed: true }, hs, uid, rollDie, [], party);
  }
  const isBonus = action.type === 'potion';
  const isMove = action.type === 'move' || action.type === 'leave';
  if (action.type === 'endTurn') return endHeroTurn(next, hs, uid, rollDie, [], party);
  if (isBonus && next.bonusUsed) return { ok: false, error: 'Ya has usado tu acción adicional este turno.' };
  if (!isBonus && !isMove && next.actionUsed) return { ok: false, error: `Ya has hecho tu acción este turno: ${next.map ? 'muévete, ' : ''}usa una poción o termina el turno.` };
  const res = action.type === 'leave' ? heroLeave(next, hs, uid, rollDie)
    : isMove ? heroMove(next, hs, uid, action.to, rollDie) : resolveHeroAction(next, hs, uid, action, rollDie);
  if (!res.ok) return res;
  ({ encounter: next, heroes: hs } = res);
  const animations = res.animations || [];
  if (res.finished) return done(next, hs, animations);
  // Out of the board: the hero is out of the fight and the turn passes
  if (res.left) {
    next = checkEnd(next, hs);
    if (next.status !== 'active') return done(next, hs, animations);
    return endHeroTurn({ ...next, actionUsed: true }, hs, uid, rollDie, animations, party);
  }

  if (!isBonus && !isMove) next = { ...next, actionUsed: true };
  next = checkEnd(next, hs);
  if (next.status !== 'active') return done(next, hs, animations);
  // Struck down by an opportunity attack while moving: the turn is over
  if (lostTurnReason(me())) return endHeroTurn({ ...next, actionUsed: true }, hs, uid, rollDie, animations, party);

  // The turn stays open while there is still something to do: the action, a potion to use, movement left
  const canDrink = !next.bonusUsed && (me().inventory || []).some(item => healingDice(item) || curingEffect(item));
  const canMove = Boolean(turnMovement(next)?.left) && !speedZeroReason(me());
  if (!next.actionUsed || canDrink || canMove) return done(next, hs, animations);
  return endHeroTurn(next, hs, uid, rollDie, animations, party);
}

/**
 * The effect of one hero action (see playerAction): rolls, damage, conditions,
 * the log. No turn bookkeeping here (that is playerAction's, or the opening strike's).
 * @returns {{ ok: false, error } | { ok: true, encounter, heroes, animations, finished? }}
 *   finished: the party got away (a successful flight)
 */
function resolveHeroAction(encounter, heroes, uid, action, rollDie) {
  let next = encounter;
  let hs = heroes;
  const me = () => heroOf(hs, uid);
  const animations = [];
  const target = next.enemies.find(e => e.uid === action.targetUid && e.status === 'active');
  const ally = isHeroUid(hs, action.targetUid) ? heroOf(hs, action.targetUid) : null;
  const charmedBy = target && conditionsOf(me()).some(c => c.id === 'encantado' && c.sourceUid === target.uid);
  const putMe = hero => { hs = hs.map(h => (heroUid(h) === uid ? hero : h)); };

  // On a battle map: reach and range, flanking, long range, a hostile at the shooter's side
  const geo = target && ['attack', 'spell'].includes(action.type) ? heroActionGeometry(next, hs, uid, action, target) : { ok: true };
  const position = next.map && geo.distance != null ? geo : null;

  if (action.type === 'attack') {
    if (!target) return { ok: false, error: 'Elige un enemigo en pie.' };
    if (charmedBy) return { ok: false, error: `No puedes atacar a ${target.name}: estás encantado por esa criatura.` };
    if (!geo.ok) return { ok: false, error: geo.error };
    const ac = target.ac + coverBonus(geo.cover);
    const shield = coverText(geo.cover);
    const result = resolveAttack(me(), action.optionId, rollDie, { targetAC: ac, raging: action.raging, target, targetUid: target.uid, position, dodging: isDodging(next, target.uid) });
    if (!result.ok) return result;
    const { attack } = result;
    const how = describeMode({ mode: attack.mode, advantage: attack.advantage ? attack.advantage.split(', ') : [], disadvantage: attack.disadvantage ? attack.disadvantage.split(', ') : [] });
    attack.rolls.forEach((r, i) => {
      animations.push({
        sides: 20, value: r.raw, modifier: r.total - r.raw, dc: ac, success: r.hit,
        label: `${attack.option.name} · ataque${attack.rolls.length > 1 ? ` ${i + 1}` : ''}`
      });
      const crit = r.crit ? (r.raw === 20 ? `¡crítico! ${r.damage.total} de daño` : `¡crítico automático! ${r.damage.total} de daño`) : null;
      next = pushLog(next, r.crit ? 'crit' : r.hit ? 'hit' : 'miss',
        `${me().name} ataca a ${target.name} con ${attack.option.name.toLowerCase()}: ${r.dice.length > 1 ? `[${r.dice.join(', ')}] ` : ''}${withBonus(r.raw, r.total - r.raw)} = ${r.total} vs CA ${ac}${shield}${how} → ${crit || (r.hit ? `${r.damage.total} de daño` : r.fumble ? 'pifia' : 'falla')}.`);
    });
    const damageDice = [
      ...attack.rolls.flatMap(r => r.damage?.dice.map(value => ({ sides: r.damage.sides, value })) || []),
      ...(attack.sneak?.dice.map(value => ({ sides: 6, value })) || [])
    ];
    if (damageDice.length) {
      animations.push({ dice: damageDice, modifier: attack.totalDamage - damageDice.reduce((s, d) => s + d.value, 0), label: `${attack.option.name} · daño` });
    }
    if (attack.sneak) next = pushLog(next, 'hit', `Ataque Furtivo: +${attack.sneak.total} de daño.`);
    ({ encounter: next, heroes: hs } = revealHero(next, hs, uid));
    // A melee attack engages the creature (a ranged one or a caster will step back)
    if (!attack.ranged) next = updateEnemy(next, target.uid, { engagedBy: uid });
    ({ encounter: next, heroes: hs } = damageEnemy(next, hs, target.uid, attack.totalDamage, rollDie, uid));
  } else if (action.type === 'spell' && next.map && areaSpellOf(me(), action.spellId)) {
    return heroAreaSpell(next, hs, uid, action, target, rollDie);
  } else if (action.type === 'spell') {
    const effects = spellConditions(action.spellId);
    if (!geo.ok) return { ok: false, error: geo.error };
    // A healing spell of touch on an ally: next to them on the board
    if (next.map && ally && heroUid(ally) !== uid && TOUCH_HEALS.includes(action.spellId)
      && distance(positionOf(next.map, uid), positionOf(next.map, heroUid(ally))) > 1) {
      return { ok: false, error: `Este conjuro se lanza tocando: para curar a ${ally.name} tienes que estar a su lado. Acércate primero.` };
    }
    const ac = target ? target.ac + coverBonus(geo.cover) : 0;
    // A spell that ends conditions (Lesser Restoration...) cast on an ally cures the ally, not the caster
    const curesAlly = spellCures(action.spellId) && ally && heroUid(ally) !== uid;
    const result = castSpell(me(), action.spellId, rollDie, { target, targetUid: target?.uid, position, cureSelf: !curesAlly, dodging: Boolean(target) && isDodging(next, target.uid) });
    if (!result.ok) return result;
    const { cast } = result;
    const { spell } = cast;
    const needsTarget = ['attack', 'save', 'auto'].includes(spell.kind);
    if (needsTarget && !target) return { ok: false, error: 'Elige un enemigo en pie como objetivo.' };
    if (needsTarget && charmedBy) return { ok: false, error: `No puedes lanzar conjuros contra ${target.name}: estás encantado por esa criatura.` };
    if (needsTarget && effects?.types && !effects.types.includes(target.type)) {
      return { ok: false, error: `${spell.name} solo afecta a criaturas de tipo ${effects.types.join(' o ')}, y ${target.name} es ${target.type}.` };
    }
    // A healing spell on an ally: the caster keeps their own hit points
    const healsAlly = spell.kind === 'heal' && ally && heroUid(ally) !== uid;
    putMe(healsAlly ? { ...result.character, hp: me().hp } : wakeUp(result.character));
    ({ encounter: next, heroes: hs } = revealHero(next, hs, uid));
    // A new concentration spell ends the previous one
    if (spell.concentration && concentrationOf(next, uid)) ({ encounter: next, heroes: hs } = endConcentration(next, hs, uid, `ahora se concentra en ${spell.name}`));
    const token = spell.concentration ? `conc-${spell.id}-${next.round}-${next.log.length}` : null;
    let applied = [];
    const dmgDice = cast.damage?.dice.map(value => ({ sides: cast.damage.sides, value })) || [];
    const prefix = `${me().name} lanza ${spell.name}${target && needsTarget ? ` sobre ${target.name}` : healsAlly || curesAlly ? ` sobre ${ally.name}` : ''}`;

    if (spell.kind === 'attack') {
      const { raw, total, isNat20, isNat1 } = cast.attack;
      const hit = isNat20 || (!isNat1 && total >= ac);
      // Touch spells hitting a paralyzed or unconscious target: critical (double the dice)
      let damage = cast.damage;
      if (hit && damage && cast.attack.autoCrit && !isNat20) {
        const extra = Array.from({ length: damage.dice.length }, () => rollDie(damage.sides));
        damage = { ...damage, dice: [...damage.dice, ...extra], total: damage.total + extra.reduce((a, b) => a + b, 0) };
      }
      const how = describeMode({ mode: cast.attack.mode, advantage: cast.attack.advantage ? [cast.attack.advantage] : [], disadvantage: cast.attack.disadvantage ? [cast.attack.disadvantage] : [] });
      animations.push({ sides: 20, value: raw, modifier: total - raw, dc: ac, success: hit, label: `${spell.name} · ataque` });
      if (hit && damage?.dice.length) animations.push({ dice: damage.dice.map(value => ({ sides: damage.sides, value })), modifier: damage.bonus, label: `${spell.name} · daño` });
      next = pushLog(next, isNat20 || (hit && damage !== cast.damage) ? 'crit' : hit ? 'hit' : 'miss',
        `${prefix}: ${withBonus(raw, total - raw)} = ${total} vs CA ${ac}${coverText(geo.cover)}${how} → ${hit ? `${damage !== cast.damage ? '¡crítico automático! ' : ''}${damage.total} de daño ${damage.type}` : 'falla'}.`);
      if (hit && effects?.onHit) {
        ({ encounter: next, heroes: hs, applied } = applySpecs(next, hs, target.uid, effects.onHit.map(s => spellSpec(s, spell, cast.saveDC)), { sourceUid: uid, actorUid: uid, concentration: token, rollDie }));
      }
      if (hit) ({ encounter: next, heroes: hs } = damageEnemy(next, hs, target.uid, damage.total, rollDie, uid));
    } else if (spell.kind === 'save') {
      const immune = effects?.immuneTypes?.includes(target.type);
      // Cover from obstacles helps against Dexterity saves (Sacred Flame ignores it)
      const shielded = spell.save === 'des' && !IGNORES_COVER.includes(spell.id) && geo.cover ? geo.cover : null;
      const save = immune
        ? { success: true, text: `${target.name} es inmune (${target.type})` }
        : rollSave(target, spell.save, enemySaveBonus(target, spell.save) + coverBonus(shielded), cast.saveDC, rollDie, effects?.saveAdvantage ? { advantage: [hs.length > 1 ? 'está luchando contra vosotros' : 'está luchando contra ti'] } : {});
      const resisted = save.success;
      if (dmgDice.length) animations.push({ dice: dmgDice, modifier: cast.damage.bonus, label: `${spell.name} · daño` });
      const amount = cast.damage ? (resisted ? (spell.half ? Math.floor(cast.damage.total / 2) : 0) : cast.damage.total) : 0;
      next = pushLog(next, resisted ? 'miss' : 'hit',
        `${prefix}: ${immune ? save.text : `salvación de ${abilityName(spell.save)} ${save.text}${coverText(shielded, 'a la salvación')}`} → ${resisted ? 'resiste' : 'no resiste'}${cast.damage ? ` (${amount} de daño ${cast.damage.type})` : ''}.`);
      if (!resisted && effects?.onFail) {
        ({ encounter: next, heroes: hs, applied } = applySpecs(next, hs, target.uid, effects.onFail.map(s => spellSpec(s, spell, cast.saveDC)), { sourceUid: uid, actorUid: uid, concentration: token, rollDie }));
      } else if (!resisted && !cast.damage && !effects) {
        // Other control spells (adaptation): the target loses its next turn
        ({ encounter: next, heroes: hs, applied } = applySpecs(next, hs, target.uid, [{ id: 'incapacitado', duration: 'endOfTargetNextTurn' }], { sourceUid: uid, actorUid: uid, concentration: token, rollDie }));
      }
      if (amount > 0) ({ encounter: next, heroes: hs } = damageEnemy(next, hs, target.uid, amount, rollDie, uid));
    } else if (spell.kind === 'auto') {
      if (dmgDice.length) animations.push({ dice: dmgDice, modifier: cast.damage.bonus, label: `${spell.name} · daño` });
      next = pushLog(next, 'hit', `${prefix}: impacto seguro, ${cast.damage.total} de daño ${cast.damage.type}.`);
      ({ encounter: next, heroes: hs } = damageEnemy(next, hs, target.uid, cast.damage.total, rollDie, uid));
    } else if (spell.kind === 'heal') {
      if (cast.heal.dice.length) animations.push({ dice: cast.heal.dice.map(value => ({ sides: cast.heal.sides, value })), modifier: cast.heal.bonus, label: `${spell.name} · curación` });
      if (healsAlly) {
        let healed;
        ({ encounter: next, heroes: hs, healed } = healHero(next, hs, heroUid(ally), cast.heal.total));
        next = pushLog(next, 'heal', `${prefix}: ${ally.name} recupera ${healed} puntos de golpe.`);
      } else {
        next = pushLog(next, 'heal', `${prefix}: recupera ${cast.heal.applied} puntos de golpe.`);
      }
    } else {
      next = pushLog(next, 'info', `${prefix}. ${spell.desc}`);
    }
    if (effects?.self) {
      ({ encounter: next, heroes: hs, applied } = applySpecs(next, hs, uid, effects.self, { sourceUid: null, actorUid: uid, concentration: token, rollDie }));
    }
    if (cast.cured?.length) next = pushLog(next, 'conditionEnd', `${me().name} se libra de: ${cast.cured.join(', ')}.`, { change: 'end' });
    if (curesAlly) {
      const { creature, cured } = cureWithSpell(heroOf(hs, heroUid(ally)), spell.id);
      if (cured.length) {
        ({ encounter: next, heroes: hs } = putCreature(next, hs, heroUid(ally), creature));
        next = pushLog(next, 'conditionEnd', `${ally.name} se libra de: ${cured.join(', ')}.`, { change: 'end' });
      } else {
        next = pushLog(next, 'info', `${ally.name} no tiene nada que ${spell.name} pueda curar.`);
      }
    }
    if (token && applied.length) next = setConcentration(next, uid, { spellId: spell.id, name: spell.name, token });
  } else if (action.type === 'potion' && !healingDice((me().inventory || []).find(i => i.id === action.itemId)) && curingEffect((me().inventory || []).find(i => i.id === action.itemId))) {
    // Antidote, Antitoxin...: a Bonus Action like a potion, on themselves or an ally next to them
    const toAlly = ally && heroUid(ally) !== uid;
    if (toAlly && next.map && distance(positionOf(next.map, uid), positionOf(next.map, heroUid(ally))) > 1) {
      return { ok: false, error: `Para darle eso a ${ally.name} tienes que estar a su lado: acércate primero.` };
    }
    const used = applyCuringItem(me(), action.itemId, toAlly ? { on: heroOf(hs, heroUid(ally)) } : {});
    if (!used.ok) return used;
    putMe(used.character);
    if (toAlly) ({ encounter: next, heroes: hs } = putCreature(next, hs, heroUid(ally), used.ally));
    const who = toAlly ? ally.name : me().name;
    const what = [used.cured.length ? `se libra de: ${used.cured.join(', ')}` : '', used.granted ? `tiene ventaja en las salvaciones contra el veneno hasta un descanso corto` : '']
      .filter(Boolean).join(' y ');
    next = pushLog({ ...next, bonusUsed: true }, used.cured.length ? 'conditionEnd' : 'info',
      `${me().name} ${toAlly ? `da ${used.item.name} a ${ally.name}` : `usa ${used.item.name}`} como acción adicional: ${who} ${what}.${next.actionUsed ? '' : ` ${me().name} aún puede hacer su acción.`}`,
      used.cured.length ? { change: 'end' } : {});
  } else if (action.type === 'potion') {
    if (ally && heroUid(ally) !== uid) {
      // Given to an ally (2024: a potion can be administered as a Bonus Action), who must be within reach
      if (next.map && distance(positionOf(next.map, uid), positionOf(next.map, heroUid(ally))) > 1) {
        return { ok: false, error: `Para darle la poción a ${ally.name} tienes que estar a su lado: acércate primero.` };
      }
      const drink = drinkPotion({ ...ally, inventory: me().inventory }, action.itemId, rollDie);
      if (!drink.ok) return drink;
      const { roll, item } = drink;
      animations.push({ dice: roll.dice.map(value => ({ sides: roll.sides, value })), modifier: roll.bonus, label: `${item.name} · curación` });
      putMe({ ...me(), inventory: drink.character.inventory });
      let healed;
      ({ encounter: next, heroes: hs, healed } = healHero({ ...next, bonusUsed: true }, hs, heroUid(ally), roll.total));
      next = pushLog(next, 'heal',
        `${me().name} da ${item.name} a ${ally.name} como acción adicional: recupera ${healed} puntos de golpe.${next.actionUsed ? '' : ` ${me().name} aún puede hacer su acción.`}`);
    } else {
      const drink = drinkPotion(me(), action.itemId, rollDie);
      if (!drink.ok) return drink;
      const { roll, item } = drink;
      animations.push({ dice: roll.dice.map(value => ({ sides: roll.sides, value })), modifier: roll.bonus, label: `${item.name} · curación` });
      putMe(drink.character);
      next = pushLog({ ...next, bonusUsed: true }, 'heal',
        `${me().name} bebe ${item.name} como acción adicional y recupera ${drink.healed} puntos de golpe.${next.actionUsed ? '' : ' Aún puede hacer su acción.'}`);
    }
  } else if (action.type === 'equip') {
    // House rule: changing what you hold takes the whole turn
    const result = setHands(me(), action.hands);
    if (!result.ok) return result;
    if (!result.changed) return { ok: false, error: 'Ya llevas eso en las manos.' };
    putMe(result.character);
    next = pushLog(next, 'info', `${me().name} cambia de equipo y ahora lleva ${describeHands(me())}. Gasta su acción en ello.`);
  } else if (action.type === 'dash' || action.type === 'disengage') {
    const move = turnMovement(next);
    if (!move || move.uid !== uid) return { ok: false, error: 'Correr y retirarse solo se usan en el tablero.' };
    if (action.type === 'dash') {
      const extra = heroSpeedSquares(me());
      if (!extra) return { ok: false, error: 'No puedes moverte: correr no te sirve de nada.' };
      next = pushLog({ ...next, move: { ...move, left: move.left + extra, dashed: true } }, 'info', `${me().name} corre: gana ${metres(extra)} más de movimiento este turno.`);
    } else {
      next = pushLog({ ...next, move: { ...move, disengaged: true } }, 'info', `${me().name} se retira con cuidado: este turno, alejarse de un enemigo no provoca ataques de oportunidad.`);
    }
  } else if (action.type === 'dodge') {
    next = pushLog({ ...next, dodging: [...new Set([...(next.dodging || []), uid])] }, 'info', `${me().name} se pone a la defensiva: los ataques que reciba tendrán desventaja hasta su próximo turno.`);
  } else if (action.type === 'escape') {
    const hero = me();
    const held = escapableCondition(hero);
    if (!held) return { ok: false, error: 'No hay nada de lo que liberarte.' };
    const skill = escapeBonus(hero);
    const mods = checkModifiers(hero, { ability: skill.ability, skillId: skill.skillId });
    const roll = rollD20(rollDie, mods);
    const total = roll.raw + skill.bonus - mods.penalty;
    const dc = held.duration.dc;
    animations.push({ sides: 20, value: roll.raw, modifier: total - roll.raw, dc, success: total >= dc, label: `Liberarse · ${skill.name}` });
    const text = `${hero.name} intenta liberarse (${lower(held.id)}${held.source ? `, ${held.source}` : ''}) con ${skill.name}: ${withBonus(roll.raw, total - roll.raw)} = ${total} vs CD ${dc}${describeMode({ ...roll, ...mods })}`;
    if (total >= dc) {
      const { creature, removed } = removeConditions(hero, c => c.key === held.key);
      putMe(creature);
      next = logEnded(pushLog(next, 'hit', `${text} → ¡se suelta!`), hero.name, removed);
    } else {
      next = pushLog(next, 'miss', `${text} → no lo consigue.`);
    }
  } else if (action.type === 'flee') {
    // Speed 0 (grappled, restrained...) means no running away; injured legs make it harder (+5 each)
    const hero = me();
    const stuck = speedZeroReason(hero);
    if (stuck) return { ok: false, error: `No puedes huir: estás ${stuck.toLowerCase()} (velocidad 0).` };
    const dc = fleeDC(hero);
    if (dc == null) return { ok: false, error: 'Con las dos piernas heridas no puedes huir.' };
    const mods = checkModifiers(hero, { ability: 'des' });
    const d20 = rollD20(rollDie, mods);
    const roll = d20.raw;
    const total = roll + mod(hero.stats?.des) - mods.penalty;
    const how = describeMode({ ...d20, ...mods });
    const group = hs.length > 1;
    animations.push({ sides: 20, value: roll, modifier: total - roll, dc, success: total >= dc, label: 'Huida' });
    if (total >= dc) {
      const xp = overcomeXp(next, false);
      next = pushLog({ ...next, status: 'fled', xp }, 'end', `${hero.name} ${group ? 'abre paso y el grupo logra escapar (cargando con los caídos)' : 'logra escapar'} (${withBonus(roll, total - roll)} = ${total} vs CD ${dc}${how}).${xp ? ` +${xp} PX por los enemigos abatidos.` : ''}`);
      return { ok: true, encounter: next, heroes: hs, animations, finished: true };
    }
    next = pushLog(next, 'miss', `${hero.name} intenta ${group ? 'abrir una vía de escape' : 'huir'} pero le cortan el paso (${total} vs CD ${dc}${how}).`);
  } else {
    return { ok: false, error: 'Acción desconocida.' };
  }

  return { ok: true, encounter: next, heroes: hs, animations };
}

// ---------------------------------------------------------------------------
// Spell areas and lasting zones on the battle map (see battleAreas.js)
// ---------------------------------------------------------------------------

/** The hero's spell has an area on the board (a spell with a saving throw listed in data/spellAreas.js), or null. */
export function areaSpellOf(hero, spellId) {
  const area = spellArea(spellId);
  if (!area || !hero) return null;
  const spell = spellRows(hero).find(s => s.id === spellId);
  return spell && spell.kind === 'save' ? area : null;
}

const notationOf = roll => (roll ? `${roll.dice.length}d${roll.sides}${roll.bonus ? `${roll.bonus > 0 ? '+' : '-'}${Math.abs(roll.bonus)}` : ''}` : null);
const listNames = names => (names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}` : names[0] || '');

/** Creatures an area catches now: standing heroes, active enemies; not the caster's side when the area spares it. */
function areaVictims(encounter, heroes, casterUid, area, cells, origin) {
  const map = encounter.map;
  const side = map.tokens[casterUid]?.side;
  return creaturesInArea(map, cells, origin).filter(u => {
    if (area?.spares === 'allies' && map.tokens[u]?.side === side) return false;
    if (isHeroUid(heroes, u)) return !isDown(heroOf(heroes, u));
    return encounter.enemies.some(e => e.uid === u && e.status === 'active');
  });
}

/**
 * Every creature in an area makes its save (cover from the origin helps a
 * Dexterity save) and takes the damage (half on a success when `half`), then
 * gets the conditions of a failed save.
 * @param {{ casterUid, uids, origin, save, dc, damage: { total, type } | null, half, onFail: specs,
 *           types?, immuneTypes?, saveAdvantage?, ignoresCover?, concentration?, rollDie }} o
 * @returns {{ encounter, heroes, applied }}
 */
function resolveArea(encounter, heroes, o) {
  let next = encounter;
  let hs = heroes;
  const applied = [];
  const dice = o.rollDie;
  const casterIsHero = isHeroUid(hs, o.casterUid);
  for (const uid of o.uids) {
    const isHero = isHeroUid(hs, uid);
    const creature = creatureOf(next, hs, uid);
    if (!creature || (isHero ? isDown(creature) : creature.status !== 'active')) continue;
    const kind = isHero ? 'humanoide' : creature.type;
    const immune = (o.immuneTypes || []).includes(kind) || Boolean(o.types && !o.types.includes(kind));
    const cover = o.save === 'des' && !o.ignoresCover && next.map ? coverBetween(next.map, o.origin, positionOf(next.map, uid)) : null;
    const save = immune
      ? { success: true, text: `es inmune (${kind})` }
      : rollSave(creature, o.save, saveBonusOf(hs, creature, uid, o.save) + coverBonus(cover), o.dc, dice,
        poisonExtra({ conditions: o.onFail || [], damageTypes: [o.damage?.type] },
          o.saveAdvantage && !isHero ? { advantage: [hs.length > 1 ? 'está luchando contra vosotros' : 'está luchando contra ti'] } : {}));
    const full = o.damage ? o.damage.total : 0;
    const raw = save.success ? (o.half ? Math.floor(full / 2) : 0) : full;
    const amount = isHero ? afterResistance(creature, raw) : raw;
    const line = isHero ? (save.success ? 'enemyMiss' : 'enemyHit') : (save.success ? 'miss' : 'hit');
    next = pushLog(next, line,
      `${creature.name}: ${immune ? save.text : `salvación de ${abilityName(o.save)} ${save.text}${coverText(cover, 'a la salvación')}`} → ${save.success ? 'resiste' : 'no resiste'}${o.damage ? ` (${amount} de daño ${o.damage.type})` : ''}.`,
      isHero ? { playerDamage: amount, target: uid } : { uid });
    if (!save.success && (o.onFail || []).length) {
      let got;
      ({ encounter: next, heroes: hs, applied: got } = applySpecs(next, hs, uid, o.onFail, { sourceUid: o.casterUid, actorUid: o.casterUid, concentration: o.concentration || null, rollDie: dice }));
      applied.push(...got);
    }
    if (amount > 0) {
      ({ encounter: next, heroes: hs } = isHero
        ? damageHero(next, hs, uid, amount, dice)
        : damageEnemy(next, hs, uid, amount, dice, casterIsHero ? o.casterUid : null));
    }
    if (hs.every(isDown)) break;
  }
  return { encounter: next, heroes: hs, applied };
}

/** A new lasting zone (see battleAreas.js) for a spell that persists. */
function addZone(encounter, { spell, area, casterUid, side, cells, dc, damage, onFail, token, caught = [] }) {
  const zone = {
    id: `zone-${encounter.round}-${encounter.log.length}`,
    spellId: spell.id,
    name: spell.name,
    casterUid,
    side,
    cells: area.shape === 'emanation' ? [] : cells.map(c => [c.x, c.y]),
    follows: area.shape === 'emanation',
    save: spell.save,
    dc,
    damage,
    type: spell.type || null,
    half: Boolean(spell.half),
    onFail: onFail || [],
    spares: area.spares || null,
    token: token || null,
    untilRound: encounter.round + 10
  };
  // The ones caught when it was cast already made their save this turn
  return pushLog(markZoneHits({ ...encounter, zones: [...(encounter.zones || []), zone] }, zone.id, caught), 'info',
    `🌀 ${spell.name} se queda en el tablero: quien termine su turno dentro tendrá que volver a salvarse${side === 'hero' && token ? ' mientras dure la concentración' : ''}.`);
}

/** Zones whose caster is gone, lost the concentration or whose minute is over vanish. */
function expireZones(encounter, heroes) {
  const zones = encounter.zones || [];
  if (!zones.length) return encounter;
  const alive = z => {
    if (encounter.round > z.untilRound) return false;
    if (isHeroUid(heroes, z.casterUid)) return !z.token || concentrationOf(encounter, z.casterUid)?.token === z.token;
    return encounter.enemies.some(e => e.uid === z.casterUid && e.status === 'active');
  };
  const gone = zones.filter(z => !alive(z));
  if (!gone.length) return encounter;
  const kept = zones.filter(alive);
  let next = { ...encounter, zones: kept, zoneHits: Object.fromEntries(Object.entries(encounter.zoneHits || {}).filter(([id]) => kept.some(z => z.id === id))) };
  gone.forEach(z => { next = pushLog(next, 'conditionEnd', `🌀 ${z.name} se disipa.`); });
  return next;
}

/** A creature ends its turn inside zones: a save against each (damage, conditions). */
function zoneTurnEnd(encounter, heroes, uid, rollDie) {
  let next = expireZones(encounter, heroes);
  let hs = heroes;
  if (!next.map || !(next.zones || []).length) return { encounter: next, heroes: hs };
  for (const zone of zonesOn(next.map, next.zones, uid).filter(z => !zoneHitNow(next, z.id, uid))) {
    ({ encounter: next, heroes: hs } = zoneStrike(next, hs, zone, uid, 'termina su turno dentro de', rollDie));
  }
  return { encounter: next, heroes: hs };
}

/** The turn a zone hit is counted in (once per turn per creature). */
const zoneTurnKey = encounter => `${encounter.round}:${encounter.turn}`;
const zoneHitNow = (encounter, zoneId, uid) => encounter.zoneHits?.[zoneId]?.[uid] === zoneTurnKey(encounter);
const markZoneHits = (encounter, zoneId, uids) => ({
  ...encounter,
  zoneHits: { ...(encounter.zoneHits || {}), [zoneId]: { ...(encounter.zoneHits?.[zoneId] || {}), ...Object.fromEntries(uids.map(u => [u, zoneTurnKey(encounter)])) } }
});

/** Zones a creature steps into going from `from` to `to` (not already hit by them this turn). */
function zonesEntered(encounter, uid, from, to) {
  const map = encounter.map;
  const before = new Set(zonesOn(map, encounter.zones, uid, from).map(z => z.id));
  return zonesOn(map, encounter.zones, uid, to).filter(z => !before.has(z.id) && !zoneHitNow(encounter, z.id, uid));
}

/** A creature (already standing on `to`) steps into zones. */
function zoneEnter(encounter, heroes, uid, from, to, rollDie) {
  let next = encounter;
  let hs = heroes;
  for (const zone of zonesEntered(next, uid, from, to)) {
    ({ encounter: next, heroes: hs } = zoneStrike(next, hs, zone, uid, 'entra en', rollDie));
  }
  return { encounter: next, heroes: hs };
}

/** One zone hurts one creature (its save, damage, conditions) and remembers it for this turn. */
function zoneStrike(encounter, heroes, zone, uid, how, rollDie) {
  const creature = creatureOf(encounter, heroes, uid);
  if (!creature || (isHeroUid(heroes, uid) ? isDown(creature) : creature.status !== 'active')) return { encounter, heroes };
  const roll = zone.damage ? rollNotation(zone.damage, rollDie) : null;
  const next = pushLog(markZoneHits(encounter, zone.id, [uid]), 'info', `🌀 ${creature.name} ${how} ${zone.name}.`, { uid });
  return resolveArea(next, heroes, {
    casterUid: zone.casterUid, uids: [uid], origin: positionOf(next.map, uid), save: zone.save, dc: zone.dc,
    damage: roll ? { total: Math.max(0, roll.total), type: zone.type } : null, half: zone.half, onFail: zone.onFail,
    concentration: zone.token, rollDie
  });
}

/**
 * What an area spell would do if the hero aimed it there (for the combat view):
 * the squares, the creatures caught and which of them are allies.
 * @returns {{ ok: false, error, area? } | { ok: true, area, cells, origin, uids, allies }}
 */
export function areaPreview(encounter, party, uid, spellId, aim = null) {
  const heroes = asList(party);
  const hero = heroOf(heroes, uid);
  const area = encounter?.map ? areaSpellOf(hero, spellId) : null;
  if (!area) return { ok: false, error: 'Este conjuro no tiene área en el tablero.' };
  const caster = positionOf(encounter.map, uid);
  const placed = areaCells(encounter.map, area, { caster, aim: area.shape === 'emanation' ? null : aim });
  if (!placed.ok) return { ...placed, area };
  const uids = areaVictims(encounter, heroes, uid, area, placed.cells, placed.origin);
  return { ok: true, area, cells: placed.cells, origin: placed.origin, uids, allies: uids.filter(u => isHeroUid(heroes, u)) };
}

/** A hero casts a spell with an area on the board (see the top of the file). */
function heroAreaSpell(encounter, heroes, uid, action, target, rollDie) {
  let next = encounter;
  let hs = heroes;
  const me = () => heroOf(hs, uid);
  const area = areaSpellOf(me(), action.spellId);
  const aim = action.area && inBounds(next.map, action.area) ? { x: action.area.x, y: action.area.y }
    : target ? positionOf(next.map, target.uid) : null;
  if (area.shape !== 'emanation' && !aim) return { ok: false, error: 'Elige en el tablero dónde lanzar el conjuro.' };
  const placed = areaCells(next.map, area, { caster: positionOf(next.map, uid), aim: area.shape === 'emanation' ? null : aim });
  if (!placed.ok) return { ok: false, error: placed.error };
  const result = castSpell(me(), action.spellId, rollDie, {});
  if (!result.ok) return result;
  const { cast } = result;
  const { spell } = cast;
  const effects = spellConditions(action.spellId);
  const animations = [];
  hs = hs.map(h => (heroUid(h) === uid ? wakeUp(result.character) : h));
  ({ encounter: next, heroes: hs } = revealHero(next, hs, uid));
  if (spell.concentration && concentrationOf(next, uid)) ({ encounter: next, heroes: hs } = endConcentration(next, hs, uid, `ahora se concentra en ${spell.name}`));
  const token = spell.concentration ? `conc-${spell.id}-${next.round}-${next.log.length}` : null;
  if (cast.damage?.dice.length) animations.push({ dice: cast.damage.dice.map(value => ({ sides: cast.damage.sides, value })), modifier: cast.damage.bonus, label: `${spell.name} · daño` });
  const caught = areaVictims(next, hs, uid, area, placed.cells, placed.origin);
  const allies = caught.filter(u => isHeroUid(hs, u));
  next = pushLog(next, 'info',
    `${me().name} lanza ${spell.name} (${describeArea(area)}): ${caught.length ? `alcanza a ${listNames(caught.map(nameIn(next, hs)))}` : 'no alcanza a nadie'}${allies.length ? ' (¡aliados incluidos!)' : ''}${cast.damage ? `, ${cast.damage.total} de daño ${cast.damage.type}` : ''}; salvación de ${abilityName(spell.save)} CD ${cast.saveDC}.`,
    { uid, area: placed.cells.map(c => [c.x, c.y]) });
  const onFail = effects?.onFail ? effects.onFail.map(sp => spellSpec(sp, spell, cast.saveDC))
    : !cast.damage && !effects ? [{ id: 'incapacitado', duration: 'endOfTargetNextTurn' }] : [];
  let applied;
  ({ encounter: next, heroes: hs, applied } = resolveArea(next, hs, {
    casterUid: uid, uids: caught, origin: placed.origin, save: spell.save, dc: cast.saveDC, damage: cast.damage, half: spell.half,
    onFail, types: effects?.types, immuneTypes: effects?.immuneTypes, saveAdvantage: effects?.saveAdvantage,
    ignoresCover: IGNORES_COVER.includes(spell.id), concentration: token, rollDie
  }));
  if (area.persist && next.status === 'active') {
    next = addZone(next, { spell, area, casterUid: uid, side: 'hero', cells: placed.cells, dc: cast.saveDC, damage: notationOf(cast.damage), onFail, token, caught });
  }
  if (effects?.self) {
    let self;
    ({ encounter: next, heroes: hs, applied: self } = applySpecs(next, hs, uid, effects.self, { sourceUid: null, actorUid: uid, concentration: token, rollDie }));
    applied = [...applied, ...self];
  }
  if (token && (applied.length || area.persist)) next = setConcentration(next, uid, { spellId: spell.id, name: spell.name, token });
  return { ok: true, encounter: next, heroes: hs, animations };
}

/** End a hero's turn: saves and durations of the end of the turn, then the others act. */
function endHeroTurn(encounter, heroes, uid, rollDie, animations, input) {
  let next = encounter;
  let hs = heroes;
  if (!next.actionUsed) next = pushLog(next, 'info', `${heroOf(hs, uid).name} termina su turno sin hacer nada más.`);
  ({ encounter: next, heroes: hs } = finishTurn(next, hs, uid, rollDie));
  next = checkEnd(next, hs);
  if (next.status !== 'active') return { ok: true, encounter: next, ...out(input, hs, uid), animations };
  const after = runTurns(advanceTurn({ ...next, actionUsed: false, bonusUsed: false }), hs, rollDie);
  return { ok: true, encounter: after.encounter, ...out(input, after.heroes, uid), animations };
}

// ---------------------------------------------------------------------------
// Enemy turns
// ---------------------------------------------------------------------------

function advanceTurn(encounter) {
  const turn = encounter.turn + 1;
  if (turn < encounter.order.length) return { ...encounter, turn };
  return { ...encounter, turn: 0, round: encounter.round + 1 };
}

/** Conditions an action applies: the first ids of onHit / onFail. */
const actionConditionIds = action => [...(action.onHit || []), ...(action.onFail || [])].filter(s => s.duration !== 'linked').map(s => s.id);

const charmedByHero = (enemy, uid) => conditionsOf(enemy).some(c => c.id === 'encantado' && c.sourceUid === uid);

/** The conscious heroes an enemy can attack (not the ones who charmed it). */
const targetsFor = (heroes, enemy, encounter = null) => consciousHeroes(heroes).map(heroUid)
  .filter(uid => !charmedByHero(enemy, uid) && !escapedFrom(encounter).includes(uid));

/** How far the creature reaches in melee or with its abilities (the goal of its approach). */
const approachReach = enemy => monsterReach(enemy) || ((enemy.actions || []).some(a => a.kind === 'save') ? monsterActionRange(enemy, { kind: 'save' }).normal : 1);

/**
 * Where the heroes are for this creature (battle map only, else null):
 * { speed, style, distance: { [uid]: squares }, steps: { [uid]: squares to walk to attack it } }
 */
function targetGeo(encounter, heroes, enemy) {
  const map = encounter.map;
  const from = map && positionOf(map, enemy.uid);
  if (!from) return null;
  const style = movementStyle(enemy);
  const reach = approachReach(enemy);
  const geo = { speed: enemySpeedSquares(enemy), style, distance: {}, steps: {} };
  consciousHeroes(heroes).forEach(h => {
    const at = positionOf(map, heroUid(h));
    if (!at) return;
    geo.distance[heroUid(h)] = distance(from, at);
    const field = distanceField(map, c => distance(c, at) <= reach);
    geo.steps[heroUid(h)] = field.at(from);
  });
  return geo;
}

/**
 * The hero an enemy attacks now (see enemyTactics.js), or null when it can't
 * attack anyone (every conscious hero charmed it). A die is rolled only when
 * several heroes tie as the best target. A new target chosen for a reason is logged.
 * @returns {{ encounter, targetUid }}
 */
function chooseTarget(encounter, heroes, enemy, rollDie) {
  const pick = pickTarget(encounter, heroes, enemy, targetsFor(heroes, enemy, encounter), rollDie, targetGeo(encounter, heroes, enemy));
  if (!pick) return { encounter, targetUid: null };
  const text = pick.switched && heroes.length > 1 ? describeTarget(enemy.name, heroOf(heroes, pick.uid).name, pick.reason) : null;
  return { encounter: text ? pushLog(encounter, 'tactic', text, { uid: enemy.uid, target: pick.uid }) : encounter, targetUid: pick.uid };
}

/** `position`: what the battle map adds (attackGeometry in battlemap.js), or null. */
function enemyAttack(encounter, enemy, attackAction, heroes, uid, rollDie, position = null) {
  let next = encounter;
  let hs = heroes;
  const hero = heroOf(hs, uid);
  const ranged = position ? position.ranged : attackAction.kind === 'ranged';
  const mods = attackModifiers(enemy, hero, { ranged, targetUid: uid, dodging: isDodging(encounter, uid), adjacent: position ? position.adjacent : null, position });
  if (mods.blocked) {
    return { encounter: pushLog(next, 'info', `${enemy.name} no puede atacar a ${hero.name}: ${mods.blocked}.`), heroes: hs };
  }
  const d20 = rollD20(rollDie, mods);
  const roll = d20.raw;
  const bonus = attackAction.bonus - mods.penalty;
  const total = roll + bonus;
  const ac = (hero.ac || 10) + coverBonus(position?.cover);
  const hit = roll === 20 || (roll !== 1 && total >= ac);
  const crit = roll === 20 || (hit && mods.autoCrit);
  const how = describeMode({ ...d20, ...mods });
  const dice = d20.rolls.length > 1 ? `[${d20.rolls.join(', ')}] ` : '';
  const at = hs.length > 1 ? ` a ${hero.name}` : '';
  if (!hit) {
    return { encounter: pushLog(next, 'enemyMiss', `${enemy.name} ataca${at} con ${attackAction.name.toLowerCase()}: ${dice}${withBonus(roll, bonus)} = ${total} vs CA ${ac}${coverText(position?.cover)}${how} → falla.`, { target: uid }), heroes: hs };
  }
  const damage = rollNotation(attackAction.damage, rollDie, crit ? 2 : 1);
  const extra = attackAction.extra ? rollNotation(attackAction.extra, rollDie, crit ? 2 : 1) : null;
  const amount = afterResistance(hero, Math.max(1, damage.total) + (extra?.total || 0));
  const critText = crit ? (roll === 20 ? '¡crítico! ' : '¡crítico automático! ') : '';
  next = pushLog(next, crit ? 'enemyCrit' : 'enemyHit',
    `${enemy.name} ataca${at} con ${attackAction.name.toLowerCase()}: ${dice}${withBonus(roll, bonus)} = ${total} vs CA ${ac}${coverText(position?.cover)}${how} → ${critText}${amount} de daño ${attackAction.type}${extra ? ` y ${attackAction.extraType}` : ''}.`,
    { playerDamage: amount, target: uid });
  ({ encounter: next, heroes: hs } = damageHero(next, hs, uid, amount, rollDie));
  if (crit && attackAction.type === INJURY_DAMAGE_TYPE) {
    ({ encounter: next, heroes: hs } = graveWound(next, enemy, hs, uid, rollDie));
  }
  if (attackAction.onHit && heroOf(hs, uid).hp > 0) {
    ({ encounter: next, heroes: hs } = applySpecs(next, hs, uid, attackAction.onHit, { sourceUid: enemy.uid, actorUid: enemy.uid, rollDie }));
  }
  return { encounter: next, heroes: hs };
}

/** Grave wound check after a slashing critical (see INJURY_THRESHOLD). */
function graveWound(encounter, enemy, heroes, uid, rollDie) {
  const character = heroOf(heroes, uid);
  const roll = rollDie(20);
  const threshold = character.hp <= 0 ? INJURY_THRESHOLD_DOWN : INJURY_THRESHOLD;
  if (roll > threshold) return { encounter, heroes };
  const limb = LIMB_IDS[Math.min(LIMB_IDS.length, Math.max(1, rollDie(4))) - 1];
  const sheet = normalizeEquipment(character);
  const current = sheet.limbs[limb];
  if (current === 'lost') return { encounter, heroes };
  const status = current === 'ok' ? 'disabled' : 'lost';
  const result = setLimbStatus(sheet, limb, status);
  const part = limbWithArticle(limb);
  const dropped = result.dropped.length ? ` ${result.dropped.join(' y ')} cae${result.dropped.length > 1 ? 'n' : ''} a la mochila.` : '';
  const text = status === 'lost'
    ? `¡Herida terrible! El golpe de ${enemy.name} cercena ${part} de ${character.name}.${dropped}`
    : `¡Herida grave! El golpe de ${enemy.name} deja ${limbStatusLabel(limb, 'disabled').toLowerCase()} ${part} de ${character.name}.${dropped}`;
  return {
    encounter: pushLog(encounter, 'injury', text, { injury: { limb, status }, by: enemy.name, target: uid, heroName: character.name }),
    heroes: heroes.map(h => (heroUid(h) === uid ? result.character : h))
  };
}

/** Grave wounds suffered in these log entries: [{ limb, status, by, target, heroName }] */
export const injuriesIn = (entries = []) => entries
  .filter(e => e.kind === 'injury' && e.injury)
  .map(e => ({ ...e.injury, by: e.by || '', target: e.target || null, heroName: e.heroName || '' }));

function enemySaveAction(encounter, enemy, saveAction, heroes, uid, rollDie, position = null) {
  const character = heroOf(heroes, uid);
  const cover = saveAction.save === 'des' ? position?.cover || null : null;
  const save = rollSave(character, saveAction.save, playerSaveBonus(character, saveAction.save) + coverBonus(cover), saveAction.dc, rollDie,
    poisonExtra({ conditions: saveAction.onFail || [], damageTypes: [saveAction.type, saveAction.extraType] }));
  const saved = save.success;
  const damage = saveAction.damage ? rollNotation(saveAction.damage, rollDie) : null;
  const amount = damage ? afterResistance(character, saved ? (saveAction.half ? Math.floor(damage.total / 2) : 0) : damage.total) : 0;
  const whose = heroes.length > 1 ? `la salvación de ${abilityName(saveAction.save)} de ${character.name}` : `tu salvación de ${abilityName(saveAction.save)}`;
  const verdict = heroes.length > 1 ? (saved ? 'la supera' : 'falla') : (saved ? 'la superas' : 'fallas');
  let next = pushLog(encounter, amount > 0 || (!saved && saveAction.onFail) ? 'enemyHit' : 'enemyMiss',
    `${enemy.name} usa ${saveAction.name}: ${whose} ${save.text}${coverText(cover, 'a la salvación')} → ${verdict}${damage ? ` (${amount} de daño ${saveAction.type})` : ''}.`,
    { playerDamage: amount, target: uid });
  let hs;
  ({ encounter: next, heroes: hs } = damageHero(next, heroes, uid, amount, rollDie));
  if (saved && saveAction.immuneOnSave) {
    next = { ...next, immunities: [...(next.immunities || []), `${enemy.uid}:${saveAction.id}:${uid}`] };
    next = pushLog(next, 'info', `${character.name} ya no teme a ${saveAction.name.toLowerCase()} de ${enemy.name} durante este combate.`);
  }
  if (!saved && saveAction.onFail && heroOf(hs, uid).hp > 0) {
    ({ encounter: next, heroes: hs } = applySpecs(next, hs, uid, saveAction.onFail, { sourceUid: enemy.uid, actorUid: enemy.uid, rollDie }));
  }
  return { encounter: next, heroes: hs };
}

/**
 * What a creature does on its turn against a hero: an attack that would apply a
 * condition the hero doesn't have yet (`prefer`), a ready recharge ability, its
 * Multiattack, or its best attack. Actions the hero is immune to (resisted a gaze)
 * and condition-only abilities that would add nothing are skipped.
 */
function chooseActions(enemy, hero, encounter, { hostileAtSide = false, shootOnly = false } = {}) {
  const immune = (encounter.immunities || []);
  const uid = heroUid(hero);
  const useful = a => !immune.includes(`${enemy.uid}:${a.id}:${uid}`)
    && !(a.kind === 'save' && !a.damage && actionConditionIds(a).length && actionConditionIds(a).every(id => hasCondition(hero, id)));
  const actions = enemy.actions.filter(useful);
  // On the map, too far for its melee attacks: it shoots
  if (shootOnly) {
    const ranged = actions.filter(a => a.kind === 'ranged');
    if (ranged.length) {
      const best = ranged.reduce((b, a) => (averageOf(a.damage) > averageOf(b.damage) ? a : b));
      const volley = (enemy.multiattack || []).filter(id => id === best.id);
      return volley.length > 1 ? volley.map(() => best) : [best];
    }
  }
  const preferred = actions.find(a => a.prefer && actionConditionIds(a).some(id => !hasCondition(hero, id)));
  if (preferred) return [preferred];
  const ready = actions.find(a => a.kind === 'save' && (!a.recharge || enemy.recharge[a.id]));
  if (ready && (ready.recharge || !actions.some(a => a.kind === 'melee' || a.kind === 'ranged'))) return [ready];
  // Ranged creatures and casters shoot from a distance (see enemyTactics.js)
  const shot = preferredRangedAttack(enemy, hero, actions, { hostileAtSide });
  if (shot) {
    const volley = (enemy.multiattack || []).filter(id => id === shot.id);
    return volley.length > 1 ? volley.map(() => shot) : [shot];
  }
  if (enemy.multiattack?.length) {
    const list = enemy.multiattack.map(id => actions.find(a => a.id === id)).filter(Boolean);
    if (list.length) return list;
  }
  const attacks = actions.filter(a => a.kind === 'melee' || a.kind === 'ranged');
  if (attacks.length) return [attacks.reduce((best, a) => (averageOf(a.damage) > averageOf(best.damage) ? a : best))];
  return ready ? [ready] : [];
}

/** Why an enemy that can act still doesn't attack this turn (null if it does). */
function enemyHoldsBack(enemy) {
  const list = conditionsOf(enemy);
  if (list.some(c => c.id === 'asustado' && c.flees)) return 'huye aterrorizado y no ataca';
  return null;
}

/** A restrained enemy uses its action to break free (Strength or Dexterity check against the DC). */
function enemyEscape(encounter, heroes, enemy, held, rollDie) {
  const bonus = Math.max(mod(enemy.stats?.fue), mod(enemy.stats?.des));
  const mods = checkModifiers(enemy, { ability: 'fue' });
  const roll = rollD20(rollDie, mods);
  const total = roll.raw + bonus - mods.penalty;
  const text = `${enemy.name} intenta liberarse (${lower(held.id)}): ${withBonus(roll.raw, bonus - mods.penalty)} = ${total} vs CD ${held.duration.dc}${describeMode({ ...roll, ...mods })}`;
  if (total < held.duration.dc) return { encounter: pushLog(encounter, 'info', `${text} → sigue atrapado.`), heroes };
  const { creature, removed } = removeConditions(enemy, c => c.key === held.key);
  const placed = putCreature(pushLog(encounter, 'info', `${text} → se suelta.`), heroes, enemy.uid, creature);
  return { encounter: logEnded(placed.encounter, enemy.name, removed), heroes: placed.heroes };
}

// ---------------------------------------------------------------------------
// Enemy spells (data/monsterSpells.js; when to cast them: enemyTactics.js)
// ---------------------------------------------------------------------------

/** A creature spends one use of a spell. */
function spendSpell(encounter, enemy, spell) {
  const uses = { ...(enemy.spellUses || {}), [spell.id]: Math.max(0, spellUsesLeft(enemy, spell) - 1) };
  return updateEnemy(encounter, enemy.uid, { spellUses: uses });
}

/** A creature heals an ally (or itself) with a spell. */
function enemyHeal(encounter, enemy, spell, targetUid, rollDie) {
  const ally = encounter.enemies.find(e => e.uid === targetUid && e.status === 'active');
  if (!ally) return encounter;
  let next = spendSpell(encounter, enemy, spell);
  const roll = rollNotation(spell.dice, rollDie);
  const hp = Math.min(ally.maxHp, ally.hp + Math.max(1, roll.total));
  next = updateEnemy(next, targetUid, { hp });
  const on = targetUid === enemy.uid ? 'sobre sí mismo' : `sobre ${ally.name}`;
  return pushLog(next, 'enemyHeal', `${enemy.name} lanza ${spell.name} ${on}: recupera ${hp - ally.hp} PG (${hp}/${ally.maxHp}).`, { uid: targetUid, heal: hp - ally.hp });
}

/**
 * A creature casts an area spell (one damage roll, a save for each hero caught)
 * or a control spell (one hero saves or gets its conditions) on these heroes.
 */
function enemySpell(encounter, enemy, spell, dc, heroes, targetUids, rollDie, aim = null) {
  let next = spendSpell(encounter, enemy, spell);
  let hs = heroes;
  // On the board: the area where it aimed it, whoever is inside (its allies too)
  const area = next.map && (aim || spellArea(spell.id)?.shape === 'emanation') ? spellArea(spell.id) : null;
  const placed = area ? areaCells(next.map, area, { caster: positionOf(next.map, enemy.uid), aim }) : null;
  if (placed?.ok) {
    const caught = areaVictims(next, hs, enemy.uid, area, placed.cells, placed.origin);
    const damage = spell.damage ? rollNotation(spell.damage, rollDie) : null;
    const names = caught.map(nameIn(next, hs));
    next = pushLog(next, 'enemySpell', `${enemy.name} lanza ${spell.name} (${describeArea(area)}): ${caught.length ? `alcanza a ${listNames(names)}` : 'no alcanza a nadie'}; salvación de ${abilityName(spell.save)} CD ${dc}${damage ? ` contra ${damage.total} de daño ${spell.type}` : ''}.`,
      { uid: enemy.uid, area: placed.cells.map(c => [c.x, c.y]) });
    const onFail = (spell.onFail || []).map(sp => spellSpec(sp, spell, dc));
    ({ encounter: next, heroes: hs } = resolveArea(next, hs, {
      casterUid: enemy.uid, uids: caught, origin: placed.origin, save: spell.save, dc,
      damage: damage ? { total: damage.total, type: spell.type } : null, half: spell.half, onFail, rollDie
    }));
    if (area.persist && next.status === 'active' && next.enemies.some(e => e.uid === enemy.uid && e.status === 'active')) {
      next = addZone(next, { spell, area, casterUid: enemy.uid, side: 'enemy', cells: placed.cells, dc, damage: spell.damage || null, onFail, token: null, caught });
    }
    return { encounter: next, heroes: hs };
  }
  const targets = targetUids.map(u => heroOf(hs, u)).filter(h => h && !isDown(h));
  const damage = spell.damage ? rollNotation(spell.damage, rollDie) : null;
  next = pushLog(next, 'enemySpell', `${enemy.name} lanza ${spell.name} sobre ${targets.map(h => h.name).join(', ')}: salvación de ${abilityName(spell.save)} CD ${dc}${damage ? ` contra ${damage.total} de daño ${spell.type}` : ''}.`, { uid: enemy.uid });
  for (const hero of targets) {
    const uid = heroUid(hero);
    const save = rollSave(heroOf(hs, uid), spell.save, playerSaveBonus(heroOf(hs, uid), spell.save), dc, rollDie,
      poisonExtra({ conditions: spell.onFail || [], damageTypes: [spell.type] }));
    const amount = damage ? afterResistance(hero, save.success ? (spell.half ? Math.floor(damage.total / 2) : 0) : damage.total) : 0;
    next = pushLog(next, save.success ? 'enemyMiss' : 'enemyHit',
      `${hero.name}: ${save.text} → ${save.success ? 'la supera' : 'falla'}${damage ? ` (${amount} de daño)` : ''}.`, { playerDamage: amount, target: uid });
    ({ encounter: next, heroes: hs } = damageHero(next, hs, uid, amount, rollDie));
    if (!save.success && spell.onFail && heroOf(hs, uid).hp > 0) {
      ({ encounter: next, heroes: hs } = applySpecs(next, hs, uid, spell.onFail.map(sp => spellSpec(sp, spell, dc)), { sourceUid: enemy.uid, actorUid: enemy.uid, rollDie }));
    }
    if (hs.every(isDown)) break;
  }
  return { encounter: next, heroes: hs };
}

/**
 * A creature moves along a planned path (opportunity attacks of the heroes on the way).
 * @returns {{ encounter, heroes, walked }}
 */
function enemyMove(encounter, heroes, uid, plan, rollDie) {
  if (!plan?.path || plan.path.length < 2) return { encounter, heroes, walked: 0 };
  const threats = heroThreats(encounter, heroes, uid);
  const res = walkPath(encounter, heroes, uid, plan.path, threats, rollDie);
  const enemy = res.encounter.enemies.find(e => e.uid === uid);
  const text = res.walked && enemy?.status === 'active' ? describeMove(enemy.name, plan, res.walked < plan.path.length - 1, heroOf(heroes, plan.targetUid)?.name) : null;
  return { ...res, encounter: text ? pushLog(res.encounter, 'move', text, { uid }) : res.encounter };
}

/** Squares between a spot and the nearest edge of the board (0 on an edge). */
const edgeGap = (map, c) => Math.min(c.x, c.y, map.size - c.x - extentOf(c), map.size - c.y - extentOf(c));

/**
 * The turn of a creature that broke (`enemy.fleeing`, see moraleCheck) on the
 * board: it runs for the nearest edge it can get to (around obstacles and the
 * heroes, through its allies), Dashing when walking is not enough, and gets out
 * of the fight from an edge square with movement left (as a hero leaves:
 * `status: 'fled'`, same XP as before). Leaving a hero's reach, on the way or
 * out of the board, provokes the usual opportunity attacks; struck down, it is
 * dead. With no way out it gets as close to an edge as it can and Dodges.
 */
function enemyFlees(encounter, heroes, uid, rollDie) {
  let next = encounter;
  let hs = heroes;
  const enemy = next.enemies.find(e => e.uid === uid);
  const speed = speedZeroReason(enemy) ? 0 : enemySpeedSquares(enemy);
  const threats = heroThreats(next, hs, uid);
  const canAct = canActIn(next, hs);
  const here = positionOf(next.map, uid);
  const dodge = why => pushLog({ ...next, dodging: [...new Set([...(next.dodging || []), uid])] }, 'tactic',
    `🛡️ ${enemy.name} ${why} y se pone a la defensiva: los ataques que reciba tendrán desventaja hasta su próximo turno.`, { uid });
  if (!speed) return { encounter: dodge('no puede moverse para huir'), heroes: hs };

  // Every spot it could reach this turn or later, by the way with the fewest opportunity attacks
  const far = movementOptions(next.map, uid, { steps: next.map.size * next.map.size * 2, threats, canPass: u => !canAct(u) });
  const exits = [...far.values()].filter(o => onEdge(next.map, o.cell));
  // Out this turn (movement left on the edge) first, then the fewest attacks, then the shortest
  const rank = o => [o.steps < speed * 2 ? 0 : 1, o.provokes.length, o.steps];
  const best = exits.sort((a, b) => {
    const [ra, rb] = [rank(a), rank(b)];
    return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2];
  })[0];

  if (!best) {
    // Cornered: as close to an edge as it can walk, then Dodge
    const near = [...movementOptions(next.map, uid, { steps: speed, threats, canPass: u => !canAct(u) }).values()]
      .sort((a, b) => edgeGap(next.map, a.cell) - edgeGap(next.map, b.cell) || a.provokes.length - b.provokes.length || a.steps - b.steps)[0];
    if (near && near.steps && edgeGap(next.map, near.cell) < edgeGap(next.map, here)) {
      let walked;
      ({ encounter: next, heroes: hs, walked } = walkPath(next, hs, uid, near.path, threats, rollDie));
      if (!isFleeing(next.enemies.find(e => e.uid === uid))) return { encounter: next, heroes: hs };
      if (walked) next = pushLog(next, 'move', `🏃 ${enemy.name} intenta huir hacia el borde, pero no encuentra salida (${metres(walked)}).`, { uid });
    }
    if (!stillMoving(next, hs, uid) || next.status !== 'active') return { encounter: next, heroes: hs };
    return { encounter: dodge('está acorralado'), heroes: hs };
  }

  // Walk (Dashing if it needs to) as far along the way out as this turn allows
  const dashed = best.steps >= speed;
  const budget = dashed ? speed * 2 : speed;
  let path = best.path;
  while (path.length > 1 && (pathCost(next.map, path) > budget || !isFree(next.map, path[path.length - 1], uid))) path = path.slice(0, -1);
  let walked = 0;
  if (path.length > 1) {
    ({ encounter: next, heroes: hs, walked } = walkPath(next, hs, uid, path, threats, rollDie));
    // Struck down (or held) on the way: its flight ends there
    if (!isFleeing(next.enemies.find(e => e.uid === uid))) return { encounter: next, heroes: hs };
    if (walked) {
      next = pushLog(next, 'move', `🏃 ${enemy.name} huye hacia el borde${dashed ? ' corriendo' : ''} (${metres(walked)}).`, { uid, dash: dashed });
    }
    if (!stillMoving(next, hs, uid) || next.status !== 'active') return { encounter: next, heroes: hs };
  }
  const at = positionOf(next.map, uid);
  const left = budget - pathCost(encounter.map, path.slice(0, walked + 1));
  if (!onEdge(next.map, at) || left < 1 || walked < path.length - 1) return { encounter: next, heroes: hs };

  // Out of the board: it leaves the reach of every hero around it
  const around = heroThreats(next, hs, uid).filter(t => distance(at, t.cell) <= t.reach);
  for (const t of around) {
    if (!canActIn(next, hs)(t.uid)) continue;
    ({ encounter: next, heroes: hs } = opportunityAttack(next, hs, t.uid, uid, rollDie));
    if (!isFleeing(next.enemies.find(e => e.uid === uid))) return { encounter: next, heroes: hs };
    if (!stillMoving(next, hs, uid) || next.status !== 'active') {
      return { encounter: pushLog(next, 'info', `${enemy.name} no consigue salir del tablero.`, { uid }), heroes: hs };
    }
  }
  next = updateEnemy(next, uid, { status: 'fled', fleeing: false });
  next = pushLog(next, 'flee', `🏃 ${enemy.name} sale por el borde del tablero y escapa del combate.`, { uid, outcome: 'fled' });
  return cleanupSources(next, hs);
}

/**
 * A creature's turn on the battle map: its spells or attacks against `targetUid`
 * after moving where its style wants (enemyTactics.planEnemyMove): melee creatures
 * close in (flanking if they can, running when the target is too far), ranged ones
 * and spellcasters without a good melee attack keep their distance and shoot.
 */
function enemyActsOnMap(encounter, heroes, uid, targetUid, recharge, rollDie) {
  let next = encounter;
  let hs = heroes;
  const fresh = () => ({ ...next.enemies.find(e => e.uid === uid), targetUid, recharge });
  const alive = () => fresh().status === 'active' && !hs.every(isDown);
  const canAct = () => canActIn(next, hs);
  const enemy = fresh();
  const speed = enemySpeedSquares(enemy);
  const style = movementStyle(enemy);
  const planFor = (want, extra = {}) => planEnemyMove(next.map, {
    uid, targetUid, want, speed, style,
    reach: approachReach(enemy),
    threats: heroThreats(next, hs, uid),
    canAct: canAct(),
    danger: (next.zones || []).length ? dangerCells(next.map, next.zones, 'enemy') : null,
    ...extra
  });

  // Spells first (healing as a Bonus Action, or the action of the turn)
  const plan = planSpells(next, hs, enemy, targetsFor(hs, enemy, next));
  if (plan.bonus) next = enemyHeal(next, fresh(), plan.bonus.spell, plan.bonus.targetUid, rollDie);
  if (plan.action) {
    const { spell, dc, targetUids, aim } = plan.action;
    if (spell.kind === 'heal') return { encounter: enemyHeal(next, fresh(), spell, targetUids[0], rollDie), heroes: hs };
    // An area aimed from where it stands (see enemyTactics.planSpells)
    if (aim || spellArea(spell.id)?.shape === 'emanation') return enemySpell(next, fresh(), spell, dc, hs, targetUids, rollDie, aim || null);
    // Control spells reach across the board: a skirmisher keeps its distance first
    if (style === 'ranged') {
      ({ encounter: next, heroes: hs } = enemyMove(next, hs, uid, planFor('keepAway', { shot: { normal: 99, long: 99 } }), rollDie));
      if (!alive()) return { encounter: next, heroes: hs };
    }
    return enemySpell(next, fresh(), spell, dc, hs, targetUids, rollDie);
  }

  // Attacks: move first
  const shot = bestRangedAction(enemy);
  const move = style === 'ranged' && shot
    ? planFor('keepAway', { shot: monsterActionRange(enemy, shot) })
    : planFor('approach', { shot: shot ? monsterActionRange(enemy, shot) : null });
  ({ encounter: next, heroes: hs } = enemyMove(next, hs, uid, move, rollDie));
  if (!alive()) return { encounter: next, heroes: hs };
  if (move.dash) return { encounter: next, heroes: hs };

  // Then its actions, each against a hero it reaches from where it stands
  const current = fresh();
  const reaches = (act, heroUidToHit) => attackGeometry(next.map, uid, heroUidToHit, monsterActionRange(current, act), canAct());
  let target = targetUid;
  const acts = chooseActions(current, heroOf(hs, target), next, {
    hostileAtSide: adjacentHeroes(next, hs, uid).length > 0,
    shootOnly: Boolean(move.shoot)
  });
  for (const act of acts) {
    // Its target fell or is out of reach: the rest of its attacks go to a hero it reaches
    if (isDown(heroOf(hs, target)) || !reaches(act, target).ok) {
      const inReach = targetsFor(hs, current, next).filter(h => reaches(act, h).ok);
      if (!inReach.length) {
        next = pushLog(next, 'info', `${current.name} no llega a nadie con ${act.name.toLowerCase()}.`, { uid });
        break;
      }
      const pick = pickTarget(next, hs, { ...current, targetUid: null }, inReach, rollDie, targetGeo(next, hs, current));
      target = pick.uid;
      next = updateEnemy(next, uid, { targetUid: target });
    }
    const geo = reaches(act, target);
    const result = act.kind === 'save'
      ? enemySaveAction(next, current, act, hs, target, rollDie, geo)
      : enemyAttack(next, current, act, hs, target, rollDie, geo);
    next = result.encounter;
    hs = result.heroes;
    if (act.recharge) recharge[act.id] = false;
    if (hs.every(isDown)) break;
  }
  return { encounter: next, heroes: hs };
}

/** Conscious heroes that can act standing next to a creature. */
const adjacentHeroes = (encounter, heroes, uid) => {
  const at = positionOf(encounter.map, uid);
  return consciousHeroes(heroes).filter(h => !isIncapacitated(h) && distance(positionOf(encounter.map, heroUid(h)), at) <= 1);
};

/** The creature's best ranged attack (or null). */
const bestRangedAction = enemy => (enemy.actions || []).filter(a => a.kind === 'ranged')
  .reduce((b, a) => (!b || averageOf(a.damage) > averageOf(b.damage) ? a : b), null);

/** One enemy's turn: start hooks, its actions (if it can act), end hooks. */
function enemyTurn(encounter, heroes, uid, rollDie) {
  let next = encounter;
  let hs = heroes;
  ({ encounter: next, heroes: hs } = beginTurn(next, hs, uid, rollDie));
  const enemy = next.enemies.find(e => e.uid === uid);
  if (enemy.status !== 'active') return { encounter: next, heroes: hs };
  return enemyPlays(rechargeRolls(next, uid, rollDie), hs, uid, rollDie);
}

/** Recharge rolls at the start of a creature's turn. */
function rechargeRolls(encounter, uid, rollDie) {
  const enemy = encounter.enemies.find(e => e.uid === uid);
  const recharge = { ...enemy.recharge };
  let changed = false;
  (enemy.actions || []).filter(a => a.recharge && !recharge[a.id]).forEach(a => {
    if (a.recharge.includes(rollDie(6))) { recharge[a.id] = true; changed = true; }
  });
  return changed ? updateEnemy(encounter, uid, { recharge }) : encounter;
}

/** The rest of an enemy's turn, once it has begun: what the AI does, then the end hooks. */
function enemyPlays(encounter, heroes, uid, rollDie) {
  let next = encounter;
  let hs = heroes;
  let enemy = next.enemies.find(e => e.uid === uid);
  const recharge = { ...enemy.recharge };

  const lost = lostTurnReason(enemy);
  const holdsBack = enemyHoldsBack(enemy);
  // Held by a hero or by a trap (no source): it spends its action breaking free
  const held = conditionsOf(enemy).find(c => c.duration?.type === 'escape' && (!c.sourceUid || isHeroUid(hs, c.sourceUid) || c.sourceUid === PLAYER));
  if (enemy.skipTurns > 0) {
    // Encounters saved before conditions existed
    next = updateEnemy(next, uid, { skipTurns: enemy.skipTurns - 1 });
    next = pushLog(next, 'info', `${enemy.name} no puede actuar este turno.`);
  } else if (lost) {
    next = pushLog(next, 'info', `${enemy.name} está ${lost} y no puede actuar.`);
  } else if (holdsBack) {
    next = pushLog(next, 'info', `${enemy.name} ${holdsBack}.`);
  } else if (held) {
    ({ encounter: next, heroes: hs } = enemyEscape(next, hs, enemy, held, rollDie));
  } else if (isFleeing(enemy) && next.map && positionOf(next.map, uid)) {
    ({ encounter: next, heroes: hs } = enemyFlees(next, hs, uid, rollDie));
  } else {
    let targetUid;
    ({ encounter: next, targetUid } = chooseTarget(next, hs, enemy, rollDie));
    if (!targetUid) {
      next = pushLog(next, 'info', hs.length > 1
        ? `${enemy.name} está encantado y no quiere hacer daño a nadie del grupo.`
        : `${enemy.name} está encantado y no quiere hacerte daño.`);
    } else if (next.map) {
      next = updateEnemy(next, uid, { targetUid });
      ({ encounter: next, heroes: hs } = enemyActsOnMap(next, hs, uid, targetUid, recharge, rollDie));
    } else {
      next = updateEnemy(next, uid, { targetUid });
      const fresh = () => ({ ...next.enemies.find(e => e.uid === uid), targetUid, recharge });
      // A creature engaged in melee steps back before it shoots or casts
      const stepBack = why => {
        const away = engagedWith(enemy, hs);
        if (!away) return;
        next = updateEnemy(next, uid, { engagedBy: null });
        next = pushLog(next, 'tactic', `${enemy.name} se aparta de ${away.name} para ${why} desde lejos.`, { uid });
      };
      const plan = planSpells(next, hs, fresh(), targetsFor(hs, fresh(), next));
      if (plan.bonus) next = enemyHeal(next, fresh(), plan.bonus.spell, plan.bonus.targetUid, rollDie);
      if (plan.action) {
        const { spell, dc, targetUids } = plan.action;
        if (spell.kind === 'heal') next = enemyHeal(next, fresh(), spell, targetUids[0], rollDie);
        else {
          stepBack('lanzar sus conjuros');
          ({ encounter: next, heroes: hs } = enemySpell(next, fresh(), spell, dc, hs, targetUids, rollDie));
        }
      } else {
        const current = fresh();
        const acts = chooseActions(current, heroOf(hs, targetUid), next);
        if (acts[0]?.kind === 'ranged') stepBack('disparar');
        for (const act of acts) {
          // Its target fell: the rest of its attacks go to another hero
          if (isDown(heroOf(hs, targetUid))) {
            ({ encounter: next, targetUid } = chooseTarget(next, hs, { ...current, targetUid: null }, rollDie));
            if (!targetUid) break;
            next = updateEnemy(next, uid, { targetUid });
          }
          const result = act.kind === 'save'
            ? enemySaveAction(next, current, act, hs, targetUid, rollDie)
            : enemyAttack(next, current, act, hs, targetUid, rollDie);
          next = result.encounter;
          hs = result.heroes;
          if (act.recharge) recharge[act.id] = false;
          if (hs.every(isDown)) break;
        }
      }
    }
  }
  next = updateEnemy(next, uid, { recharge });
  if (hs.every(isDown)) return { encounter: next, heroes: hs };
  enemy = next.enemies.find(e => e.uid === uid);
  if (enemy.status !== 'active') return { encounter: next, heroes: hs };
  return finishTurn(next, hs, uid, rollDie);
}

/** The hero played the opening strike and their slot of round 1 comes now: that turn is already spent. */
const spentOnOpening = (encounter, uid) => {
  const o = encounter.opening;
  return encounter.round === 1 && Boolean(o?.done) && o.heroUid === uid && !o.turnSpent && Boolean(o.result) && !o.result.skipped;
};

/** Let the turns go on until a hero who can act has the turn, or the fight ends. */
function runTurns(encounter, heroes, rollDie) {
  let next = encounter;
  let hs = heroes;
  let guard = 0;

  while (next.status === 'active' && guard++ < 400) {
    const slot = next.order[next.turn];
    if (slot?.kind === 'player') {
      const uid = slot.uid || PLAYER;
      const hero = heroOf(hs, uid);
      if (hero && escapedFrom(next).includes(uid)) {
        // Out of the board: out of the fight
      } else if (hero && spentOnOpening(next, uid)) {
        // The opening strike was this hero's turn of round 1: from round 2 on, the normal order
        next = pushLog({ ...next, opening: { ...next.opening, turnSpent: true } }, 'info', `${hero.name} ya actuó en esta ronda con su golpe de apertura.`);
      } else if (hero) {
        ({ encounter: next, heroes: hs } = beginPlayerTurn(next, hs, uid, rollDie));
        next = checkEnd(next, hs);
        if (next.status !== 'active') break;
        const lost = lostTurnReason(heroOf(hs, uid));
        if (!lost) break; // this hero's turn: wait for the player
        // Unconscious heroes pass their turn quietly (once per round is enough noise)
        if (!isDown(heroOf(hs, uid))) next = pushLog(next, 'info', `${heroOf(hs, uid).name} está ${lost} y pierde su turno.`);
        ({ encounter: next, heroes: hs } = finishTurn(next, hs, uid, rollDie));
      }
    } else {
      const enemy = next.enemies.find(e => e.uid === slot?.uid);
      if (enemy?.status === 'active' && dmControls(next, enemy.uid)) {
        // The human DM plays this creature: the turn waits for them (see dmEnemyAction)
        let waiting;
        ({ encounter: next, heroes: hs, waiting } = beginDmEnemyTurn(next, hs, enemy.uid, rollDie));
        if (waiting) break;
      } else if (enemy?.status === 'active') ({ encounter: next, heroes: hs } = enemyTurn(next, hs, enemy.uid, rollDie));
    }
    next = checkEnd(next, hs);
    if (next.status !== 'active') break;
    next = advanceTurn(next);
  }
  return { encounter: next, heroes: hs };
}

/**
 * Let the enemies (and the heroes who can't act) go in initiative order until it
 * is the turn of a hero who can act, or the combat ends. Call it after
 * createEncounter if enemies won initiative.
 * @returns {{ encounter, heroes, character }}
 */
export function runEnemyTurns(encounter, party, rollDie) {
  const { encounter: next, heroes } = runTurns(encounter, asList(party), rollDie);
  return { encounter: next, ...out(party, heroes, currentHeroUid(next)) };
}

/**
 * After the fight: unconscious heroes of a won (fled, or ended in a truce) fight get up with 1 HP.
 * (A lost fight is settled by Duncan's rescue.)
 */
export function wakeAfterFight(heroes) {
  return asList(heroes).map(h => (isDown(h) ? wakeUp({ ...h, hp: 1 }) : wakeUp(h)));
}

/** Short summary of a finished combat, for the chronicle. */
export function describeEncounterResult(encounter, party) {
  const heroes = asList(party);
  const who = heroes.length === 1 ? heroes[0].name : 'El grupo';
  const by = status => encounter.enemies.filter(e => e.status === status).map(e => e.name);
  const dead = by('dead');
  const fled = by('fled');
  const surrendered = by('surrendered');
  const fallen = heroes.length > 1 ? heroes.filter(isDown).map(h => h.name) : [];
  const parts = [];
  if (encounter.status === 'victory') parts.push(`⚔️ ${who} gana el combate en ${encounter.round} ${encounter.round === 1 ? 'ronda' : 'rondas'}.`);
  if (encounter.status === 'defeat') parts.push(`💀 ${who} cae derrotado en combate.`);
  if (encounter.status === 'fled') parts.push(`🏃 ${who} huye del combate.`);
  if (encounter.status === 'truce') {
    const leave = by('active');
    parts.push(`🕊️ El combate acaba en tregua: nadie gana.${leave.length ? ` Se marchan en paz: ${leave.join(', ')}.` : ''}`);
  }
  if (dead.length) parts.push(`Abatidos: ${dead.join(', ')}.`);
  if (surrendered.length) parts.push(`Se rinden: ${surrendered.join(', ')}.`);
  if (fled.length) parts.push(`Huyen: ${fled.join(', ')}.`);
  if (fallen.length && encounter.status !== 'defeat') parts.push(`Cayeron inconscientes: ${fallen.join(', ')}.`);
  if (encounter.xp) parts.push(`+${encounter.xp} PX${heroes.length > 1 ? ' para repartir' : ''}.`);
  const surprise = describeSurprise(encounter, heroes);
  if (surprise) parts.push(surprise);
  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// The fight of a human DM (phase 3 of the human DM, see dmCombat.js)
// ---------------------------------------------------------------------------
//
//   encounter.dmControlled: [enemyUid]   creatures the DM plays (the rest: the AI, as always)
//   encounter.traps: [{ id, x, y, trap, sprung }]   traps the DM hid on squares (trap: see traps.js)
//
// A creature the DM plays stops the turns when its turn comes (runTurns): its turn
// begins as any other (durations, standing up, its Reaction, recharge rolls; a
// creature that can't act loses it) and waits with `encounter.move` (its movement)
// and `actionUsed` until the DM moves it, uses one of its actions or one of its
// spells (data/monsterSpells.js, its uses per fight; phase 4) or ends the turn
// (dmEnemyAction). Any creature that steps on a hidden trap springs it, heroes and
// enemies alike (the AI doesn't know where they are, a creature of the DM walks
// where the DM moves it): it stops there and suffers it (its save, damage, condition).

/** The DM plays this creature. */
export const dmControls = (encounter, uid) => (encounter?.dmControlled || []).includes(uid);

/** The creature the DM plays whose turn it is now (its uid), or null. */
export function dmTurnUid(encounter) {
  if (encounter?.status !== 'active' || openingPending(encounter)) return null;
  const slot = encounter.order[encounter.turn];
  if (slot?.kind !== 'enemy' || !dmControls(encounter, slot.uid)) return null;
  const enemy = encounter.enemies.find(e => e.uid === slot.uid);
  return enemy?.status === 'active' && encounter.move?.uid === slot.uid && encounter.move.key === turnKey(encounter) ? slot.uid : null;
}

/** Begin the turn of a creature the DM plays: `waiting` when the DM has to play it now. */
function beginDmEnemyTurn(encounter, heroes, uid, rollDie) {
  if (encounter.move?.uid === uid && encounter.move.key === turnKey(encounter)) return { encounter, heroes, waiting: true };
  const wasProne = hasCondition(encounter.enemies.find(e => e.uid === uid), 'derribado');
  let { encounter: next, heroes: hs } = beginTurn(encounter, heroes, uid, rollDie);
  let enemy = next.enemies.find(e => e.uid === uid);
  if (enemy.status !== 'active') return { encounter: next, heroes: hs, waiting: false };
  next = rechargeRolls(next, uid, rollDie);
  enemy = next.enemies.find(e => e.uid === uid);
  const lost = enemy.skipTurns > 0 ? 'fuera de juego' : lostTurnReason(enemy);
  if (lost) {
    if (enemy.skipTurns > 0) next = updateEnemy(next, uid, { skipTurns: enemy.skipTurns - 1 });
    next = pushLog(next, 'info', `${enemy.name} está ${lost} y no puede actuar.`);
    ({ encounter: next, heroes: hs } = finishTurn(next, hs, uid, rollDie));
    return { encounter: next, heroes: hs, waiting: false };
  }
  const speed = enemySpeedSquares(enemy);
  const left = hasCondition(enemy, 'derribado') ? 0 : wasProne ? Math.floor(speed / 2) : speed;
  next = {
    ...next,
    actionUsed: false,
    bonusUsed: false,
    move: { uid, key: turnKey(next), left, speed, dashed: false, disengaged: false }
  };
  next = pushLog(next, 'info', `🎭 Turno de ${enemy.name}: lo juega el DM.`, { uid });
  return { encounter: next, heroes: hs, waiting: true };
}

/** The actions a creature may use against heroes (its attacks and abilities with a save; ready recharges only). */
const dmActionsOf = enemy => (enemy?.actions || []).filter(a => ['melee', 'ranged', 'save'].includes(a.kind));

/**
 * What the creature the DM plays can do now (for the DM's combat view), or null.
 * @returns {null | { uid, left, cells: { x, y, steps, provokes }[], actionUsed, dashed, disengaged,
 *   actions: { id, name, kind, ready, multi? }[], inReach: { [heroUid]: string[] } }}
 *   actions: 'multi' is its Multiattack; inReach: the action ids that reach each hero from where it stands
 */
export function dmEnemyChoices(encounter, party) {
  const uid = dmTurnUid(encounter);
  if (!uid) return null;
  const heroes = asList(party);
  const enemy = encounter.enemies.find(e => e.uid === uid);
  const move = encounter.move;
  const canAct = canActIn(encounter, heroes);
  const left = speedZeroReason(enemy) ? 0 : move.left;
  const threats = move.disengaged ? [] : heroThreats(encounter, heroes, uid);
  const cells = encounter.map
    ? [...movementOptions(encounter.map, uid, { steps: left, threats, canPass: u => !canAct(u) }).values()]
      .filter(o => o.steps > 0)
      .map(o => ({ x: o.cell.x, y: o.cell.y, steps: o.steps, provokes: o.provokes }))
    : [];
  const list = dmActionsOf(enemy).map(a => ({ id: a.id, name: a.name, kind: a.kind, ready: !a.recharge || Boolean(enemy.recharge?.[a.id]) }));
  const multi = (enemy.multiattack || []).filter(id => list.some(a => a.id === id));
  const actions = multi.length > 1 ? [{ id: 'multi', name: `Ataque múltiple (${multi.map(id => list.find(a => a.id === id).name).join(', ')})`, kind: 'multi', ready: true }, ...list] : list;
  const inReach = {};
  targetsFor(heroes, enemy, encounter).forEach(h => {
    const ids = dmActionsOf(enemy).filter(a => !encounter.map || attackGeometry(encounter.map, uid, h, monsterActionRange(enemy, a), canAct).ok).map(a => a.id);
    if (multi.length > 1 && multi.some(id => ids.includes(id))) ids.unshift('multi');
    inReach[h] = ids;
  });
  const held = conditionsOf(enemy).find(c => c.duration?.type === 'escape');
  return {
    uid, left, cells, actionUsed: Boolean(encounter.actionUsed), bonusUsed: Boolean(encounter.bonusUsed),
    dashed: Boolean(move.dashed), disengaged: Boolean(move.disengaged), actions, inReach,
    spells: dmSpellsOf(encounter, enemy),
    held: held ? { id: held.id, dc: held.duration.dc } : null
  };
}

/**
 * The spells of a creature the DM plays (data/monsterSpells.js), for the DM's view:
 *   { id, name, kind: 'heal'|'area'|'control', left, bonus, dc, save, aim, area, targets }
 *   aim: the DM picks a square on the board (an area with a template); area: "esfera de 6 m"...
 *   targets: how many heroes the DM picks (an area without a template: up to maxTargets; control: 1; else 0)
 */
function dmSpellsOf(encounter, enemy) {
  const book = monsterSpells(enemy?.monsterId);
  if (!book) return [];
  return book.spells.map(s => {
    const area = s.kind === 'area' && encounter.map ? spellArea(s.id) : null;
    return {
      id: s.id, name: s.name, kind: s.kind, left: spellUsesLeft(enemy, s), bonus: Boolean(s.bonus),
      dc: book.dc, save: s.save || null,
      aim: needsAim(area), area: area ? describeArea(area) : '',
      targets: s.kind === 'control' ? 1 : s.kind === 'area' && !area ? (s.maxTargets || 4) : 0
    };
  });
}

/**
 * The DM casts a spell of the creature whose turn it is (one of its uses per fight).
 * Healing as a Bonus Action (`bonus`) leaves its action free; the rest are its action.
 *   heal: targetUid = the creature it heals (itself or an ally)
 *   area with a template on the board: aim = the square (an emanation needs none)
 *   area without a template: targetUids = the heroes caught (up to maxTargets)
 *   control: targetUids = [the hero]
 * @returns {{ ok: false, error } | { ok: true, encounter, heroes }}
 */
function dmEnemySpell(encounter, heroes, uid, action, rollDie) {
  const enemy = encounter.enemies.find(e => e.uid === uid);
  const book = monsterSpells(enemy?.monsterId);
  const spell = book?.spells.find(s => s.id === action.spellId);
  if (!spell) return { ok: false, error: `${enemy?.name || 'Esa criatura'} no tiene ese conjuro.` };
  if (spellUsesLeft(enemy, spell) <= 0) return { ok: false, error: `A ${enemy.name} no le quedan usos de ${spell.name} en este combate.` };
  const asBonus = spell.kind === 'heal' && spell.bonus;
  if (asBonus ? encounter.bonusUsed : encounter.actionUsed) {
    return { ok: false, error: `${enemy.name} ya ha usado su ${asBonus ? 'acción adicional' : 'acción'} este turno.` };
  }
  const used = next => (asBonus ? { ...next, bonusUsed: true } : { ...next, actionUsed: true });

  if (spell.kind === 'heal') {
    const ally = encounter.enemies.find(e => e.uid === (action.targetUid || uid) && e.status === 'active');
    if (!ally) return { ok: false, error: 'Elige a qué criatura cura.' };
    return { ok: true, encounter: used(enemyHeal(encounter, enemy, spell, ally.uid, rollDie)), heroes };
  }
  const area = spell.kind === 'area' && encounter.map ? spellArea(spell.id) : null;
  if (area) {
    const aim = needsAim(area) ? action.aim : null;
    const placed = areaCells(encounter.map, area, { caster: positionOf(encounter.map, uid), aim });
    if (!placed.ok) return { ok: false, error: placed.error };
    const res = enemySpell(encounter, enemy, spell, book.dc, heroes, [], rollDie, aim);
    return { ok: true, encounter: used(res.encounter), heroes: res.heroes };
  }
  const max = spell.kind === 'control' ? 1 : (spell.maxTargets || 4);
  const ids = [...new Set(Array.isArray(action.targetUids) ? action.targetUids : [])]
    .filter(id => { const h = heroOf(heroes, id); return h && !isDown(h) && !escapedFrom(encounter).includes(id); });
  if (!ids.length) return { ok: false, error: 'Elige a qué héroe va el conjuro.' };
  if (ids.length > max) return { ok: false, error: `${spell.name} alcanza como mucho a ${max}.` };
  const charmed = ids.find(id => charmedByHero(enemy, id));
  if (charmed) return { ok: false, error: `${enemy.name} está encantado por ${heroOf(heroes, charmed).name} y no puede atacarle.` };
  const res = enemySpell(encounter, enemy, spell, book.dc, heroes, ids, rollDie);
  return { ok: true, encounter: used(res.encounter), heroes: res.heroes };
}

/**
 * The order changed under the turn in progress (a creature came in or went out
 * before it): the turn keeps its movement and its start hooks under its new place.
 */
function keepTurn(before, after) {
  const was = turnKey(before);
  const now = turnKey(after);
  if (was === now) return after;
  return {
    ...after,
    ...(after.move?.key === was ? { move: { ...after.move, key: now } } : {}),
    ...(after.turnStarted === was ? { turnStarted: now } : {})
  };
}

/** The current DM turn's creature is gone (it fell, fled...) or the DM ended it: the next turns go on. */
function passDmTurn(encounter, heroes, uid, rollDie, { finish = true } = {}) {
  let next = encounter;
  let hs = heroes;
  const enemy = next.enemies.find(e => e.uid === uid);
  if (finish && enemy?.status === 'active') ({ encounter: next, heroes: hs } = finishTurn(next, hs, uid, rollDie));
  next = checkEnd(next, hs);
  if (next.status !== 'active') return { encounter: next, heroes: hs };
  return runTurns(advanceTurn({ ...next, move: null, actionUsed: false, bonusUsed: false }), hs, rollDie);
}

/**
 * The DM plays the creature whose turn it is.
 * @param action  { type: 'move', to } | { type: 'dash' } | { type: 'disengage' } | { type: 'escape' }
 *              | { type: 'attack', actionId: id | 'multi', targetUid } | { type: 'endTurn' }
 *              | { type: 'spell', spellId, targetUid?, targetUids?, aim? }  (see dmEnemySpell)
 *   move: free (its speed; difficult terrain counts twice; leaving a hero's reach provokes)
 *   dash / disengage / escape (break free of a grapple or a trap) / attack: its action of the turn (one per turn)
 * @returns {{ ok: false, error } | { ok: true, encounter, heroes, character }}
 */
export function dmEnemyAction(encounter, party, action, rollDie) {
  const uid = dmTurnUid(encounter);
  if (!uid) return { ok: false, error: 'Ahora no es el turno de una criatura que lleves tú.' };
  const heroes = asList(party);
  const done = (enc, hs) => ({ ok: true, encounter: enc, ...out(party, hs, currentHeroUid(enc)) });
  let next = encounter;
  let hs = heroes;
  const me = () => next.enemies.find(e => e.uid === uid);
  const enemy = me();
  const move = next.move;

  if (action?.type === 'endTurn') {
    if (!next.actionUsed) next = pushLog(next, 'info', `${enemy.name} termina su turno sin hacer nada más.`, { uid });
    ({ encounter: next, heroes: hs } = passDmTurn(next, hs, uid, rollDie));
    return done(next, hs);
  }

  if (action?.type === 'move') {
    if (!next.map) return { ok: false, error: 'Este combate no tiene tablero.' };
    const stuck = speedZeroReason(enemy);
    if (stuck) return { ok: false, error: `${enemy.name} no puede moverse: está ${stuck.toLowerCase()}.` };
    const to = action.to;
    if (!to || !inBounds(next.map, to)) return { ok: false, error: 'Esa casilla no está en el tablero.' };
    const canAct = canActIn(next, hs);
    const threats = move.disengaged ? [] : heroThreats(next, hs, uid);
    const option = movementOptions(next.map, uid, { steps: move.left, threats, canPass: u => !canAct(u) }).get(cellKey(to));
    if (!option || option.steps === 0) {
      return { ok: false, error: move.left ? `No llega a esa casilla: le quedan ${metres(move.left)} de movimiento.` : 'Ya no le queda movimiento este turno.' };
    }
    let walked;
    ({ encounter: next, heroes: hs, walked } = walkPath(next, hs, uid, option.path, threats, rollDie));
    const spent = pathCost(encounter.map, option.path.slice(0, walked + 1));
    if (next.move) next = { ...next, move: { ...next.move, left: Math.max(0, next.move.left - spent) } };
    if (walked && me()?.status === 'active') next = pushLog(next, 'move', `${enemy.name} se mueve ${metres(walked)}${walked < option.path.length - 1 ? ' y no puede seguir' : ''}.`, { uid });
  } else if (action?.type === 'dash' || action?.type === 'disengage') {
    if (next.actionUsed) return { ok: false, error: `${enemy.name} ya ha usado su acción este turno.` };
    if (action.type === 'dash') {
      const extra = enemySpeedSquares(enemy);
      next = pushLog({ ...next, actionUsed: true, move: { ...move, left: move.left + extra, dashed: true } }, 'info', `${enemy.name} corre: gana ${metres(extra)} más de movimiento.`, { uid });
    } else {
      next = pushLog({ ...next, actionUsed: true, move: { ...move, disengaged: true } }, 'info', `${enemy.name} se retira con cuidado: este turno no provoca ataques de oportunidad.`, { uid });
    }
  } else if (action?.type === 'spell') {
    const cast = dmEnemySpell(next, hs, uid, action, rollDie);
    if (!cast.ok) return cast;
    next = cast.encounter;
    hs = cast.heroes;
  } else if (action?.type === 'escape') {
    if (next.actionUsed) return { ok: false, error: `${enemy.name} ya ha usado su acción este turno.` };
    const held = conditionsOf(enemy).find(c => c.duration?.type === 'escape');
    if (!held) return { ok: false, error: `${enemy.name} no está atrapado.` };
    ({ encounter: next, heroes: hs } = enemyEscape(next, hs, enemy, held, rollDie));
    next = { ...next, actionUsed: true };
  } else if (action?.type === 'attack') {
    if (next.actionUsed) return { ok: false, error: `${enemy.name} ya ha usado su acción este turno.` };
    const target = heroOf(hs, action.targetUid);
    if (!target || isDown(target) || escapedFrom(next).includes(action.targetUid)) return { ok: false, error: 'Elige un héroe en pie como objetivo.' };
    if (charmedByHero(enemy, action.targetUid)) return { ok: false, error: `${enemy.name} está encantado por ${target.name} y no puede atacarle.` };
    const usable = dmActionsOf(enemy);
    const list = action.actionId === 'multi'
      ? (enemy.multiattack || []).map(id => usable.find(a => a.id === id)).filter(Boolean)
      : usable.filter(a => a.id === action.actionId);
    if (!list.length) return { ok: false, error: 'Esa criatura no tiene esa acción.' };
    const notReady = list.find(a => a.recharge && !enemy.recharge?.[a.id]);
    if (notReady) return { ok: false, error: `${notReady.name} aún no se ha recargado.` };
    const canAct = canActIn(next, hs);
    const geoOf = act => (next.map ? attackGeometry(next.map, uid, action.targetUid, monsterActionRange(me(), act), canAct) : { ok: true });
    const first = geoOf(list[0]);
    if (!first.ok) return { ok: false, error: first.error || `${target.name} está fuera de su alcance.` };
    const recharge = { ...enemy.recharge };
    for (const act of list) {
      const geo = geoOf(act);
      if (isDown(heroOf(hs, action.targetUid))) break;
      if (!geo.ok) {
        next = pushLog(next, 'info', `${enemy.name} no llega a ${target.name} con ${act.name.toLowerCase()}.`, { uid });
        continue;
      }
      const position = next.map ? geo : null;
      const result = act.kind === 'save'
        ? enemySaveAction(next, me(), act, hs, action.targetUid, rollDie, position)
        : enemyAttack(next, me(), act, hs, action.targetUid, rollDie, position);
      next = result.encounter;
      hs = result.heroes;
      if (act.recharge) recharge[act.id] = false;
      if (hs.every(isDown)) break;
    }
    next = updateEnemy({ ...next, actionUsed: true }, uid, { recharge, targetUid: action.targetUid });
  } else {
    return { ok: false, error: 'Acción no válida.' };
  }

  next = checkEnd(next, hs);
  if (next.status !== 'active') return done(next, hs);
  // It fell or ran (an opportunity attack, a zone): its turn is over
  if (me()?.status !== 'active') {
    ({ encounter: next, heroes: hs } = passDmTurn(next, hs, uid, rollDie, { finish: false }));
  }
  return done(next, hs);
}

/**
 * The DM takes a creature (`byDm`) or gives it back to the AI. Given back on its
 * own turn: the AI plays that turn if the DM did nothing with it yet; otherwise
 * the turn ends and the AI plays it from its next one.
 * @returns {{ ok: true, encounter, heroes, character } | { ok: false, error }}
 */
export function setDmControl(encounter, party, uid, byDm, rollDie) {
  const heroes = asList(party);
  const enemy = encounter?.enemies?.find(e => e.uid === uid);
  if (!enemy || enemy.status !== 'active') return { ok: false, error: 'Esa criatura ya no está en el combate.' };
  const list = (encounter.dmControlled || []).filter(u => u !== uid);
  let next = { ...encounter, dmControlled: byDm ? [...list, uid] : list };
  // In the DM's hands a creature that broke no longer runs on its own: the DM decides
  if (byDm && enemy.fleeing) next = updateEnemy(next, uid, { fleeing: false });
  let hs = heroes;
  if (!byDm && dmTurnUid(encounter) === uid) {
    const move = encounter.move;
    const untouched = !encounter.actionUsed && move.left === move.speed && !move.dashed && !move.disengaged;
    if (untouched) {
      next = pushLog({ ...next, move: null }, 'info', `${enemy.name} vuelve a actuar por su cuenta.`, { uid });
      ({ encounter: next, heroes: hs } = enemyPlays(next, hs, uid, rollDie));
      next = checkEnd(next, hs);
      if (next.status === 'active') ({ encounter: next, heroes: hs } = runTurns(advanceTurn({ ...next, actionUsed: false, bonusUsed: false }), hs, rollDie));
    } else {
      ({ encounter: next, heroes: hs } = passDmTurn(next, hs, uid, rollDie));
    }
  }
  return { ok: true, encounter: next, ...out(party, hs, currentHeroUid(next)) };
}

/**
 * Reinforcements: new creatures join the fight in the middle of it (their
 * initiative rolled now; they act when their place in the order comes). On the
 * board they stand where the DM says (`placements`, { [index]: { x, y } } by
 * order of arrival) or, if that square is not free, at the enemies' side.
 * @returns {{ ok: true, encounter, added: object[] } | { ok: false, error }}
 */
export function addReinforcements(encounter, groups, rollDie, { placements = {} } = {}) {
  if (!encounter || encounter.status !== 'active') return { ok: false, error: 'No hay un combate en marcha.' };
  const fresh = buildEnemies(groups, encounter.enemies);
  if (!fresh.length) return { ok: false, error: 'Elige al menos una criatura.' };
  fresh.forEach(e => { e.initiative += rollDie(20); });
  let order = [...encounter.order];
  let turn = encounter.turn;
  fresh.forEach(e => {
    let at = order.findIndex(o => o.initiative < e.initiative);
    if (at < 0) at = order.length;
    order = [...order.slice(0, at), { kind: 'enemy', uid: e.uid, initiative: e.initiative }, ...order.slice(at)];
    if (at <= turn) turn++;
  });
  let next = keepTurn(encounter, { ...encounter, enemies: [...encounter.enemies, ...fresh], order, turn });
  if (next.map) {
    let map = next.map;
    fresh.forEach((e, i) => {
      const cell = placements[i];
      const n = squaresForSize(e.size);
      const spot = cell && Number.isInteger(cell.x) && Number.isInteger(cell.y) ? (n > 1 ? { x: cell.x, y: cell.y, size: n } : { x: cell.x, y: cell.y }) : null;
      if (spot && isFree(map, spot) && !(next.traps || []).some(t => !t.sprung && footprint(spot).some(f => f.x === t.x && f.y === t.y))) {
        map = { ...map, tokens: { ...map.tokens, [e.uid]: { x: spot.x, y: spot.y, side: 'enemy', ...(n > 1 ? { size: n } : {}) } } };
      }
    });
    const heroUids = Object.keys(map.tokens).filter(u => map.tokens[u].side === 'hero');
    const enemyUids = [...Object.keys(map.tokens).filter(u => map.tokens[u].side === 'enemy'), ...fresh.map(e => e.uid).filter(u => !map.tokens[u])];
    next = { ...next, map: normalizeBattleMap(map, { heroUids, enemyUids, sizes: sizesOf(next.enemies) }) || map };
  }
  next = pushLog(next, 'surprise', `⚔️ ¡Llegan refuerzos! ${fresh.map(e => `${e.name} (iniciativa ${e.initiative})`).join(', ')}.`);
  return { ok: true, encounter: next, added: fresh };
}

/**
 * The DM takes a creature out of the fight (a mistake, or the story says it goes):
 * it gives no XP. On its own turn, the turns go on.
 * @returns {{ ok: true, encounter, heroes, character } | { ok: false, error }}
 */
export function removeEnemy(encounter, party, uid, rollDie) {
  const heroes = asList(party);
  const enemy = encounter?.enemies?.find(e => e.uid === uid);
  if (!enemy) return { ok: false, error: 'Esa criatura no está en el combate.' };
  const index = encounter.order.findIndex(o => o.kind === 'enemy' && o.uid === uid);
  const itsTurn = index === encounter.turn && encounter.status === 'active';
  const order = encounter.order.filter((_, i) => i !== index);
  let turn = index >= 0 && index < encounter.turn ? encounter.turn - 1 : encounter.turn;
  let round = encounter.round;
  if (turn >= order.length) { turn = 0; round++; }
  let next = {
    ...encounter,
    enemies: encounter.enemies.filter(e => e.uid !== uid),
    order,
    turn,
    round,
    dmControlled: (encounter.dmControlled || []).filter(u => u !== uid),
    map: encounter.map ? removeToken(encounter.map, uid) : encounter.map,
    zones: (encounter.zones || []).filter(z => z.casterUid !== uid)
  };
  let hs = heroes;
  if (!itsTurn) next = keepTurn(encounter, next);
  next = pushLog(next, 'info', `🎭 El DM retira a ${enemy.name} del combate.`);
  ({ encounter: next, heroes: hs } = cleanupSources(next, hs));
  next = checkEnd(next, hs);
  if (next.status === 'active' && itsTurn) ({ encounter: next, heroes: hs } = runTurns({ ...next, move: null, actionUsed: false, bonusUsed: false }, hs, rollDie));
  return { ok: true, encounter: next, ...out(party, hs, currentHeroUid(next)) };
}

/**
 * The DM changes a creature's hit points by hand (+ heals up to its maximum,
 * − hurts: at 0 it falls, with the usual morale checks).
 */
export function adjustEnemyHp(encounter, party, uid, amount, rollDie) {
  const heroes = asList(party);
  const enemy = encounter?.enemies?.find(e => e.uid === uid && e.status === 'active');
  const n = Math.round(Number(amount) || 0);
  if (!enemy) return { ok: false, error: 'Esa criatura ya no está en el combate.' };
  if (!n) return { ok: false, error: 'Escribe cuántos PG.' };
  let next = encounter;
  let hs = heroes;
  if (n > 0) {
    const hp = Math.min(enemy.maxHp, enemy.hp + n);
    next = pushLog(updateEnemy(next, uid, { hp }), 'enemyHeal', `🎭 ${enemy.name} recupera ${hp - enemy.hp} PG.`, { uid });
  } else {
    next = pushLog(next, 'hit', `🎭 ${enemy.name} sufre ${Math.min(enemy.hp, -n)} de daño.`, { uid });
    ({ encounter: next, heroes: hs } = damageEnemy(next, hs, uid, -n, rollDie));
  }
  next = checkEnd(next, hs);
  if (next.status === 'active' && dmTurnUid(encounter) === uid && next.enemies.find(e => e.uid === uid)?.status !== 'active') {
    ({ encounter: next, heroes: hs } = passDmTurn(next, hs, uid, rollDie, { finish: false }));
  }
  return { ok: true, encounter: next, ...out(party, hs, currentHeroUid(next)) };
}

/**
 * The DM ends the fight: 'victory' (the creatures still standing give up and
 * leave: their XP counts), 'fled' (the party withdraws: only the XP of the
 * creatures already overcome) or 'truce' (nobody wins: no XP, no loot; the
 * creatures still standing stay alive, `active`, and leave with the fight; the
 * heroes keep their HP and conditions, see finishFight).
 */
export function endFightByDm(encounter, outcome) {
  if (!encounter || encounter.status !== 'active') return { ok: false, error: 'El combate ya ha terminado.' };
  if (outcome === 'truce') {
    const leave = activeEnemies(encounter).map(e => e.name);
    const away = leave.length ? ` ${listNames(leave)} ${leave.length > 1 ? 'se marchan' : 'se marcha'} en paz.` : '';
    return { ok: true, encounter: pushLog({ ...encounter, status: 'truce', xp: 0, move: null }, 'end', `🎭 El DM da el combate por terminado: tregua. Nadie gana.${away}`) };
  }
  if (outcome === 'victory') {
    const routed = activeEnemies(encounter).map(e => e.name);
    let next = { ...encounter, enemies: encounter.enemies.map(e => (e.status === 'active' ? { ...e, status: 'fled' } : e)), move: null };
    const xp = overcomeXp(next);
    next = pushLog({ ...next, status: 'victory', xp }, 'end', `🎭 El DM da el combate por terminado: ¡victoria!${routed.length ? ` ${routed.join(', ')} ${routed.length > 1 ? 'se retiran' : 'se retira'}.` : ''} +${xp} PX.`);
    return { ok: true, encounter: next };
  }
  const xp = overcomeXp(encounter, false);
  return { ok: true, encounter: pushLog({ ...encounter, status: 'fled', xp, move: null }, 'end', `🎭 El DM da el combate por terminado: el grupo se retira.${xp ? ` +${xp} PX por los enemigos abatidos.` : ''}`) };
}

// ---- Hidden traps on the board

/** The hidden (not sprung) trap on a square, or null. */
export const hiddenTrapOn = (encounter, cell) => (cell ? (encounter?.traps || []).find(t => !t.sprung && t.x === cell.x && t.y === cell.y) || null : null);

/** The hidden trap under any square a creature would fill standing on `cell` (big creatures fill several). */
function trapUnder(encounter, uid, cell) {
  if (!cell || !(encounter.traps || []).some(t => !t.sprung)) return null;
  const size = positionOf(encounter.map, uid)?.size;
  for (const c of footprint(size ? { ...cell, size } : cell)) {
    const trap = hiddenTrapOn(encounter, c);
    if (trap) return trap;
  }
  return null;
}

/**
 * The DM hides a trap on a free square (no obstacle, no creature, no other trap).
 * @returns {{ ok: true, encounter, trap } | { ok: false, error }}
 */
export function placeTrap(encounter, cell, trapData) {
  const trap = normalizeTrap(trapData);
  if (!encounter?.map) return { ok: false, error: 'Este combate no tiene tablero.' };
  if (!trap) return { ok: false, error: 'Elige una trampa.' };
  if (!cell || !inBounds(encounter.map, cell)) return { ok: false, error: 'Esa casilla no está en el tablero.' };
  if (obstacleAt(encounter.map, cell)) return { ok: false, error: 'Ahí hay un obstáculo.' };
  if (tokenAt(encounter.map, cell)) return { ok: false, error: 'Ahí hay una criatura.' };
  if ((encounter.traps || []).some(t => t.x === cell.x && t.y === cell.y)) return { ok: false, error: 'Ahí ya hay una trampa.' };
  const placed = { id: `trap_${cell.x}_${cell.y}_${(encounter.traps || []).length}`, x: cell.x, y: cell.y, trap, sprung: false };
  return { ok: true, trap: placed, encounter: { ...encounter, traps: [...(encounter.traps || []), placed] } };
}

export const removeTrap = (encounter, trapId) => ({ ...encounter, traps: (encounter.traps || []).filter(t => t.id !== trapId) });

/** A trap (or event) hits a creature of the fight (a hero or an enemy): its save, the damage, the condition. */
function trapHits(encounter, heroes, uid, trap, rollDie, intro) {
  const isHero = isHeroUid(heroes, uid);
  const creature = creatureOf(encounter, heroes, uid);
  if (!creature || (!isHero && creature.status !== 'active')) return { encounter, heroes };
  const t = normalizeTrap(trap);
  const result = rollTrap(creature, t, t.save ? saveBonusOf(heroes, creature, uid, t.save) : 0, rollDie);
  const hit = result.amount > 0 || result.conditionApplies;
  let next = pushLog(encounter, hit ? 'trap' : 'miss', `${intro}${creature.name}: ${result.text}.`,
    isHero ? { target: uid, playerDamage: result.amount } : { uid });
  let hs = heroes;
  const standing = () => (isHero ? !isDown(heroOf(hs, uid)) : next.enemies.find(e => e.uid === uid)?.status === 'active');
  ({ encounter: next, heroes: hs } = (isHero ? damageHero : damageEnemy)(next, hs, uid, result.amount, rollDie));
  const spec = result.conditionApplies ? trapConditionSpec(t) : null;
  if (spec && standing()) ({ encounter: next, heroes: hs } = applySpecs(next, hs, uid, [spec], { rollDie }));
  return { encounter: next, heroes: hs };
}

/** A creature steps on a hidden trap: it springs (and stays in sight, spent). */
function springTrap(encounter, heroes, uid, placed, rollDie) {
  const next = { ...encounter, traps: (encounter.traps || []).map(t => (t.id === placed.id ? { ...t, sprung: true } : t)) };
  const who = creatureOf(encounter, heroes, uid)?.name || 'Alguien';
  return trapHits(next, heroes, uid, placed.trap, rollDie, `⚙️ ¡Trampa! ${who} pisa ${placed.trap.name.toLowerCase()}. `);
}

/**
 * The DM springs a trap or an event on heroes of the fight (each with their save).
 * @returns {{ ok: true, encounter, heroes, character } | { ok: false, error }}
 */
export function trapOnHeroes(encounter, party, trapData, uids, rollDie) {
  const trap = normalizeTrap(trapData);
  if (!trap) return { ok: false, error: 'Elige una trampa o un evento.' };
  if (!encounter || encounter.status !== 'active') return { ok: false, error: 'No hay un combate en marcha.' };
  const heroes = asList(party);
  const targets = (uids || []).filter(u => isHeroUid(heroes, u) && !escapedFrom(encounter).includes(u));
  if (!targets.length) return { ok: false, error: 'Elige a quién le pasa.' };
  let next = pushLog(encounter, 'trap', `⚙️ ${trap.name}${trap.text ? `: ${trap.text}` : ''}`);
  let hs = heroes;
  for (const uid of targets) {
    ({ encounter: next, heroes: hs } = trapHits(next, hs, uid, trap, rollDie, ''));
  }
  next = checkEnd(next, hs);
  return { ok: true, encounter: next, ...out(party, hs, currentHeroUid(next)) };
}
