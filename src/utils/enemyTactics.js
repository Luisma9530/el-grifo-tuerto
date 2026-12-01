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
// Movement: the game has no map or positions, so "moving" is an intent:
//   - Role (enemyRole): 'caster' (has spells in data/monsterSpells.js), 'ranged'
//     (its ranged attack is about as good as its melee one: shootsFromAfar) or 'melee'.
//   - A creature that shoots from afar uses its ranged attack instead of closing
//     in, unless its target is prone (ranged attacks against a prone creature
//     have Disadvantage) and it has a melee attack.
//   - A creature a hero engaged in melee (engagedWith) steps back before it
//     shoots or casts an area or control spell (logged).
//   - Melee creatures "surround" a hero by ganging up on the same target (cunning
//     minds); there is no flanking bonus, only the focus.
//
// Spells (planSpells): uses per fight from data/monsterSpells.js (`spellUses` on
// the enemy, filled lazily so older saves work). Heal an ally (or itself) at half
// HP or less — as a Bonus Action when the spell allows it; an area spell when two
// or more heroes would be caught and it is worth more than its attacks; a control
// spell on the most dangerous hero that isn't already held. Otherwise it attacks.
//
// Morale (canPanic): undead and constructs never flee or surrender, nor do
// `fearless` creatures. The checks themselves (half HP, a quarter HP, the leader
// or half the group falling) are rolled in encounter.js.

import { monsterSpells } from '../data/monsterSpells';
import { parseDice } from './spellcasting';
import { hasCondition, isIncapacitated, conditionsOf } from './conditions';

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
export function scoreTargets(encounter, heroes, enemy, candidates) {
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
export function pickTarget(encounter, heroes, enemy, candidates, rollDie = null) {
  if (!candidates.length) return null;
  const scored = scoreTargets(encounter, heroes, enemy, candidates);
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
export function preferredRangedAttack(enemy, hero, usable) {
  if (!shootsFromAfar(enemy)) return null;
  const ranged = usable.filter(a => a.kind === 'ranged');
  if (!ranged.length) return null;
  if (hasCondition(hero, 'derribado') && usable.some(a => a.kind === 'melee')) return null;
  return ranged.reduce((b, a) => (attackAverage(a) > attackAverage(b) ? a : b));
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

  // Area: two or more heroes caught, and it is worth more than its attacks
  const areas = ready.filter(s => s.kind === 'area')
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
