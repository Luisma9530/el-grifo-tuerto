// Enemy tactics: how a creature chooses whom to attack, how it "moves", when it
// casts its spells and when its nerve breaks. Local, deterministic rules (no AI,
// no dice): encounter.js asks these functions and then rolls what they decide.
//
// Mind (from the creature's type and Intelligence, see enemyMind):
//   'bestial' (beasts, oozes, plants, Int 3 or less): goes for the hero who is
//       closest — the one fighting it in melee (`engagedBy`), the one who hurt
//       it last, then the front line (heroes without spellcasting).
//   'brutal' (Int 4-7): goes for the most wounded hero to finish them off, and
//       for whoever hurt it.
//   'cunning' (Int 8+): weighs threat and weakness — a hero concentrating on a
//       spell, a spellcaster, low hit points, low AC, a hero it can drop this
//       turn — and melee creatures gang up on the hero their allies already fight.
//   A creature keeps its target unless another hero is clearly better
//   (STICKY_MARGIN), so it doesn't zigzag every turn. When several heroes tie
//   for the best score, a die picks one of them (the only die of this file).
//
// Movement on the battle map (battlemap.js; planEnemyMove, rolled by encounter.js):
//   - Role (enemyRole): 'caster' (has spells in data/monsterSpells.js), 'ranged'
//     (its ranged attack is about as good as its melee one: shootsFromAfar) or 'melee'.
//     The movement style (movementStyle) follows its attacks: 'ranged' creatures
//     (and casters whose attacks are ranged, like the Mage) keep their distance;
//     the rest (the Priest with its mace too) close in. Area and control spells
//     reach across the board, so casting doesn't make anyone step back.
//   - 'approach': it walks to a square from which it reaches its target, the one
//     that flanks it with an ally if it can, and avoiding opportunity attacks. A
//     target out of reach this turn makes it run (Dash) towards it, or shoot if
//     it has a ranged attack.
//   - 'keepAway': it stays (or gets) within the normal range of its shot, out of
//     the heroes' reach, as far from them as it can: an archer engaged in melee
//     steps back (taking the opportunity attacks it must) and then shoots
//     without the Disadvantage of a hostile at its side. If it can't get free and
//     has a melee attack, it uses that instead of shooting at Disadvantage.
//   - Targets (scoreTargets with `geo`): bestial minds go for the hero closest on
//     the board; melee creatures prefer a hero they can reach this turn (and the
//     nearer the better); ranged ones mind the distance a little.
//   - Phase 2: it avoids ending its move in, or walking through, a lasting zone
//     that would hurt it when another way does (`danger`), a shooter looks for a square where
//     obstacles give it cover from its target (and never one where the target
//     has total cover), and big creatures and difficult terrain are handled by
//     movementOptions (battlemap.js).
//   Without a map (older fights): a creature that shoots from afar uses its ranged
//   attack unless its target is prone and it has a melee attack, and one engaged
//   in melee by a hero (engagedWith) "steps back" before it shoots (only logged).
//   Cunning melee creatures still gang up on the hero their allies already fight.
//
// Spells (planSpells): uses per fight from data/monsterSpells.js (`spellUses` on
// the enemy, filled lazily so older saves work). Heal an ally (or itself) at half
// HP or less — as a Bonus Action when the spell allows it; an area spell when two
// or more heroes would be caught and it is worth more than its attacks; a control
// spell on the most dangerous hero that isn't already held. Otherwise it attacks.
// On the battle map an area spell is aimed (battleAreas.bestAreaAim) where it
// catches the most heroes, each ally caught counting AREA_ALLY_COST heroes
// against it, and never where it catches more than one ally per two heroes
// (it doesn't mind its allies with Spirit Guardians, which spares them).
//
// Morale (canPanic): undead and constructs never flee or surrender, nor do
// `fearless` creatures. The checks themselves (half HP, a quarter HP, the leader
// or half the group falling) are rolled in encounter.js.

import { monsterSpells } from '../data/monsterSpells';
import { parseDice } from './spellcasting';
import { hasCondition, isIncapacitated, conditionsOf } from './conditions';
import { positionOf, distance, movementOptions, distanceField, coverBetween, flankingAlly, footprint, cellKey } from './battlemap';
import { spellArea, bestAreaAim } from './battleAreas';

const heroId = hero => hero?.id || 'player';
const hpOf = c => Math.max(0, Number(c?.hp) || 0);
const maxHpOf = c => Math.max(1, Number(c?.maxHp) || 1);
const hpFraction = c => hpOf(c) / maxHpOf(c);

const average = notation => {
  const parsed = parseDice(notation);
  return parsed ? (parsed.count * (parsed.sides + 1)) / 2 + parsed.bonus : 0;
};
const attackAverage = a => average(a?.damage) + average(a?.extra);

/** Creature types that never panic. */
export const MINDLESS_TYPES = ['muerto viviente', 'constructo'];
const INSTINCT_TYPES = ['bestia', 'cieno', 'planta'];

/** How much better another hero must score to make a creature switch target. */
export const STICKY_MARGIN = 15;
/** A healer acts when an ally is at this fraction of its hit points or less. */
export const HEAL_AT = 0.5;

/** 'bestial' | 'brutal' | 'cunning' (see the top of the file). */
export function enemyMind(enemy) {
  const int = Number(enemy?.stats?.int);
  if (INSTINCT_TYPES.includes(enemy?.type) || (Number.isFinite(int) && int <= 3)) return 'bestial';
  if (Number.isFinite(int) && int <= 7) return 'brutal';
  return 'cunning';
}

/** Undead, constructs and fearless creatures never flee nor surrender. */
export const canPanic = enemy => !enemy?.fearless && !MINDLESS_TYPES.includes(enemy?.type);

/** The attacks of a creature by kind, and what a whole turn of them is worth. */
function attackProfile(enemy) {
  const actions = enemy?.actions || [];
  const melee = actions.filter(a => a.kind === 'melee');
  const ranged = actions.filter(a => a.kind === 'ranged');
  const best = list => list.reduce((b, a) => (attackAverage(a) > attackAverage(b) ? a : b), list[0] || null);
  const multi = (enemy?.multiattack || []).map(id => actions.find(a => a.id === id)).filter(Boolean);
  const multiOf = kind => multi.filter(a => a.kind === kind).reduce((s, a) => s + attackAverage(a), 0);
  return {
    bestMelee: best(melee),
    bestRanged: best(ranged),
    meleeTurn: Math.max(multiOf('melee'), attackAverage(best(melee))),
    rangedTurn: Math.max(multiOf('ranged'), attackAverage(best(ranged)))
  };
}

/** Expected damage of one turn of attacks if they all hit. */
export function turnDamage(enemy) {
  const p = attackProfile(enemy);
  return Math.max(p.meleeTurn, p.rangedTurn);
}

/** Its ranged attacks are about as good as its melee ones: it fights from a distance. */
export function shootsFromAfar(enemy) {
  const p = attackProfile(enemy);
  return Boolean(p.bestRanged) && p.rangedTurn >= p.meleeTurn * 0.75;
}

/** 'caster' | 'ranged' | 'melee' (see the top of the file). */
export function enemyRole(enemy) {
  if (monsterSpells(enemy?.monsterId)) return 'caster';
  return shootsFromAfar(enemy) ? 'ranged' : 'melee';
}

const isCaster = hero => Boolean(hero?.spellcasting && (hero.spellcasting.known || []).length);
const concentrating = (encounter, uid) => Boolean(encounter?.concentrations?.[uid]);

/** How dangerous a hero looks to a thinking creature (control spells, cunning minds). */
export function heroThreat(encounter, hero) {
  const uid = heroId(hero);
  return (concentrating(encounter, uid) ? 30 : 0)
    + (isCaster(hero) ? 15 : 0)
    + 2 * (Number(hero?.level) || 1)
    + Math.min(20, hpOf(hero) / 5);
}

/** Other active enemies that already go for this hero (and can act). */
const alliesOn = (encounter, enemy, uid) => (encounter?.enemies || [])
  .filter(e => e.uid !== enemy.uid && e.status === 'active' && e.targetUid === uid && !isIncapacitated(e)).length;

/**
 * Score of each candidate hero for this creature (higher = preferred), with the
 * main reason, for the log.
 * @returns {{ uid, score, reason }[]} in party order
 */
export function scoreTargets(encounter, heroes, enemy, candidates, geo = null) {
  const scored = scoreWithoutMap(encounter, heroes, enemy, candidates);
  if (!geo) return scored;
  const mind = enemyMind(enemy);
  return scored.map(s => {
    const steps = geo.steps?.[s.uid] ?? Infinity;
    const far = geo.distance?.[s.uid] ?? 0;
    let { score, reason } = s;
    if (mind === 'bestial') {
      // The closest one on the board, not the one that engaged it
      const engaged = enemy.engagedBy === s.uid ? 60 : 0;
      score = score - engaged + Math.max(0, 60 - 10 * Math.min(steps, 6));
      if (enemy.targetUid !== s.uid) reason = 'closest';
    }
    if (geo.style === 'ranged') score -= 0.5 * far;
    else {
      score -= 1.5 * Math.min(steps, 20);
      if (steps > geo.speed) score -= UNREACHABLE;
    }
    return { ...s, score, reason };
  });
}

/** What a hero out of reach this turn costs a melee creature (it prefers one it can hit now). */
export const UNREACHABLE = 40;

function scoreWithoutMap(encounter, heroes, enemy, candidates) {
  const mind = enemyMind(enemy);
  const role = enemyRole(enemy);
  const damage = turnDamage(enemy);
  return candidates.map(uid => {
    const hero = heroes.find(h => heroId(h) === uid);
    const wounded = 1 - hpFraction(hero);
    const lowAc = Math.max(0, 18 - (Number(hero?.ac) || 10));
    const revenge = enemy.targetUid === uid;
    const engaged = enemy.engagedBy === uid;
    let score = 0;
    let reason = null;
    if (mind === 'bestial') {
      score = (engaged ? 60 : 0) + (revenge ? 40 : 0) + (isCaster(hero) ? 0 : 20) + wounded * 10;
      if (!engaged && !revenge) reason = 'closest';
    } else if (mind === 'brutal') {
      score = wounded * 60 + (revenge ? 20 : 0) + lowAc - hpOf(hero) / 10;
      if (wounded >= 0.5) reason = 'wounded';
    } else {
      const killable = hpOf(hero) <= damage * 0.6;
      const gang = role === 'melee' ? alliesOn(encounter, enemy, uid) : 0;
      score = (concentrating(encounter, uid) ? 30 : 0) + (isCaster(hero) ? 20 : 0) + wounded * 40
        + 2 * lowAc + (killable ? 25 : 0) + (revenge ? 10 : 0) + 8 * gang;
      reason = concentrating(encounter, uid) ? 'concentrating'
        : killable ? 'killable'
          : isCaster(hero) ? 'caster'
            : gang ? 'surround'
              : wounded >= 0.5 ? 'wounded' : null;
    }
    return { uid, score, reason };
  });
}

/** Scores closer than this count as a tie. */
const TIE = 1e-6;

/**
 * The hero this creature goes for among `candidates` (uids it can attack), and
 * why. Keeps its current target unless another is clearly better; among heroes
 * tied for the best score, `rollDie` picks one (without it, the first in party order).
 * @param {(sides: number) => number} [rollDie]
 * @returns {{ uid, reason, switched: boolean } | null}
 */
export function pickTarget(encounter, heroes, enemy, candidates, rollDie = null, geo = null) {
  if (!candidates.length) return null;
  const scored = scoreTargets(encounter, heroes, enemy, candidates, geo);
  const top = Math.max(...scored.map(s => s.score));
  const current = scored.find(s => s.uid === enemy.targetUid);
  // It keeps its target unless another is clearly better (no die for that)
  if (current && top - current.score < STICKY_MARGIN) return { uid: current.uid, reason: null, switched: false };
  const tied = scored.filter(s => top - s.score < TIE);
  const best = tied.length > 1 && rollDie
    ? tied[Math.min(tied.length, Math.max(1, rollDie(tied.length))) - 1]
    : tied[0];
  return { uid: best.uid, reason: best.reason, switched: Boolean(enemy.targetUid) || candidates.length > 1 };
}

/** Log text for a new target (null when there is nothing worth saying). */
export function describeTarget(enemyName, heroName, reason) {
  const texts = {
    closest: `${enemyName} se lanza contra quien tiene más cerca: ${heroName}.`,
    wounded: `${enemyName} huele la sangre y va a por ${heroName}, que está malherido.`,
    concentrating: `${enemyName} se fija en ${heroName}, que mantiene un conjuro, y va a romperle la concentración.`,
    killable: `${enemyName} ve a ${heroName} tambaleándose y va a rematarlo.`,
    caster: `${enemyName} busca a ${heroName}, el que lanza conjuros.`,
    surround: `${enemyName} rodea a ${heroName} junto a sus compañeros.`
  };
  return texts[reason] || null;
}

/**
 * The hero who engaged this creature in melee and still holds it there (null if
 * none, or if it is grappled and can't step back). encounter.js makes it step
 * back when it is going to shoot or cast a spell this turn.
 */
export function engagedWith(enemy, heroes) {
  if (!enemy?.engagedBy) return null;
  const hero = heroes.find(h => heroId(h) === enemy.engagedBy);
  if (!hero || hpOf(hero) <= 0) return null;
  if (hasCondition(enemy, 'agarrado') || hasCondition(enemy, 'apresado')) return null;
  return hero;
}

/**
 * The attack a ranged creature uses against this hero instead of its usual
 * choice (null: let the usual choice stand). It shoots unless the hero is prone
 * and it has a melee attack.
 */
export function preferredRangedAttack(enemy, hero, usable, { hostileAtSide = false } = {}) {
  if (!shootsFromAfar(enemy)) return null;
  const ranged = usable.filter(a => a.kind === 'ranged');
  if (!ranged.length) return null;
  const melee = usable.some(a => a.kind === 'melee');
  if (hasCondition(hero, 'derribado') && melee) return null;
  // On the map, a hostile at its side would give its shots Disadvantage: it hits instead
  if (hostileAtSide && melee) return null;
  return ranged.reduce((b, a) => (attackAverage(a) > attackAverage(b) ? a : b));
}

/** How a creature moves on the battle map: 'ranged' keeps its distance, 'melee' closes in. */
export const movementStyle = enemy => (shootsFromAfar(enemy) ? 'ranged' : 'melee');

/** Its best melee attack (opportunity attacks), or null. */
export function bestMeleeAction(enemy) {
  const melee = (enemy?.actions || []).filter(a => a.kind === 'melee');
  return melee.length ? melee.reduce((b, a) => (attackAverage(a) > attackAverage(b) ? a : b)) : null;
}

/** What an opportunity attack costs in a move plan (so it avoids them when it can). */
export const PROVOKE_COST = 40;
const FLANK_BONUS = 25;
/** Ending its move in a zone that would hurt it. */
export const DANGER_COST = 30;
/** A shooter's own cover from its target (half / three-quarters), and the target's cover from it. */
const OWN_COVER = { half: 5, threeQuarters: 9 };
const TARGET_COVER = { half: 3, threeQuarters: 6 };
/** An ally caught in its own area counts this many heroes against it. */
export const AREA_ALLY_COST = 1.5;

/**
 * Where a creature moves this turn on the battle map (see the top of the file).
 * @param map  the battle map
 * @param {{ uid, targetUid, want: 'approach'|'keepAway', speed, reach, shot?: { normal, long } | null,
 *           threats: { uid, cell, reach }[], canAct: (uid) => boolean, danger?: Set<string> }} o
 *   danger: squares of lasting zones that would hurt it (cell keys)
 *   reach: squares it must be within to attack in melee (or use its abilities)
 *   shot: the range of its ranged attack (keepAway: required; approach: lets it shoot when it can't reach)
 * @returns {{ path: {x,y}[] | null, to, targetUid, reason: 'stay'|'approach'|'flank'|'dash'|'stepBack'|'reposition'|'closer',
 *             dash: boolean, shoot: boolean, provokes: string[] }}
 *   dash: it runs and has no action left; shoot: it can't reach and shoots instead
 */
export function planEnemyMove(map, { uid, targetUid, want, speed, reach = 1, shot = null, threats = [], canAct = () => true, danger = null }) {
  const here = positionOf(map, uid);
  const target = positionOf(map, targetUid);
  const stay = { path: null, to: here, targetUid, reason: 'stay', dash: false, shoot: false, provokes: [] };
  if (!here || !target) return stay;
  const passable = u => !canAct(u);
  const options = [...movementOptions(map, uid, { steps: speed, threats, canPass: passable }).values()];
  const result = (o, reason, extra = {}) => (o.steps ? { path: o.path, to: o.cell, targetUid, reason, dash: false, shoot: false, provokes: o.provokes, ...extra } : { ...stay, ...extra });
  const heroes = Object.entries(map.tokens).filter(([u, t]) => t.side !== map.tokens[uid]?.side && canAct(u)).map(([, t]) => t);
  const flanks = cell => Boolean(flankingAlly(map, uid, targetUid, canAct, cell));
  const inDanger = cell => footprint(cell).some(c => danger.has(cellKey(c)));
  // Ending in a zone hurts; walking through one hurts too (it enters it), a little less to weigh
  const risky = o => (!danger || !danger.size ? 0 : inDanger(o.cell) ? DANGER_COST : (o.path || []).slice(1).some(inDanger) ? DANGER_COST * 0.7 : 0);

  if (want === 'keepAway' && shot) {
    const scoreOf = o => {
      const d = distance(o.cell, target);
      if (d > shot.long) return -Infinity;
      // It must see its target; cover from it is a bonus
      const theirs = coverBetween(map, o.cell, target);
      if (theirs === 'total') return -Infinity;
      const mine = coverBetween(map, target, o.cell);
      const nearest = Math.min(...heroes.map(h => distance(o.cell, h)));
      return (nearest <= 1 ? -60 : 0) + (d <= shot.normal ? 30 : 0) - PROVOKE_COST * o.provokes.length
        + 2 * Math.min(4, nearest - 1) + (o.steps === 0 ? 3 : 0) - 0.2 * o.steps
        + (OWN_COVER[mine] || 0) - (TARGET_COVER[theirs] || 0) - risky(o);
    };
    const best = options.map(o => ({ o, s: scoreOf(o) })).sort((a, b) => b.s - a.s)[0];
    if (best && best.s > -Infinity) {
      const wasClose = heroes.some(h => distance(here, h) <= 1);
      return result(best.o, wasClose && heroes.every(h => distance(best.o.cell, h) > 1) ? 'stepBack' : 'reposition');
    }
    // Out of range from everywhere: it closes in until it can shoot
    return closer(map, uid, options, target, shot.long, result, 'closer');
  }

  // Approach: a square from which it reaches the target
  const inReach = options.filter(o => distance(o.cell, target) <= reach);
  if (inReach.length) {
    const scoreOf = o => -PROVOKE_COST * o.provokes.length + (flanks(o.cell) ? FLANK_BONUS : 0) - 0.5 * o.steps + (o.steps === 0 ? 2 : 0) - risky(o);
    const best = inReach.map(o => ({ o, s: scoreOf(o) })).sort((a, b) => b.s - a.s)[0].o;
    return result(best, flanks(best.cell) && best.steps ? 'flank' : 'approach');
  }
  // Too far: shoot if it can, otherwise run (Dash: twice the movement, no attack)
  if (shot && options.some(o => distance(o.cell, target) <= shot.long)) {
    const near = closer(map, uid, options, target, reach, result, 'closer');
    const canShootFrom = near.to && distance(near.to, target) <= shot.long;
    return canShootFrom ? { ...near, shoot: true } : { ...stay, shoot: true };
  }
  const running = [...movementOptions(map, uid, { steps: speed * 2, threats, canPass: passable }).values()];
  const plan = closer(map, uid, running, target, reach, result, 'dash');
  return plan.path ? { ...plan, dash: true } : plan;
}

/** The option that leaves it closest (walking) to being within `within` squares of the target. */
function closer(map, uid, options, target, within, result, reason) {
  const field = distanceField(map, c => distance(c, target) <= within, { size: map.tokens[uid]?.size || 1 });
  const far = o => field.at(o.cell);
  const best = [...options].sort((a, b) => far(a) - far(b) || a.provokes.length - b.provokes.length || a.steps - b.steps)[0];
  return best ? result(best, reason) : result({ steps: 0 }, reason);
}

/** Log line for a creature's move (null when there is nothing worth saying). */
export function describeMove(name, plan, stopped, targetName) {
  const to = targetName ? ` hacia ${targetName}` : '';
  const texts = {
    approach: `${name} avanza${to}.`,
    flank: `${name} rodea${targetName ? ` a ${targetName}` : ''} para flanquearlo con un compañero.`,
    dash: `${name} corre${to}: no le queda acción para atacar.`,
    stepBack: `${name} se aparta del cuerpo a cuerpo para atacar desde lejos.`,
    reposition: `${name} busca una posición mejor desde la que disparar.`,
    closer: `${name} se acerca${to}.`
  };
  const text = texts[plan.reason];
  if (!text) return null;
  return stopped ? text.replace(/\.$/, ', pero no puede seguir.') : text;
}

/**
 * Where a creature aims an area spell on the map (see the top of the file):
 * { aim, uids, heroes, score } or null when no square catches two heroes.
 */
export function aimArea(encounter, enemy, spell, candidates) {
  const area = spellArea(spell.id);
  const map = encounter?.map;
  if (!area || !map) return null;
  const heroSet = new Set(candidates);
  const enemies = new Set((encounter.enemies || []).filter(e => e.status === 'active').map(e => e.uid));
  const spared = area.spares === 'allies';
  let caught = 0;
  const best = bestAreaAim(map, area, enemy.uid, uids => {
    const heroes = uids.filter(u => heroSet.has(u)).length;
    const allies = spared ? 0 : uids.filter(u => enemies.has(u)).length;
    if (heroes < 2 || allies * 2 > heroes) return -Infinity;
    return heroes - AREA_ALLY_COST * allies;
  });
  if (best) caught = best.uids.filter(u => heroSet.has(u)).length;
  return best ? { aim: best.aim, uids: best.uids, heroes: caught, score: best.score } : null;
}

/** Uses left of each spell of a creature (`spellUses`, or the full count). */
export function spellUsesLeft(enemy, spell) {
  const left = enemy?.spellUses?.[spell.id];
  return Number.isFinite(left) ? left : spell.uses;
}

const healTarget = (encounter, enemy) => (encounter?.enemies || [])
  .filter(e => e.status === 'active' && hpOf(e) > 0 && hpFraction(e) <= HEAL_AT)
  .sort((a, b) => hpFraction(a) - hpFraction(b) || (a.uid === enemy.uid ? -1 : 0))[0] || null;

/**
 * What a spellcasting creature casts this turn.
 * @param {object} encounter
 * @param {object[]} heroes
 * @param {object} enemy
 * @param {string[]} candidates  heroes it can target
 * @returns {{ bonus: { spell, dc, targetUid } | null, action: { spell, dc, targetUids } | null }}
 */
export function planSpells(encounter, heroes, enemy, candidates) {
  const book = monsterSpells(enemy?.monsterId);
  const plan = { bonus: null, action: null };
  if (!book) return plan;
  const ready = book.spells.filter(s => spellUsesLeft(enemy, s) > 0);
  const wounded = healTarget(encounter, enemy);

  // Healing: as a Bonus Action if it can, otherwise it is the action of the turn
  const bonusHeal = ready.find(s => s.kind === 'heal' && s.bonus);
  const actionHeal = ready.find(s => s.kind === 'heal' && !s.bonus);
  if (wounded && bonusHeal) plan.bonus = { spell: bonusHeal, dc: book.dc, targetUid: wounded.uid };
  else if (wounded && actionHeal) return { ...plan, action: { spell: actionHeal, dc: book.dc, targetUids: [wounded.uid] } };

  if (!candidates.length) return plan;
  const ranked = scoreTargets(encounter, heroes, enemy, candidates).sort((a, b) => b.score - a.score);
  const attackValue = turnDamage(enemy) * 0.6;

  // Area on the battle map: aimed where it catches the most heroes and few allies
  const me = encounter?.map && positionOf(encounter.map, enemy.uid);
  if (me) {
    const aimed = ready.filter(s => s.kind === 'area' && spellArea(s.id))
      .map(s => ({ spell: s, best: aimArea(encounter, enemy, s, candidates) }))
      .filter(o => o.best && average(o.spell.damage) * o.best.heroes * 0.75 >= attackValue)
      .sort((a, b) => average(b.spell.damage) * b.best.score - average(a.spell.damage) * a.best.score);
    if (aimed.length) {
      const { spell, best } = aimed[0];
      return { ...plan, action: { spell, dc: book.dc, targetUids: best.uids.filter(u => candidates.includes(u)), aim: best.aim } };
    }
  }
  // Area: two or more heroes caught, and it is worth more than its attacks
  const areas = ready.filter(s => s.kind === 'area' && !(me && spellArea(s.id)))
    .map(s => ({ spell: s, caught: Math.min(candidates.length, s.maxTargets || candidates.length) }))
    .filter(o => o.caught >= 2 && average(o.spell.damage) * o.caught * 0.75 >= attackValue)
    .sort((a, b) => average(b.spell.damage) * b.caught - average(a.spell.damage) * a.caught);
  if (areas.length) {
    const { spell, caught } = areas[0];
    return { ...plan, action: { spell, dc: book.dc, targetUids: ranked.slice(0, caught).map(s => s.uid) } };
  }

  // Control: the most dangerous hero that isn't held or down yet
  const control = ready.find(s => s.kind === 'control');
  if (control) {
    const held = id => (control.onFail || []).every(spec => hasCondition(heroes.find(h => heroId(h) === id), spec.id));
    const pick = candidates
      .map(uid => heroes.find(h => heroId(h) === uid))
      .filter(h => !held(heroId(h)) && !isIncapacitated(h))
      .sort((a, b) => heroThreat(encounter, b) - heroThreat(encounter, a))[0];
    const alreadyHolding = heroes.some(h => conditionsOf(h).some(c => c.sourceUid === enemy.uid && c.id === 'paralizado'));
    if (pick && !alreadyHolding) return { ...plan, action: { spell: control, dc: book.dc, targetUids: [heroId(pick)] } };
  }
  return plan;
}
