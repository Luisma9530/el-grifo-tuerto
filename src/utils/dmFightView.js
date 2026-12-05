// The fight as the players of a human DM see it (phase 3 of the human DM, see
// dmCombat.js): the creatures without their hit points (only how hurt they
// look), no hidden traps (a sprung one stays in sight, without its numbers) and
// nothing about which creatures the DM plays. snapshot.js sends this; the DM's
// own screen keeps the whole fight. No imports: the players' screen loads it
// without the combat engine.

/** How hurt a creature looks (instead of its hit points). */
export function healthLabel(enemy) {
  const ratio = Math.max(0, Number(enemy?.hp) || 0) / Math.max(1, Number(enemy?.maxHp) || 1);
  if (ratio >= 1) return 'Ileso';
  if (ratio > 0.5) return 'Herido';
  if (ratio > 0.25) return 'Malherido';
  return 'A punto de caer';
}

/**
 * The fight as the players of a human DM see it: no hit points of the creatures
 * (their look instead), no hidden traps, nothing about who plays each creature.
 */
export function publicFight(fight) {
  if (!fight || typeof fight !== 'object' || !Array.isArray(fight.enemies)) return fight;
  const { dmControlled: _dm, ...rest } = fight;
  return {
    ...rest,
    enemies: fight.enemies.map(e => ({ ...e, hp: null, maxHp: null, health: e.status === 'active' ? healthLabel(e) : null })),
    traps: (fight.traps || []).filter(t => t.sprung).map(t => ({ id: t.id, x: t.x, y: t.y, sprung: true, trap: { name: t.trap?.name || 'Trampa' } })),
    // A creature's heal line tells its hit points: the players read it without them
    log: (fight.log || []).map(e => (e.kind === 'enemyHeal' ? { ...e, text: String(e.text).replace(/\s*\(\d+\/\d+\)/, '') } : e))
  };
}

/**
 * A fight with its hidden traps out of sight (a sprung one stays): what the
 * players of any fight see. With Duncan, the traps of a custom board
 * (customBoard.js) are hidden like those of a human DM.
 */
export function withoutHiddenTraps(fight) {
  if (!fight || typeof fight !== 'object' || !(fight.traps || []).some(t => !t?.sprung)) return fight;
  return { ...fight, traps: fight.traps.filter(t => t?.sprung) };
}
