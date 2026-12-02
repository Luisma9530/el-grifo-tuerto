// What can't be done while a fight is open. A fight is open from the moment it
// starts until the player closes it ("Volver a la crónica"): a lost fight still
// has to apply its result (Duncan's rescue: half the HP, half the purse), so
// resting, eating at the tavern, drinking potions from the sheet, casting from
// the sheet, shopping, travelling, changing gear outside the combat view or
// sending the story on are all closed until then. Inside an active fight these
// things are done from the combat view (a potion is a Bonus Action, changing
// gear spends the action) or not at all.
//
// Pure: the encounter of the actor's scene (or null) in, a message in Spanish (or
// null when the action is allowed) out.

/** A fight is going on, or has ended and its result is still on screen. */
export const fightOpen = encounter => Boolean(encounter && typeof encounter === 'object');

/** Actions that wait for the fight to be closed, and what the player is told. */
export const LOCKED_ACTIONS = {
  rest: '🛏️ No se puede descansar en mitad de un combate.',
  drink: '🍺 Maese Duncan no sirve a nadie en mitad de un combate.',
  item: '🧪 En combate, las pociones se beben desde la vista de combate (pestaña «Otras»): es una acción adicional.',
  spell: '✨ En combate, los conjuros se lanzan desde la vista de combate.',
  check: '🎲 En combate se juega desde la vista de combate.',
  attack: '⚔️ En combate se ataca desde la vista de combate.',
  text: '⚔️ En combate se juega por turnos desde la vista de combate.',
  shop: '🛒 Las tiendas no abren en mitad de un combate.',
  travel: '🗺️ No se puede viajar en mitad de un combate: para escapar, usa «Huir» en la vista de combate.',
  equip: 'En combate, cambia de arma desde la vista de combate: gasta tu acción.',
  transfer: 'En mitad de un combate no hay tiempo para repartir el equipo.',
  party: 'En mitad de un combate nadie deja el grupo.'
};

/**
 * Why `kind` can't be done now (null: it can).
 * @param {object | null} encounter  the fight of the actor's scene
 * @param {keyof LOCKED_ACTIONS} kind
 */
export function outOfCombatBlock(encounter, kind) {
  if (!fightOpen(encounter) || !LOCKED_ACTIONS[kind]) return null;
  const closing = encounter.status && encounter.status !== 'active';
  return closing
    ? `${LOCKED_ACTIONS[kind]} El combate ha terminado: ciérralo antes («Volver a la crónica»).`
    : LOCKED_ACTIONS[kind];
}
