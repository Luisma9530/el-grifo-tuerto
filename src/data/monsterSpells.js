// Spells that spellcasting monsters use in combat, resolved by the game.
//
// This file includes material from the System Reference Document 5.2.1
// ("SRD 5.2.1") by Wizards of the Coast LLC, available at
// https://www.dndbeyond.com/srd, licensed under the Creative Commons
// Attribution 4.0 International License.
//
// The stat blocks in monsters.js only say "Lanzamiento de Conjuros"; the spells
// that matter in a fight are listed here by hand, keyed by monster id. 2024 stat
// blocks use uses per day instead of spell slots: `uses` is how many times the
// creature can cast it in one fight (a fight is its whole day). Only the spells
// that change a fight are listed (no Light, Mage Hand...), and the numbers are a
// simplification of the SRD ones (upcast versions already folded in).
//
//   dc: the creature's spell save DC
//   spells[]: { id, name, kind, uses, ... }
//     kind 'heal':    heals an ally (or itself) `dice` hit points
//                     bonus: true = a Bonus Action (it still attacks this turn)
//     kind 'area':    every hero hit (up to `maxTargets`) makes a `save`; `damage`
//                     of `type`, half on a success when `half`
//     kind 'control': one hero makes a `save` or gets the conditions of `onFail`
//                     (durations as in monsterConditions.js; `{ save: true }`
//                     means it repeats the save at the end of each of its turns)
// Spell ids and names follow data/spells.js.

const repeat = { save: true, maxRounds: 10 };

export const MONSTER_SPELLS = {
  priestAcolyte: {
    dc: 12,
    spells: [
      { id: 'cureWounds', name: 'Curar Heridas', kind: 'heal', dice: '2d8+2', uses: 1, bonus: true }
    ]
  },
  priest: {
    dc: 13,
    spells: [
      { id: 'healingWord', name: 'Palabra de Curación', kind: 'heal', dice: '2d4+3', uses: 3, bonus: true },
      { id: 'spiritGuardians', name: 'Espíritus Guardianes', kind: 'area', save: 'sab', damage: '3d8', type: 'radiante', half: true, maxTargets: 4, uses: 1 }
    ]
  },
  cultistFanatic: {
    dc: 12,
    spells: [
      { id: 'holdPerson', name: 'Inmovilizar Persona', kind: 'control', save: 'sab', uses: 1, onFail: [{ id: 'paralizado', duration: repeat }] },
      { id: 'command', name: 'Orden', kind: 'control', save: 'sab', uses: 1, onFail: [{ id: 'derribado' }, { id: 'incapacitado', duration: 'endOfTargetNextTurn' }] }
    ]
  },
  mage: {
    dc: 14,
    spells: [
      { id: 'fireball', name: 'Bola de Fuego', kind: 'area', save: 'des', damage: '9d6', type: 'fuego', half: true, maxTargets: 4, uses: 2 },
      { id: 'coneOfCold', name: 'Cono de Frío', kind: 'area', save: 'con', damage: '8d8', type: 'frío', half: true, maxTargets: 3, uses: 1 }
    ]
  },
  archmage: {
    dc: 17,
    spells: [
      { id: 'lightningBolt', name: 'Rayo Relampagueante', kind: 'area', save: 'des', damage: '12d6', type: 'relámpago', half: true, maxTargets: 3, uses: 2 },
      { id: 'coneOfCold', name: 'Cono de Frío', kind: 'area', save: 'con', damage: '12d8', type: 'frío', half: true, maxTargets: 3, uses: 1 }
    ]
  },
  lich: {
    dc: 20,
    spells: [
      { id: 'holdMonster', name: 'Inmovilizar Monstruo', kind: 'control', save: 'sab', uses: 1, onFail: [{ id: 'paralizado', duration: repeat }] },
      { id: 'fireball', name: 'Bola de Fuego', kind: 'area', save: 'des', damage: '10d6', type: 'fuego', half: true, maxTargets: 4, uses: 2 }
    ]
  },
  deva: {
    dc: 17,
    spells: [
      { id: 'healingTouch', name: 'Toque Sanador', kind: 'heal', dice: '4d8+2', uses: 3 }
    ]
  }
};

/** The spells of a monster ({ dc, spells }) or null if it casts none in a fight. */
export const monsterSpells = monsterId => MONSTER_SPELLS[monsterId] || null;
