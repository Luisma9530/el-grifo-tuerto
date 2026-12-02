import { describe, it, expect } from 'vitest';
import {
  createEncounter, playerAction, isPlayerTurn, currentHeroUid, dmTurnUid, dmEnemyChoices, dmEnemyAction, setDmControl,
  addReinforcements, removeEnemy, adjustEnemyHp, endFightByDm, placeTrap, trapOnHeroes, runEnemyTurns
} from './encounter';
import {
  draftFight, unplacedEnemies, placeInDraft, autoPlace, startDraft, toggleDraftControl, springTrapOutside, moveEnemyByDm
} from './dmCombat';
import { buildSections } from '../online/snapshot';
import { publicFight, healthLabel } from './dmFightView';
import { normalizeTrap, searchTraps, saveCustomEvent, cleanDamage, describeTrap, removeCustomEvent } from './traps';
import { buildCharacter, emptyDraft, sanitizeDraft } from './characterBuilder';
import { getMonster } from './bestiary';
import { positionOf } from './battlemap';
import { hasCondition } from './conditions';
import { normalizeDmTable } from './dmTable';

const dice = (...values) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
};

const fighter = (name, id, patch = {}) => ({
  ...buildCharacter(sanitizeDraft({
    ...emptyDraft(), classId: 'fighter', backgroundId: 'soldier', speciesId: 'orc',
    baseScores: { fue: 15, des: 14, con: 13, int: 8, sab: 10, car: 12 },
    bonus: { mode: 'twoOne', plus2: 'fue', plus1: 'con' },
    classSkills: ['acrobatics', 'survival'], name, languages: ['Enano', 'Élfico']
  }), { id }),
  ...patch
});

const m = id => getMonster(id);
const texts = enc => enc.log.map(e => e.text).join('\n');

/** A fight on a hand-made open 12×12 board; `turn`: whose turn it is. */
function onBoard(groups, heroes, tokens, { turn = null, dm = [] } = {}) {
  const enc = createEncounter(groups, heroes, () => 10, { battlefield: { terrain: 'open', seed: 1 } });
  const heroIds = heroes.map(h => h.id);
  const map = {
    v: 2, size: 12, terrain: 'open', obstacles: [], difficult: [],
    tokens: Object.fromEntries(Object.entries(tokens).map(([uid, [x, y]]) => [uid, { x, y, side: heroIds.includes(uid) ? 'hero' : 'enemy' }]))
  };
  const index = turn ? enc.order.findIndex(o => o.uid === turn) : enc.turn;
  return { ...enc, map, turn: index, log: [], dmControlled: dm };
}

describe('creatures the DM plays', () => {
  it('the turns stop at its turn; the players wait; the DM moves it, attacks and ends the turn', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('goblinWarrior') }], [hero], { a: [5, 8], 'goblinWarrior-1': [5, 2] }, { turn: 'a', dm: ['goblinWarrior-1'] });
    const ended = playerAction(enc, [hero], { type: 'endTurn' }, dice(10));
    expect(ended.ok).toBe(true);
    let fight = ended.encounter;
    expect(dmTurnUid(fight)).toBe('goblinWarrior-1');
    expect(isPlayerTurn(fight)).toBe(false);
    expect(texts(fight)).toContain('lo juega el DM');
    expect(playerAction(fight, ended.heroes, { type: 'endTurn' }, dice(10)).ok).toBe(false);

    const choices = dmEnemyChoices(fight, ended.heroes);
    expect(choices.left).toBe(6);
    expect(choices.inReach.a).not.toContain('scimitar');
    expect(choices.inReach.a).toContain('shortbow');
    // Too far for the scimitar: refused; it walks next to the hero and strikes
    expect(dmEnemyAction(fight, ended.heroes, { type: 'attack', actionId: 'scimitar', targetUid: 'a' }, dice(10)).ok).toBe(false);
    let res = dmEnemyAction(fight, ended.heroes, { type: 'move', to: { x: 5, y: 7 } }, dice(10));
    expect(res.ok).toBe(true);
    expect(positionOf(res.encounter.map, 'goblinWarrior-1')).toEqual({ x: 5, y: 7 });
    res = dmEnemyAction(res.encounter, res.heroes, { type: 'attack', actionId: 'scimitar', targetUid: 'a' }, dice(19, 4));
    expect(res.ok).toBe(true);
    expect(res.heroes[0].hp).toBeLessThan(hero.hp);
    expect(res.encounter.actionUsed).toBe(true);
    // One action per turn
    expect(dmEnemyAction(res.encounter, res.heroes, { type: 'attack', actionId: 'scimitar', targetUid: 'a' }, dice(19, 4)).ok).toBe(false);
    res = dmEnemyAction(res.encounter, res.heroes, { type: 'endTurn' }, dice(10));
    fight = res.encounter;
    expect(dmTurnUid(fight)).toBe(null);
    expect(currentHeroUid(fight)).toBe('a');
  });

  it('given back to the AI on its own untouched turn, the AI plays it at once', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('goblinWarrior') }], [hero], { a: [5, 8], 'goblinWarrior-1': [5, 7] }, { turn: 'a', dm: ['goblinWarrior-1'] });
    const ended = playerAction(enc, [hero], { type: 'endTurn' }, dice(10));
    const back = setDmControl(ended.encounter, ended.heroes, 'goblinWarrior-1', false, dice(15, 3));
    expect(back.ok).toBe(true);
    expect(back.encounter.dmControlled).toEqual([]);
    expect(texts(back.encounter)).toContain('vuelve a actuar por su cuenta');
    expect(dmTurnUid(back.encounter)).toBe(null);
  });

  it('taking a creature makes the turns wait for it from its next turn', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('goblinWarrior') }], [hero], { a: [5, 8], 'goblinWarrior-1': [5, 2] }, { turn: 'a' });
    const taken = setDmControl(enc, [hero], 'goblinWarrior-1', true, dice(10));
    expect(taken.encounter.dmControlled).toEqual(['goblinWarrior-1']);
    const ended = playerAction(taken.encounter, [hero], { type: 'endTurn' }, dice(10));
    expect(dmTurnUid(ended.encounter)).toBe('goblinWarrior-1');
  });

  it('Multiattack plays each of its attacks', () => {
    const hero = fighter('Brega', 'a', { hp: 200, maxHp: 200 });
    const enc = onBoard([{ monster: m('goblinBoss') }], [hero], { a: [5, 8], 'goblinBoss-1': [5, 7] }, { turn: 'a', dm: ['goblinBoss-1'] });
    const ended = playerAction(enc, [hero], { type: 'endTurn' }, dice(10));
    const choices = dmEnemyChoices(ended.encounter, ended.heroes);
    expect(choices.actions[0].id).toBe('multi');
    const res = dmEnemyAction(ended.encounter, ended.heroes, { type: 'attack', actionId: 'multi', targetUid: 'a' }, dice(19, 4));
    expect(res.ok).toBe(true);
    expect(res.encounter.log.filter(e => ['enemyHit', 'enemyCrit', 'enemyMiss'].includes(e.kind)).length).toBe(2);
  });
});

describe('the DM changes the fight', () => {
  it('reinforcements: new uids and names, their initiative in the order, the turn stays with whoever had it', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('goblinWarrior'), count: 2 }], [hero], { a: [5, 10], 'goblinWarrior-1': [3, 1], 'goblinWarrior-2': [6, 1] }, { turn: 'a' });
    const res = addReinforcements(enc, [{ monster: m('goblinWarrior'), count: 2 }], dice(20), { placements: { 0: { x: 0, y: 5 } } });
    expect(res.ok).toBe(true);
    expect(res.added.map(e => e.uid)).toEqual(['goblinWarrior-3', 'goblinWarrior-4']);
    expect(res.added.map(e => e.name)).toEqual(['Guerrero Goblin 3', 'Guerrero Goblin 4']);
    expect(res.encounter.order[res.encounter.turn].uid).toBe('a');
    expect(res.encounter.order.length).toBe(5);
    expect(positionOf(res.encounter.map, 'goblinWarrior-3')).toEqual({ x: 0, y: 5 });
    expect(positionOf(res.encounter.map, 'goblinWarrior-4')).toBeTruthy();
    expect(texts(res.encounter)).toContain('¡Llegan refuerzos!');
  });

  it('reinforcements or a creature taken out before the turn in progress keep that turn going', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('goblinWarrior'), count: 2 }], [hero], { a: [5, 10], 'goblinWarrior-1': [3, 1], 'goblinWarrior-2': [6, 1] }, { turn: 'a', dm: ['goblinWarrior-2'] });
    // The DM's creature has its turn (after the hero's)
    const ended = playerAction(enc, [hero], { type: 'endTurn' }, dice(1));
    const waiting = ended.encounter.order.findIndex(o => o.uid === 'goblinWarrior-1') < ended.encounter.turn ? ended.encounter : null;
    const fight = waiting || ended.encounter;
    expect(dmTurnUid(fight)).toBe('goblinWarrior-2');
    const more = addReinforcements(fight, [{ monster: m('wolf') }], dice(20));
    expect(more.encounter.order[0].uid).toBe('wolf-3');
    expect(dmTurnUid(more.encounter)).toBe('goblinWarrior-2');
    const gone = removeEnemy(more.encounter, ended.heroes, 'wolf-3', dice(10));
    expect(dmTurnUid(gone.encounter)).toBe('goblinWarrior-2');
    // A hero's turn keeps its movement too
    const moved = playerAction(enc, [hero], { type: 'move', to: { x: 5, y: 8 } }, dice(10));
    const plus = addReinforcements(moved.encounter, [{ monster: m('wolf') }], dice(20));
    const again = playerAction(plus.encounter, moved.heroes, { type: 'move', to: { x: 5, y: 2 } }, dice(10));
    expect(again.ok).toBe(false);
  });

  it('a creature the DM plays never checks its morale: the DM decides', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('goblinWarrior') }, { monster: m('goblinWarrior') }], [hero], { a: [5, 10], 'goblinWarrior-1': [3, 1], 'goblinWarrior-2': [6, 1] }, { turn: 'a', dm: ['goblinWarrior-1'] });
    const hurt = adjustEnemyHp(enc, [hero], 'goblinWarrior-1', -8, dice(1));
    expect(hurt.encounter.enemies[0].status).toBe('active');
    expect(texts(hurt.encounter)).not.toContain('moral');
  });

  it('taking the last creature out ends the fight without its XP; hurting one by hand can drop it', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('goblinWarrior'), count: 2 }], [hero], { a: [5, 10], 'goblinWarrior-1': [3, 1], 'goblinWarrior-2': [6, 1] }, { turn: 'a' });
    const hurt = adjustEnemyHp(enc, [hero], 'goblinWarrior-1', -50, dice(10));
    expect(hurt.encounter.enemies.find(e => e.uid === 'goblinWarrior-1').status).toBe('dead');
    const removed = removeEnemy(hurt.encounter, hurt.heroes, 'goblinWarrior-2', dice(10));
    expect(removed.encounter.enemies.map(e => e.uid)).toEqual(['goblinWarrior-1']);
    expect(removed.encounter.status).toBe('victory');
    expect(removed.encounter.xp).toBe(50);
    const healed = adjustEnemyHp(enc, [hero], 'goblinWarrior-1', 5, dice(10));
    expect(healed.encounter.enemies[0].hp).toBe(10);
  });

  it('the DM ends a fight: a victory counts the ones that leave, a withdrawal only the overcome', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('goblinWarrior'), count: 2 }], [hero], { a: [5, 10], 'goblinWarrior-1': [3, 1], 'goblinWarrior-2': [6, 1] }, { turn: 'a' });
    const win = endFightByDm(enc, 'victory');
    expect(win.encounter.status).toBe('victory');
    expect(win.encounter.xp).toBe(100);
    const away = endFightByDm(enc, 'fled');
    expect(away.encounter.status).toBe('fled');
    expect(away.encounter.xp).toBe(0);
  });
});

describe('hidden traps on the board', () => {
  const pit = { name: 'Foso oculto', save: 'des', dc: 30, damage: '2d6', damageType: 'contundente', condition: 'derribado' };

  it('a hero who walks over one stops on it and suffers it; it stays in sight, spent', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('goblinWarrior') }], [hero], { a: [5, 10], 'goblinWarrior-1': [5, 1] }, { turn: 'a' });
    const placed = placeTrap(enc, { x: 5, y: 8 }, pit);
    expect(placed.ok).toBe(true);
    expect(placeTrap(placed.encounter, { x: 5, y: 8 }, pit).ok).toBe(false);
    expect(placeTrap(placed.encounter, { x: 5, y: 10 }, pit).ok).toBe(false);
    const res = playerAction(placed.encounter, [hero], { type: 'move', to: { x: 5, y: 6 } }, dice(5));
    expect(res.ok).toBe(true);
    expect(positionOf(res.encounter.map, 'a')).toEqual({ x: 5, y: 8 });
    expect(texts(res.encounter)).toContain('¡Trampa! Brega pisa foso oculto');
    expect(res.heroes[0].hp).toBe(hero.hp - 10);
    expect(hasCondition(res.heroes[0], 'derribado')).toBe(true);
    expect(res.encounter.traps[0].sprung).toBe(true);
  });

  it('the players see no hidden trap and no hit points of the creatures', () => {
    const hero = fighter('Brega', 'a');
    const enc = onBoard([{ monster: m('goblinWarrior') }], [hero], { a: [5, 10], 'goblinWarrior-1': [5, 1] }, { turn: 'a', dm: ['goblinWarrior-1'] });
    let fight = placeTrap(enc, { x: 5, y: 8 }, pit).encounter;
    fight = placeTrap(fight, { x: 2, y: 2 }, pit).encounter;
    fight = { ...fight, traps: fight.traps.map((t, i) => (i === 1 ? { ...t, sprung: true } : t)) };
    fight = adjustEnemyHp(fight, [hero], 'goblinWarrior-1', -3, dice(10)).encounter;
    const seen = publicFight(fight);
    expect(seen.traps).toHaveLength(1);
    expect(seen.traps[0]).toMatchObject({ x: 2, y: 2, sprung: true });
    expect(seen.traps[0].trap.dc).toBeUndefined();
    expect(seen.enemies[0].hp).toBeNull();
    expect(seen.enemies[0].health).toBe('Herido');
    expect(seen.dmControlled).toBeUndefined();
    expect(JSON.stringify(seen)).not.toContain('"dc":30');
  });

  it('the room sends the players the fight without secrets only with a human DM', () => {
    const hero = fighter('Brega', 'a');
    const enc = placeTrap(onBoard([{ monster: m('goblinWarrior') }], [hero], { a: [5, 10], 'goblinWarrior-1': [5, 1] }, { turn: 'a' }), { x: 5, y: 8 }, pit).encounter;
    const dm = buildSections({ humanDm: true, encounter: enc, encounters: { g1: enc } });
    expect(dm.encounter.traps).toEqual([]);
    expect(dm.encounter.enemies[0].hp).toBeNull();
    expect(dm.encounters.g1.traps).toEqual([]);
    expect(buildSections({ encounter: enc }).encounter.enemies[0].hp).toBe(10);
  });

  it('the DM moves a creature elsewhere without spending its movement, only to a free square', () => {
    const hero = fighter('Brega', 'a');
    const enc = placeTrap(onBoard([{ monster: m('goblinWarrior') }], [hero], { a: [5, 10], 'goblinWarrior-1': [5, 1] }, { turn: 'a' }), { x: 5, y: 8 }, pit).encounter;
    expect(moveEnemyByDm(enc, 'goblinWarrior-1', { x: 5, y: 10 }).ok).toBe(false);
    expect(moveEnemyByDm(enc, 'goblinWarrior-1', { x: 5, y: 8 }).ok).toBe(false);
    const res = moveEnemyByDm(enc, 'goblinWarrior-1', { x: 0, y: 6 });
    expect(res.ok).toBe(true);
    expect(positionOf(res.encounter.map, 'goblinWarrior-1')).toEqual({ x: 0, y: 6 });
  });

  it('an event sprung in the middle of a fight hits the heroes chosen', () => {
    const a = fighter('Brega', 'a');
    const b = fighter('Nala', 'b');
    const enc = onBoard([{ monster: m('goblinWarrior') }], [a, b], { a: [5, 10], b: [6, 10], 'goblinWarrior-1': [5, 1] }, { turn: 'a' });
    const res = trapOnHeroes(enc, [a, b], { name: 'Derrumbe', save: 'des', dc: 30, damage: '1d6' }, ['b'], dice(3));
    expect(res.ok).toBe(true);
    expect(res.heroes.find(h => h.id === 'a').hp).toBe(a.hp);
    expect(res.heroes.find(h => h.id === 'b').hp).toBe(b.hp - 3);
  });
});

describe('setting up a fight', () => {
  it('the creatures start off the board; the DM places them on free squares or lets the game do it', () => {
    const hero = fighter('Brega', 'a');
    let draft = draftFight([{ monster: m('goblinWarrior'), count: 2 }], [hero], { terrain: 'open', seed: 3 }, () => 10);
    expect(unplacedEnemies(draft).map(e => e.uid)).toEqual(['goblinWarrior-1', 'goblinWarrior-2']);
    const heroAt = positionOf(draft.map, 'a');
    expect(placeInDraft(draft, 'goblinWarrior-1', heroAt).ok).toBe(false);
    const free = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }].find(c => placeInDraft(draft, 'goblinWarrior-1', c).ok);
    draft = placeInDraft(draft, 'goblinWarrior-1', free).draft;
    expect(positionOf(draft.map, 'goblinWarrior-1')).toEqual(free);
    draft = autoPlace(draft);
    expect(unplacedEnemies(draft)).toEqual([]);
    expect(positionOf(draft.map, 'goblinWarrior-1')).toEqual(free);
    draft = toggleDraftControl(draft, 'goblinWarrior-2');
    expect(draft.dmControlled).toEqual(['goblinWarrior-2']);
    const started = startDraft(draft, [hero], () => 10);
    expect(started.encounter.status).toBe('active');
    expect(texts(started.encounter)).toContain('preparado el DM');
  });

  it('a creature the DM plays that wins the initiative waits for the DM at the start', () => {
    const hero = fighter('Brega', 'a');
    const draft = toggleDraftControl(draftFight([{ monster: m('goblinWarrior') }], [hero], { terrain: 'open', seed: 3 }, dice(20, 1)), 'goblinWarrior-1');
    const started = startDraft(draft, [hero], () => 10);
    expect(started.encounter.order[0].uid).toBe('goblinWarrior-1');
    expect(dmTurnUid(started.encounter)).toBe('goblinWarrior-1');
    // (runEnemyTurns again changes nothing while it waits)
    expect(dmTurnUid(runEnemyTurns(started.encounter, started.heroes, () => 10).encounter)).toBe('goblinWarrior-1');
  });
});

describe('traps out of a fight', () => {
  it('each target rolls; the damage and lasting conditions go to the party; at 0 HP, unconscious', () => {
    const a = fighter('Brega', 'a');
    const b = fighter('Nala', 'b', { hp: 2 });
    const party = { members: [a, b], activeId: 'a', gold: 10 };
    const gas = { name: 'Gas venenoso', save: 'con', dc: 30, damage: '1d6', damageType: 'veneno', condition: 'envenenado' };
    const res = springTrapOutside(party, gas, ['a', 'b'], dice(4));
    expect(res.ok).toBe(true);
    const sheetA = res.party.members.find(h => h.id === 'a');
    expect(sheetA.hp).toBe(a.hp - 4);
    expect(hasCondition(sheetA, 'envenenado')).toBe(true);
    const sheetB = res.party.members.find(h => h.id === 'b');
    expect(sheetB.hp).toBe(0);
    expect(hasCondition(sheetB, 'inconsciente')).toBe(true);
    expect(res.text).toContain('Gas venenoso');
    expect(res.text).toContain('cae inconsciente');
    expect(springTrapOutside(party, gas, [], dice(4)).ok).toBe(false);
  });

  it('a passed save with half damage takes half', () => {
    const a = fighter('Brega', 'a');
    const party = { members: [a], activeId: 'a', gold: 0 };
    const res = springTrapOutside(party, { name: 'Runa', save: 'des', dc: 5, damage: '2d6', half: true }, ['a'], dice(15, 5, 5));
    expect(res.party.members[0].hp).toBe(a.hp - 5);
    expect(res.text).toContain('la supera');
  });
});

describe('the trap catalog and the campaign events', () => {
  it('cleans traps and finds them by name without accents, custom ones first', () => {
    expect(cleanDamage('2D6 ')).toBe('2d6');
    expect(cleanDamage('99d6')).toBe('');
    expect(cleanDamage('nada')).toBe('');
    const t = normalizeTrap({ name: '  Trampa  ', save: 'xxx', dc: 99, damage: '1d8', half: true, condition: 'volando' });
    expect(t).toMatchObject({ name: 'Trampa', save: null, dc: 30, damage: '1d8', half: false, condition: null });
    expect(normalizeTrap({ name: '' })).toBeNull();
    expect(searchTraps('acido').map(x => x.id)).toContain('acidSpray');
    let table = normalizeDmTable({ enabled: true });
    const saved = saveCustomEvent(table, { name: 'Ácido del techo', text: 'Gotea ácido', damage: '1d4', damageType: 'ácido' });
    expect(saved.ok).toBe(true);
    table = normalizeDmTable(saved.table);
    expect(table.events).toHaveLength(1);
    expect(searchTraps('acido', table.events)[0].name).toBe('Ácido del techo');
    expect(describeTrap(saved.event)).toContain('1d4 ácido');
    expect(saveCustomEvent(table, { name: 'Vacío' }).ok).toBe(false);
    expect(removeCustomEvent(table, saved.event.id).events).toEqual([]);
  });

  it('how hurt a creature looks', () => {
    expect(healthLabel({ hp: 10, maxHp: 10 })).toBe('Ileso');
    expect(healthLabel({ hp: 6, maxHp: 10 })).toBe('Herido');
    expect(healthLabel({ hp: 3, maxHp: 10 })).toBe('Malherido');
    expect(healthLabel({ hp: 1, maxHp: 10 })).toBe('A punto de caer');
  });
});
