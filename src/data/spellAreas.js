// Areas and ranges of spells on the battle map (heroes' and monsters' spells,
// by spell id). utils/battleAreas.js turns them into squares.
//
// This file includes material from the System Reference Document 5.2.1
// ("SRD 5.2.1") by Wizards of the Coast LLC, available at
// https://www.dndbeyond.com/srd, licensed under the Creative Commons
// Attribution 4.0 International License.
//
// SPELL_AREAS[id] = { shape, size, range?, persist?, spares? }
//   shape  'sphere'    a radius of `size` metres around a point within `range`
//                      (cylinders are drawn as spheres: the board is flat)
//          'cube'      a cube of `size` metres a side: on a point within `range`,
//                      or coming out of the caster when there is no range
//          'cone'      `size` metres long, from the caster, as wide as it is long
//          'line'      `size` metres long and 1,5 m wide, from the caster
//          'emanation' `size` metres around the caster (not the caster)
//   persist  the area stays while the caster concentrates (1 minute at most):
//            a creature that ends its turn inside makes the save again
//   spares   'allies': the caster's side is not affected (Spirit Guardians)
// Every creature in the area is affected, allies included (and the caster, if
// a sphere or a cube on a point covers it), unless obstacles give it total
// cover from the point the area comes from.
//
// SPELL_RANGES[id]: range in metres of single-target spells shorter than the
// default (DEFAULT_SPELL_RANGE_M, longer than the board); touch spells are in
// spellConditions.js (TOUCH_SPELLS).
// IGNORES_COVER: spells whose target gets no benefit from half or three-quarters cover.
// TOUCH_HEALS: healing spells of range touch (the caster has to be next to the ally),
// and spells of touch that end conditions (Lesser Restoration...).

export const SPELL_AREAS = {
  acidSplash: { shape: 'sphere', size: 1.5, range: 18 },
  burningHands: { shape: 'cone', size: 4.5 },
  colorSpray: { shape: 'cone', size: 4.5 },
  sleep: { shape: 'sphere', size: 1.5, range: 18 },
  thunderwave: { shape: 'cube', size: 4.5 },
  entangle: { shape: 'cube', size: 6, range: 27 },
  faerieFire: { shape: 'cube', size: 6, range: 18 },
  grease: { shape: 'cube', size: 3, range: 18 },
  shatter: { shape: 'sphere', size: 3, range: 18 },
  web: { shape: 'cube', size: 6, range: 18 },
  moonbeam: { shape: 'sphere', size: 1.5, range: 36, persist: true },
  callLightning: { shape: 'sphere', size: 1.5, range: 36 },
  fear: { shape: 'cone', size: 9 },
  fireball: { shape: 'sphere', size: 6, range: 45 },
  hypnoticPattern: { shape: 'cube', size: 9, range: 36 },
  lightningBolt: { shape: 'line', size: 30 },
  sleetStorm: { shape: 'sphere', size: 6, range: 45 },
  spiritGuardians: { shape: 'emanation', size: 4.5, persist: true, spares: 'allies' },
  blackTentacles: { shape: 'cube', size: 6, range: 27, persist: true },
  iceStorm: { shape: 'sphere', size: 6, range: 90 },
  vitriolicSphere: { shape: 'sphere', size: 6, range: 45 },
  cloudkill: { shape: 'sphere', size: 6, range: 36, persist: true },
  coneOfCold: { shape: 'cone', size: 18 },
  flameStrike: { shape: 'sphere', size: 3, range: 18 },
  insectPlague: { shape: 'sphere', size: 6, range: 90, persist: true },
  circleOfDeath: { shape: 'sphere', size: 18, range: 45 },
  freezingSphere: { shape: 'sphere', size: 18, range: 90 },
  sunbeam: { shape: 'line', size: 18 },
  delayedBlastFireball: { shape: 'sphere', size: 6, range: 45 },
  prismaticSpray: { shape: 'cone', size: 18 },
  incendiaryCloud: { shape: 'sphere', size: 6, range: 45, persist: true },
  sunburst: { shape: 'sphere', size: 18, range: 45 },
  meteorSwarm: { shape: 'sphere', size: 12, range: 1600 }
};

export const DEFAULT_SPELL_RANGE_M = 18;
export const SPELL_RANGES = { poisonSpray: 9 };
export const IGNORES_COVER = ['sacredFlame'];
/** Healing spells with a range of touch: on the board the caster must stand next to the ally. */
export const TOUCH_HEALS = ['cureWounds', 'regenerate', 'lesserRestoration', 'greaterRestoration', 'powerWordHeal'];

/** Names of the shapes, for the player. */
export const SHAPE_NAMES = { sphere: 'esfera', cube: 'cubo', cone: 'cono', line: 'línea', emanation: 'emanación' };
