// Bestiary helpers: looking up creatures, encounter difficulty and suggested
// encounters for the hero's level and the world being played.

import { MONSTERS } from '../data/monsters';

export { MONSTERS };
export const getMonster = id => MONSTERS.find(m => m.id === id) || null;

/**
 * XP budget of an encounter for one character, by level: [low, moderate, high]
 * (the encounter-building guideline of the 2024 rules).
 */
export const XP_BUDGET = {
  1: [50, 75, 100], 2: [100, 150, 200], 3: [150, 225, 400], 4: [250, 375, 500], 5: [500, 750, 1100],
  6: [600, 1000, 1400], 7: [750, 1300, 1700], 8: [1000, 1700, 2100], 9: [1300, 2000, 2600], 10: [1600, 2300, 3100],
  11: [1900, 2900, 4100], 12: [2200, 3700, 4700], 13: [2600, 4200, 5400], 14: [2900, 4900, 6200], 15: [3300, 5400, 7800],
  16: [3800, 6100, 9800], 17: [4500, 7200, 11700], 18: [5000, 8700, 14200], 19: [5500, 10700, 17200], 20: [6400, 13200, 22000]
};

export const DIFFICULTIES = [
  { id: 'low', name: 'Fácil', index: 0 },
  { id: 'moderate', name: 'Moderado', index: 1 },
  { id: 'high', name: 'Difícil', index: 2 }
];

const soloBudget = level => XP_BUDGET[Math.min(20, Math.max(1, Math.round(Number(level) || 1)))];

/**
 * The XP budget [low, moderate, high] of an encounter: per character, as the SRD
 * says, added up for the whole party. `levels` is one level (a lone hero) or the
 * level of each member: [3, 3, 2].
 */
export function partyBudget(levels) {
  const list = (Array.isArray(levels) ? levels : [levels]).filter(l => l != null);
  const used = list.length ? list : [1];
  return used.map(soloBudget).reduce((sum, b) => sum.map((v, i) => v + b[i]), [0, 0, 0]);
}
const budgetFor = partyBudget;

/**
 * Up to this level (the highest of the party), the fights the Dungeon Master starts
 * (AI or local engine) are at most "moderate", with no bosses, elites or leaders:
 * a level 1 hero has too few hit points for anything harder.
 */
export const LOW_LEVEL_MAX = 2;
export function isLowLevel(levels) {
  const list = (Array.isArray(levels) ? levels : [levels]).map(l => Math.round(Number(l) || 1));
  return Math.max(1, ...list) <= LOW_LEVEL_MAX;
}
/** Bosses and captains: creatures made to lead others. */
export const isBoss = monster => /(Boss|Captain|Chief|Lord|Leader|Warlord|King|Queen)$/.test(monster?.id || '');

/** Total XP of an encounter: [{ monster, count }]. */
export const encounterXp = groups => groups.reduce((sum, g) => sum + (g.monster?.xp || 0) * (g.count || 1), 0);

/** How hard an encounter is for a hero of this level (or a party: the level of each member). */
export function difficultyOf(level, xp) {
  const [low, moderate, high] = budgetFor(level);
  if (xp <= 0) return { id: 'none', name: 'Sin enemigos' };
  if (xp < low * 0.5) return { id: 'trivial', name: 'Trivial' };
  if (xp <= low) return { id: 'low', name: 'Fácil' };
  if (xp <= moderate) return { id: 'moderate', name: 'Moderado' };
  if (xp <= high) return { id: 'high', name: 'Difícil' };
  if (xp <= high * 1.5) return { id: 'deadly', name: 'Mortal' };
  return { id: 'suicidal', name: 'Suicida' };
}

/** Where each preset world's encounters come from. Custom worlds use every creature. */
export const WORLD_TAGS = {
  oakhaven: ['bosque', 'taberna', 'ruinas', 'pantano'],
  'cinder-citadel': ['montaña', 'subterráneo', 'ciudad', 'planos'],
  'neon-2099': ['ciudad', 'taberna', 'subterráneo'],
  'sunken-abyss': ['mar', 'costa', 'ruinas']
};

const formatCr = cr => (cr === 0.125 ? '1/8' : cr === 0.25 ? '1/4' : cr === 0.5 ? '1/2' : String(cr));
export { formatCr };

/**
 * Creatures matching a search, for the manual encounter builder.
 * @param {{ text?: string, maxCr?: number, tags?: string[] }} filters
 */
export function searchMonsters({ text = '', maxCr = Infinity, tags = null } = {}) {
  const query = text.trim().toLowerCase();
  return MONSTERS
    .filter(m => m.cr <= maxCr)
    .filter(m => !query || m.name.toLowerCase().includes(query) || m.type.includes(query))
    .filter(m => !tags || tags.length === 0 || (m.tags || []).some(t => tags.includes(t)))
    .sort((a, b) => a.cr - b.cr || a.name.localeCompare(b.name, 'es'));
}

/**
 * A random encounter for the hero: one kind of creature (sometimes with a
 * stronger one leading them) that fits the XP budget of the difficulty.
 * @returns {{ monster, count }[]}
 */
export function suggestEncounter(level, { difficulty = 'moderate', tags = null, rng = Math.random } = {}) {
  // (`level` may be the level of each member of a party)
  const index = DIFFICULTIES.find(d => d.id === difficulty)?.index ?? 1;
  const budget = budgetFor(level)[index];
  const pool = tags ? MONSTERS.filter(m => (m.tags || []).some(t => tags.includes(t))) : MONSTERS;
  const usable = (pool.length >= 5 ? pool : MONSTERS).filter(m => m.xp > 0 && m.xp <= budget);
  if (usable.length === 0) return [];

  // Prefer creatures that show up in groups of 1 to 6
  const fitting = usable.filter(m => m.xp >= budget / 6);
  const candidates = fitting.length ? fitting : usable;
  const main = candidates[Math.floor(rng() * candidates.length)];
  const count = Math.max(1, Math.min(MAX_PER_GROUP, Math.floor(budget / main.xp)));
  const groups = [{ monster: main, count }];

  // Room left for a single stronger creature of the same kind of place?
  const left = budget - main.xp * count;
  const leaders = usable.filter(m => m.id !== main.id && m.xp <= left && m.xp > main.xp && m.type === main.type);
  if (leaders.length && rng() < 0.5) {
    groups.unshift({ monster: leaders[Math.floor(rng() * leaders.length)], count: 1 });
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Encounters started by the Dungeon Master (AI or local engine)
// ---------------------------------------------------------------------------

export const MAX_CANDIDATES = 14;
export const MAX_PER_GROUP = 6;
const NAME_MAX = 40;
const TRAIT_MAX = 90;

/**
 * A short list of creatures that suit the hero's level and the world, sent to
 * the Dungeon Master so it can start fights with real stat blocks (kept short
 * to save tokens). Also returns the XP budgets used to size the fight.
 * `level`: the hero's level, or the level of each member of the party.
 * @returns {{ creatures: {id, name, cr, xp, type}[], budget: { low, moderate, high } }}
 */
export function encounterCandidates(level, { tags = null, rng = Math.random } = {}) {
  const [low, moderate, budgetHigh] = budgetFor(level);
  // At low level, "hard" is "moderate" and there are no bosses
  const lowLevel = isLowLevel(level);
  const high = lowLevel ? moderate : budgetHigh;
  const inWorld = tags ? MONSTERS.filter(m => (m.tags || []).some(t => tags.includes(t))) : MONSTERS;
  const pool = (inWorld.length >= 6 ? inWorld : MONSTERS).filter(m => m.xp > 0 && m.xp <= high && m.xp >= low / 8 && !(lowLevel && isBoss(m)));
  // Spread the picks over the whole CR range instead of only the weakest
  const sorted = [...pool].sort((a, b) => a.cr - b.cr || rng() - 0.5);
  const step = Math.max(1, sorted.length / MAX_CANDIDATES);
  const picks = [];
  for (let i = 0; i < sorted.length && picks.length < MAX_CANDIDATES; i += step) picks.push(sorted[Math.floor(i)]);
  return {
    creatures: [...new Set(picks)].map(m => ({ id: m.id, name: m.name, cr: m.cr, xp: m.xp, type: m.type })),
    budget: { low, moderate, high },
    partySize: Array.isArray(level) ? level.length : 1,
    ...(lowLevel ? { lowLevel: true } : {})
  };
}

/** A tougher, named version of a creature: more HP, +1 to hit, more XP. */
export function eliteVersion(monster) {
  return {
    ...monster,
    hp: Math.round(monster.hp * 1.5),
    xp: Math.round(monster.xp * 1.5),
    actions: monster.actions.map(a => (a.kind === 'save' ? { ...a, dc: a.dc + 1 } : { ...a, bonus: a.bonus + 1 }))
  };
}

const cleanText = (value, max) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '');

/**
 * Turn the Dungeon Master's request ({ enemigos: [{ id, cantidad, nombre?, rasgo?, elite? }] })
 * into encounter groups. Unknown creatures are dropped; counts are clamped and the
 * total is trimmed to a "deadly" budget for the hero (or the whole party, when
 * `level` is the level of each member). Named creatures come alone.
 * @returns {{ monster, count, name?, trait?, elite? }[]} (empty if nothing usable)
 */
export function resolveCombatRequest(request, level) {
  const list = Array.isArray(request?.enemigos) ? request.enemigos : [];
  const lowLevel = isLowLevel(level);
  const cap = lowLevel ? budgetFor(level)[1] : budgetFor(level)[2] * 1.5;
  const groups = [];
  list.slice(0, 4).forEach(entry => {
    const asked = getMonster(entry?.id);
    // At low level a boss becomes one of its own (a goblin boss, a goblin warrior)
    const base = lowLevel && isBoss(asked) ? underlingOf(asked, cap) : asked;
    if (!base) return;
    const name = cleanText(entry.nombre, NAME_MAX);
    const elite = entry.elite === true && !lowLevel;
    const monster = elite ? eliteVersion(base) : base;
    const count = name ? 1 : Math.max(1, Math.min(MAX_PER_GROUP, Math.round(Number(entry.cantidad) || 1)));
    groups.push({ monster, count, ...(name ? { name } : {}), ...(cleanText(entry.rasgo, TRAIT_MAX) ? { trait: cleanText(entry.rasgo, TRAIT_MAX) } : {}), ...(elite ? { elite } : {}) });
  });
  // At low level nobody leads: the creatures stronger than the weakest kind are left out
  if (lowLevel && groups.length > 1) {
    const weakest = Math.min(...groups.map(g => g.monster.cr));
    for (let i = groups.length - 1; i >= 0; i--) if (groups[i].monster.cr > weakest) groups.splice(i, 1);
  }
  // Too much for the party: remove creatures from the biggest groups first, keep at least one
  const total = () => encounterXp(groups);
  while (total() > cap && groups.reduce((n, g) => n + g.count, 0) > 1) {
    const biggest = groups.reduce((best, g) => (g.count > 1 && (!best || g.monster.xp * g.count > best.monster.xp * best.count) ? g : best), null);
    if (biggest) biggest.count -= 1;
    else groups.splice(groups.findIndex(g => g === groups.reduce((a, b) => (a.monster.xp >= b.monster.xp ? a : b))), 1);
  }
  return groups;
}

/** The strongest creature of the same kind as a boss (not a boss) within the XP cap. */
function underlingOf(boss, cap) {
  const kin = MONSTERS.filter(m => m.type === boss.type && !isBoss(m) && m.xp > 0 && m.xp <= Math.min(cap, boss.xp));
  return kin.sort((a, b) => b.xp - a.xp || a.id.localeCompare(b.id))[0] || null;
}
