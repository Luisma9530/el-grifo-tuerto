import { describe, it, expect } from 'vitest';
import {
  normalizeCustomBoard, boardFromDraft, paintCell, clearTerrain, resizeDraft, boardProblem, describeCustomBoard,
  BRUSHES, ERASE, normalizeCampaignBoards, addCampaignBoard, removeCampaignBoard, campaignBoardById, MAX_CAMPAIGN_BOARDS
} from './customBoard';
import { draftFight, placeInDraft, placeholderHeroes, startDraft } from './dmCombat';
import { draftFromBoard } from './dmPrepLaunch';
import { placeTrap } from './encounter';
import { getMonster } from './bestiary';
import { positionOf, obstacleAt, difficultAt, OBSTACLES, DIFFICULT } from './battlemap';
import { migrateCampaign } from './campaignStorage';

const ten = () => 10;
const GOBLIN = getMonster('goblinWarrior').name;
const pit = { kind: 'trap', name: 'Foso oculto', text: 'El suelo cede.', save: 'des', dc: 13, damage: '2d6', damageType: 'contundente', half: false, condition: 'derribado' };
const heroes = placeholderHeroes(4, 3);
const emptyDraft = (size = 12) => clearTerrain(draftFight([], heroes, { terrain: 'dungeon', seed: 3, size }, ten));

describe('the board editor', () => {
  it('offers every obstacle and difficult terrain of the rules, and nothing else', () => {
    const ids = BRUSHES.map(b => b.id);
    Object.keys(OBSTACLES).forEach(k => expect(ids).toContain(`obstacle:${k}`));
    Object.keys(DIFFICULT).forEach(k => expect(ids).toContain(`difficult:${k}`));
    expect(ids).toHaveLength(Object.keys(OBSTACLES).length + Object.keys(DIFFICULT).length + 1);
  });

  it('paints one thing per square, clears with the same brush or the eraser', () => {
    let draft = emptyDraft();
    draft = paintCell(draft, { x: 3, y: 3 }, 'obstacle:wall').draft;
    expect(obstacleAt(draft.map, { x: 3, y: 3 }).kind).toBe('wall');
    draft = paintCell(draft, { x: 3, y: 3 }, 'difficult:mud').draft;
    expect(obstacleAt(draft.map, { x: 3, y: 3 })).toBeNull();
    expect(difficultAt(draft.map, { x: 3, y: 3 }).kind).toBe('mud');
    draft = paintCell(draft, { x: 3, y: 3 }, 'difficult:mud').draft;
    expect(difficultAt(draft.map, { x: 3, y: 3 })).toBeNull();
    draft = paintCell(draft, { x: 4, y: 4 }, 'obstacle:table').draft;
    draft = paintCell(draft, { x: 4, y: 4 }, ERASE).draft;
    expect(obstacleAt(draft.map, { x: 4, y: 4 })).toBeNull();
    expect(paintCell(draft, { x: 40, y: 4 }, 'obstacle:wall').ok).toBe(false);
    expect(paintCell(draft, { x: 1, y: 1 }, 'obstacle:lava').ok).toBe(false);
  });

  it('a stroke paints without toggling, and starting on the same thing it erases', async () => {
    const { strokeBrush } = await import('./customBoard');
    let draft = emptyDraft();
    draft = paintCell(draft, { x: 3, y: 3 }, 'obstacle:wall').draft;
    const same = paintCell(draft, { x: 3, y: 3 }, 'obstacle:wall', { toggle: false });
    expect(same.draft).toBe(draft);
    expect(strokeBrush(draft, { x: 3, y: 3 }, 'obstacle:wall')).toBe(ERASE);
    expect(strokeBrush(draft, { x: 4, y: 3 }, 'obstacle:wall')).toBe('obstacle:wall');
    expect(strokeBrush(draft, { x: 3, y: 3 }, 'difficult:mud')).toBe('difficult:mud');
  });

  it('never puts an obstacle on a creature or a hidden trap; a hero moves to another free square', () => {
    let draft = clearTerrain(draftFight([{ monster: getMonster('goblinWarrior'), count: 1 }], heroes, { terrain: 'open', seed: 1 }, ten));
    draft = placeInDraft(draft, draft.enemies[0].uid, { x: 5, y: 1 }).draft;
    const onGoblin = paintCell(draft, { x: 5, y: 1 }, 'obstacle:rock');
    expect(onGoblin.ok).toBe(false);
    expect(onGoblin.error).toMatch(/Goblin/);
    draft = placeTrap(draft, { x: 7, y: 1 }, pit).encounter;
    expect(paintCell(draft, { x: 7, y: 1 }, 'obstacle:rock').ok).toBe(false);
    // Difficult terrain may go under them
    expect(paintCell(draft, { x: 5, y: 1 }, 'difficult:mud').ok).toBe(true);
    const hero = Object.keys(draft.map.tokens).find(u => draft.map.tokens[u].side === 'hero');
    const at = positionOf(draft.map, hero);
    const painted = paintCell(draft, at, 'obstacle:pillar');
    expect(painted.ok).toBe(true);
    expect(obstacleAt(painted.draft.map, at).kind).toBe('pillar');
    expect(positionOf(painted.draft.map, hero)).not.toEqual(at);
    expect(Object.values(painted.draft.map.tokens).filter(t => t.side === 'hero')).toHaveLength(4);
  });

  it('a board where somebody is walled in cannot be saved', () => {
    let draft = clearTerrain(draftFight([{ monster: getMonster('goblinWarrior'), count: 1 }], heroes, { terrain: 'open', seed: 1 }, ten));
    draft = placeInDraft(draft, draft.enemies[0].uid, { x: 0, y: 0 }).draft;
    expect(boardProblem(draft)).toBeNull();
    draft = paintCell(draft, { x: 1, y: 0 }, 'obstacle:wall').draft;
    draft = paintCell(draft, { x: 0, y: 1 }, 'obstacle:wall').draft;
    // (no squeezing diagonally between two obstacles: walled in)
    expect(boardProblem(draft)).toMatch(/encerrado/);
    draft = paintCell(draft, { x: 0, y: 1 }, ERASE).draft;
    expect(boardProblem(draft)).toBeNull();
  });

  it('resizes: what falls outside is dropped, the heroes stay at the bottom', () => {
    let draft = clearTerrain(draftFight([{ monster: getMonster('goblinWarrior'), count: 2 }], heroes, { terrain: 'open', seed: 1 }, ten));
    draft = placeInDraft(draft, draft.enemies[0].uid, { x: 1, y: 1 }).draft;
    draft = placeInDraft(draft, draft.enemies[1].uid, { x: 10, y: 1 }).draft;
    draft = paintCell(draft, { x: 11, y: 5 }, 'obstacle:wall').draft;
    draft = paintCell(draft, { x: 2, y: 5 }, 'obstacle:wall').draft;
    draft = placeTrap(draft, { x: 9, y: 2 }, pit).encounter;
    const small = resizeDraft(draft, 8);
    expect(small.map.size).toBe(8);
    expect(small.map.obstacles).toEqual([{ x: 2, y: 5, kind: 'wall' }]);
    expect(positionOf(small.map, draft.enemies[0].uid)).toEqual({ x: 1, y: 1 });
    expect(small.map.tokens[draft.enemies[1].uid]).toBeUndefined();
    expect(small.traps).toHaveLength(0);
    const heroSquares = Object.values(small.map.tokens).filter(t => t.side === 'hero');
    expect(heroSquares).toHaveLength(4);
    heroSquares.forEach(t => expect(t.y).toBeGreaterThanOrEqual(4));
    expect(resizeDraft(draft, 13)).toBe(draft);
  });
});

describe('a custom board', () => {
  const made = () => {
    let draft = emptyDraft(10);
    const groups = [{ monster: getMonster('goblinWarrior'), count: 2 }];
    draft = draftFromBoard({ ...boardFromDraft(draft, []), name: 'x' }, heroes, ten, 1, { groups }).draft;
    draft = paintCell(draft, { x: 4, y: 4 }, 'obstacle:wall').draft;
    draft = paintCell(draft, { x: 5, y: 4 }, 'difficult:rubble').draft;
    draft = placeInDraft(draft, draft.enemies[0].uid, { x: 2, y: 0 }).draft;
    draft = placeInDraft(draft, draft.enemies[1].uid, { x: 7, y: 1 }).draft;
    draft = placeTrap(draft, { x: 5, y: 6 }, pit).encounter;
    draft = { ...draft, dmControlled: [draft.enemies[1].uid] };
    return { draft, board: boardFromDraft(draft, groups, { name: 'Sala del trono', note: 'al final' }) };
  };

  it('keeps its size, squares, creatures, places, traps and who the DM plays', () => {
    const { draft, board } = made();
    const b = normalizeCustomBoard(JSON.parse(JSON.stringify(board)));
    expect(b.size).toBe(10);
    expect(b.board.obstacles).toEqual([{ x: 4, y: 4, kind: 'wall' }]);
    expect(b.board.difficult).toEqual([{ x: 5, y: 4, kind: 'rubble' }]);
    expect(b.groups).toEqual([{ monsterId: 'goblinWarrior', count: 2, elite: false, name: GOBLIN }]);
    expect(b.placements[draft.enemies[0].uid]).toEqual({ x: 2, y: 0 });
    expect(b.traps).toHaveLength(1);
    expect(b.dmControlled).toEqual([draft.enemies[1].uid]);
    expect(describeCustomBoard(b)).toBe(`Tablero de 10×10 · mazmorra · 2 criaturas (2 ${GOBLIN}) · 1 trampa oculta`);
  });

  it('refuses what is not a board: no name, a size the editor does not make', () => {
    const { board } = made();
    expect(normalizeCustomBoard({ ...board, name: '  ' })).toBeNull();
    expect(normalizeCustomBoard({ ...board, board: { ...board.board, size: 30 } })).toBeNull();
    expect(normalizeCustomBoard(null)).toBeNull();
    // Squares off the board and an obstacle on difficult terrain are dropped
    const odd = normalizeCustomBoard({ ...board, board: { ...board.board, difficult: [...board.board.difficult, { x: 4, y: 4, kind: 'mud' }, { x: 30, y: 1, kind: 'mud' }] } });
    expect(odd.board.difficult).toEqual([{ x: 5, y: 4, kind: 'rubble' }]);
  });

  it('is played as it was made: the party of the moment takes the bottom rows', () => {
    const { draft, board } = made();
    const party = placeholderHeroes(2, 3).map((h, i) => ({ ...h, id: `p${i}` }));
    const launch = draftFromBoard(board, party, ten, 5);
    expect(launch.missing).toBe(0);
    expect(launch.draft.map.size).toBe(10);
    expect(launch.draft.map.obstacles).toEqual(board.board.obstacles);
    expect(positionOf(launch.draft.map, draft.enemies[0].uid)).toEqual({ x: 2, y: 0 });
    expect(launch.draft.traps).toHaveLength(1);
    expect(launch.draft.dmControlled).toEqual([draft.enemies[1].uid]);
    ['p0', 'p1'].forEach(id => expect(positionOf(launch.draft.map, id).y).toBeGreaterThan(5));
    const started = startDraft(launch.draft, party, ten);
    expect(started.encounter.map.size).toBe(10);
  });

  it('with other creatures, only its board and traps are used', () => {
    const { board } = made();
    const launch = draftFromBoard(board, heroes, ten, 5, { groups: [{ monster: getMonster('wolf'), count: 1 }] });
    expect(launch.draft.enemies.map(e => e.monsterId)).toEqual(['wolf']);
    expect(launch.draft.map.obstacles).toEqual(board.board.obstacles);
    expect(launch.draft.dmControlled).toEqual([]);
    expect(launch.draft.traps).toHaveLength(1);
  });
});

describe('the boards of a campaign', () => {
  it('are copies with their own id, saved with the campaign', () => {
    const board = boardFromDraft(emptyDraft(), [], { name: 'Claro' });
    const a = addCampaignBoard([], board, { libraryId: 'lib-1', at: 1000 });
    expect(a.ok).toBe(true);
    const b = addCampaignBoard(a.boards, board, { libraryId: 'lib-1', at: 1001 });
    expect(b.boards).toHaveLength(2);
    expect(b.boards[0].id).not.toBe(b.boards[1].id);
    expect(campaignBoardById(b.boards, a.board.id).name).toBe('Claro');
    expect(removeCampaignBoard(b.boards, a.board.id)).toHaveLength(1);
    const camp = migrateCampaign({ world: { name: 'W', mapNodes: [] }, character: { name: 'A', hp: 5, maxHp: 5 }, messages: [], boards: [...b.boards, { id: 'bad' }] });
    expect(camp.boards).toEqual(b.boards);
    expect(migrateCampaign({ world: { name: 'W', mapNodes: [] }, character: { name: 'A', hp: 5, maxHp: 5 }, messages: [] }).boards).toEqual([]);
  });

  it('have a limit', () => {
    const board = boardFromDraft(emptyDraft(), [], { name: 'Claro' });
    let list = [];
    for (let i = 0; i < MAX_CAMPAIGN_BOARDS; i++) list = addCampaignBoard(list, board, { at: i + 1 }).boards;
    expect(addCampaignBoard(list, board).ok).toBe(false);
    expect(normalizeCampaignBoards('x')).toEqual([]);
  });
});

describe('squares at random', () => {
  it('draws the terrain of the board, never on a creature or a trap, and keeps the heroes', async () => {
    const { randomTerrain } = await import('./customBoard');
    let draft = clearTerrain(draftFight([{ monster: getMonster('goblinWarrior'), count: 1 }], heroes, { terrain: 'forest', seed: 1 }, ten));
    draft = placeInDraft(draft, draft.enemies[0].uid, { x: 5, y: 5 }).draft;
    draft = placeTrap(draft, { x: 6, y: 6 }, pit).encounter;
    for (let seed = 1; seed < 30; seed++) {
      const next = randomTerrain(draft, seed);
      expect(next.map.obstacles.length).toBeGreaterThan(0);
      expect(obstacleAt(next.map, { x: 5, y: 5 })).toBeNull();
      expect(obstacleAt(next.map, { x: 6, y: 6 })).toBeNull();
      expect(positionOf(next.map, draft.enemies[0].uid)).toEqual({ x: 5, y: 5 });
      expect(Object.values(next.map.tokens).filter(t => t.side === 'hero')).toHaveLength(4);
      Object.values(next.map.tokens).forEach(t => expect(obstacleAt(next.map, t)).toBeNull());
    }
  });
});
