// Duncan and the custom zones and boards of the Library (customZones.js, customBoard.js):
// what he is told, how his reply is read, and the fights in a zone with its own board.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { buildDMPrompt, parseDMReply } from './dmPrompt';
import { describeZonesForPrompt, addZoneToWorld } from './customZones';
import { mentionedNodes, discoverNodes } from './mapFog';
import { importZone, importZones } from './libraryImport';
import { boardFromDraft, clearTerrain, boardOfNode, boardBattlefield, withBoardTraps, addCampaignBoard } from './customBoard';
import { draftFight, placeholderHeroes } from './dmCombat';
import { createEncounter, runEnemyTurns } from './encounter';
import { createBattleMap, obstacleAt, connected } from './battlemap';
import { getMonster, encounterCandidates } from './bestiary';
import { generateDMResponse } from './gameEngine';
import { buildSections } from '../online/snapshot';
import { withoutHiddenTraps } from './dmFightView';
import { PRESET_WORLDS } from '../data/gameData';
import tavernSource from '../components/TavernApp.jsx?raw';

const ten = () => 10;
const character = { name: 'Kaelen', race: 'Elfo', class: 'Pícaro (Nivel 3)', level: 3, hp: 20, maxHp: 28, ac: 15, gold: 10, stats: { fue: 10, des: 17, con: 12, int: 13, sab: 14, car: 15 } };
const oakhaven = () => JSON.parse(JSON.stringify(PRESET_WORLDS.find(w => w.id === 'oakhaven')));
const crypt = {
  name: 'Cripta de los Susurros', desc: 'Nichos con huesos y velas que nunca se apagan.', terrain: 'dungeon',
  hazards: ['Suelo que cede', 'Gas somnífero'],
  connections: [{ type: 'place', name: 'Viejo Molino Quebrado' }, { type: 'place', name: 'Ciudad de Plata' }]
};
const pit = { kind: 'trap', name: 'Foso oculto', text: 'El suelo cede.', save: 'des', dc: 13, damage: '2d6', damageType: 'contundente', half: false, condition: 'derribado' };

/** A world where the party stands in the crypt (known), the mill known too. */
function inTheCrypt() {
  const res = addZoneToWorld({ ...oakhaven(), knownNodeIds: ['tavern', 'mill'] }, crypt, { libraryId: 'lib-crypt', boardId: 'board_1' });
  const world = discoverNodes(res.world, [res.node.id]).world;
  return { world: { ...world, mapNodes: world.mapNodes.map(n => ({ ...n, status: n.id === res.node.id ? 'current' : n.status === 'current' ? 'discovered' : n.status })) }, node: res.node };
}

/** A 10×10 board with a wall, mud and a hidden pit. */
function cryptBoard() {
  let draft = clearTerrain(draftFight([], placeholderHeroes(4, 1), { terrain: 'dungeon', seed: 1, size: 10 }, ten));
  draft = { ...draft, map: { ...draft.map, obstacles: [{ x: 4, y: 4, kind: 'wall' }, { x: 5, y: 4, kind: 'wall' }], difficult: [{ x: 2, y: 6, kind: 'mud' }] }, traps: [{ id: 't1', x: 7, y: 5, trap: pit }] };
  return boardFromDraft(draft, [], { name: 'Nichos' });
}

afterEach(() => vi.unstubAllGlobals());

describe('what Duncan is told about the custom zones', () => {
  it('the zone where the scene is: description, terrain, dangers, its only roads and its board', () => {
    const { world, node } = inTheCrypt();
    const prompt = buildDMPrompt({ playerAction: 'Miro alrededor', character, world, history: [], d20: 10, zoneBoards: [node.id] });
    expect(prompt).toContain('Ubicación actual: Cripta de los Susurros');
    expect(prompt).toContain('Lugares creados por el jugador');
    expect(prompt).toContain('AQUÍ, «Cripta de los Susurros» (mazmorra). Nichos con huesos y velas que nunca se apagan.');
    expect(prompt).toContain('Peligros de este lugar: Suelo que cede; Gas somnífero');
    expect(prompt).toContain('Caminos desde aquí: Viejo Molino Quebrado. No hay más salidas');
    expect(prompt).toContain('no inventes caminos');
    expect(prompt).toContain('el juego lo jugará en el tablero preparado para este lugar');
    // A connection to a place that is not in this world is not a road: never told
    expect(prompt).not.toContain('Ciudad de Plata');
    expect(prompt).toContain('No contradigas estas descripciones');
  });

  it('without a board, nothing about boards; a known zone elsewhere goes shorter with its roads', () => {
    const res = addZoneToWorld({ ...oakhaven(), knownNodeIds: ['tavern', 'mill'] }, { ...crypt, desc: 'x'.repeat(400) }, { libraryId: 'lib-crypt' });
    const world = discoverNodes(res.world, [res.node.id]).world;
    const text = describeZonesForPrompt(world);
    expect(text).toContain('- «Cripta de los Susurros» (mazmorra; peligros: Suelo que cede; Gas somnífero).');
    expect(text).toContain('Se llega desde: Viejo Molino Quebrado.');
    expect(text).toContain('…');
    expect(text).not.toContain('x'.repeat(300));
    expect(text).not.toContain('tablero');
    expect(text).not.toContain('AQUÍ');
  });

  it('an unknown zone is never described: at most named as an unknown place nearby (as any place)', () => {
    const res = addZoneToWorld({ ...oakhaven(), knownNodeIds: ['tavern', 'mill'] }, crypt, { libraryId: 'lib-crypt' });
    const world = { ...res.world, mapNodes: res.world.mapNodes.map(n => ({ ...n, status: n.id === 'mill' ? 'current' : n.status === 'current' ? 'discovered' : n.status })) };
    expect(describeZonesForPrompt(world)).toBe('');
    const prompt = buildDMPrompt({ playerAction: 'x', character, world, history: [], d20: 10 });
    expect(prompt).toContain('Lugares cercanos que el grupo aún no conoce: Embarcadero de Niebla, Cripta de los Susurros.');
    expect(prompt).not.toContain('Nichos con huesos');
    expect(prompt).not.toContain('Gas somnífero');
  });

  it('a world without custom zones: the prompt does not change', () => {
    const world = oakhaven();
    expect(describeZonesForPrompt(world)).toBe('');
    expect(buildDMPrompt({ playerAction: 'x', character, world, history: [], d20: 10 })).not.toContain('Lugares creados por el jugador');
  });

  it('the game sends it to Gemini with the zones that have a board', async () => {
    const { world, node } = inTheCrypt();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ narracion: 'Las velas tiemblan.', usaTirada: false, danio: 0, curacion: 0, oro: 0, opciones: ['Seguir'] }) }] } }] })
    });
    vi.stubGlobal('fetch', fetchMock);
    const res = await generateDMResponse({ playerAction: 'Miro alrededor', character, world, apiKeys: ['clave-de-prueba-123'], zoneBoards: [node.id] });
    expect(res.text).toContain('Las velas tiemblan.');
    const prompt = JSON.parse(fetchMock.mock.calls[0][1].body).contents[0].parts[0].text;
    expect(prompt).toContain('AQUÍ, «Cripta de los Susurros»');
    expect(prompt).toContain('tablero preparado para este lugar');
    // TavernApp passes the zones with a board of the campaign
    expect(tavernSource).toContain('zoneBoards: (world.mapNodes || []).filter(n => boardOfNode(n, campaignBoardsRef.current)).map(n => n.id)');
  });
});

describe('how his reply is read', () => {
  it('naming an unknown zone on a road from a known place reveals it; naming one out of nowhere does not', () => {
    const fogged = { ...oakhaven(), knownNodeIds: ['tavern'] };
    const near = addZoneToWorld(fogged, { name: 'Pozo de las Ánimas', connections: [{ type: 'place', name: 'Taberna del Jabalí' }] }, { libraryId: 'a' });
    const far = addZoneToWorld(near.world, { name: 'Isla de Ceniza', connections: [{ type: 'place', name: 'Túmulo de Obsidiana' }] }, { libraryId: 'b' });
    const reply = parseDMReply(JSON.stringify({ narracion: 'Un viejo te habla del Pozo de las Ánimas y de la Isla de Ceniza.', usaTirada: false, danio: 0, curacion: 0, oro: 0, opciones: ['Ir'] }), character);
    const found = mentionedNodes(far.world, reply.text).map(n => n.name);
    expect(found).toContain('Pozo de las Ánimas');
    expect(found).not.toContain('Isla de Ceniza');
    // A place of the world itself is still revealed when named, as always
    expect(mentionedNodes(far.world, 'Dicen que el Túmulo de Obsidiana está maldito').map(n => n.id)).toEqual(['ruins']);
  });

  it('a fight Duncan starts in a zone with a board is played on that board, with its hidden traps', () => {
    const { world } = inTheCrypt();
    const copy = addCampaignBoard([], cryptBoard(), { at: 1 });
    const node = { ...world.mapNodes.find(n => n.status === 'current'), zone: { ...world.mapNodes.find(n => n.status === 'current').zone, boardId: copy.board.id } };
    const board = boardOfNode(node, copy.boards);
    expect(board.name).toBe('Nichos');
    const heroes = placeholderHeroes(2, 3).map((h, i) => ({ ...h, id: `h${i}` }));
    const groups = [{ monster: getMonster('wolf'), count: 3 }];
    for (const surprise of [null, { side: 'enemies' }, { side: 'heroes' }]) {
      const fight = withBoardTraps(createEncounter(groups, heroes, ten, { surprise, battlefield: boardBattlefield(board, 9) }), board);
      expect(fight.map.size).toBe(10);
      expect(fight.map.obstacles).toEqual([{ x: 4, y: 4, kind: 'wall' }, { x: 5, y: 4, kind: 'wall' }]);
      expect(fight.map.difficult).toEqual([{ x: 2, y: 6, kind: 'mud' }]);
      expect(fight.traps).toHaveLength(1);
      expect(fight.traps[0]).toMatchObject({ x: 7, y: 5, sprung: false });
      Object.values(fight.map.tokens).forEach(t => {
        expect(obstacleAt(fight.map, t)).toBeNull();
        expect(t.x === 7 && t.y === 5).toBe(false);
      });
      expect(connected(fight.map)).toBe(true);
      expect(() => runEnemyTurns(fight, heroes, ten)).not.toThrow();
    }
    // TavernApp: a fight in a zone uses its board, else its terrain
    expect(tavernSource).toContain('const zoneBoard = boardOfNode(node, campaignBoardsRef.current);');
    expect(tavernSource).toContain('(zoneBoard && boardBattlefield(zoneBoard, seed)) || { terrain, seed }');
    expect(tavernSource).toContain("node?.zone?.terrain || terrainFor(");
  });

  it('the hidden traps of the board never reach the players\' screens', () => {
    const { world } = inTheCrypt();
    const board = cryptBoard();
    const heroes = placeholderHeroes(1, 3);
    const fight = withBoardTraps(createEncounter([{ monster: getMonster('wolf'), count: 1 }], heroes, ten, { battlefield: boardBattlefield(board, 1) }), board);
    expect(withoutHiddenTraps(fight).traps).toEqual([]);
    const sprung = { ...fight, traps: fight.traps.map(t => ({ ...t, sprung: true })) };
    expect(withoutHiddenTraps(sprung)).toBe(sprung);
    const sections = buildSections({ title: 'x', world, party: { members: [], gold: 0 }, messages: [], encounter: fight, encounters: {}, humanDm: false });
    expect(sections.encounter.traps).toEqual([]);
  });

  it('a board drawn by hand keeps its squares as they are', () => {
    const layout = { obstacles: [{ x: 0, y: 0, kind: 'wall' }, { x: 3, y: 3, kind: 'lava' }], difficult: [{ x: 0, y: 0, kind: 'mud' }, { x: 1, y: 1, kind: 'mud' }], avoid: [{ x: 5, y: 0 }] };
    const map = createBattleMap({ heroUids: ['a'], enemyUids: ['e1', 'e2'], terrain: 'forest', seed: 4, size: 8, layout });
    expect(map.obstacles).toEqual([{ x: 0, y: 0, kind: 'wall' }]);
    expect(map.difficult).toEqual([{ x: 1, y: 1, kind: 'mud' }]);
    expect(map.size).toBe(8);
    expect(Object.values(map.tokens).some(t => t.x === 5 && t.y === 0)).toBe(false);
  });
});

describe('zones in a game with Duncan', () => {
  it('chosen when the campaign is made: copies with their boards, known if the player says so', () => {
    const party = { members: [{ id: 'h1', name: 'Kaelen' }], gold: 0 };
    const world = oakhaven();
    const board = cryptBoard();
    const res = importZones({ world, boards: [] }, [
      { zone: crypt, libraryId: 'lib-crypt', board, boardLibraryId: 'lib-b' },
      { zone: { name: 'Ciénaga', connections: [{ type: 'zone', libraryId: 'lib-crypt', name: 'Cripta de los Susurros' }] }, libraryId: 'lib-bog' }
    ], { known: true, party, texts: [world.initialStory] });
    expect(res.errors).toEqual([]);
    expect(res.boards).toHaveLength(1);
    const [cryptNode, bog] = res.added;
    expect(cryptNode.zone.boardId).toBe(res.boards[0].id);
    expect(bog.links).toEqual([cryptNode.id]);
    expect(res.world.knownNodeIds).toEqual(expect.arrayContaining([cryptNode.id, bog.id, 'tavern']));
    expect(res.world.knownNodeIds).not.toContain('ruins');
  });

  it('added later: one line for the player, and the same zone never twice', () => {
    const world = { ...oakhaven(), knownNodeIds: ['tavern'] };
    const first = importZone({ world, boards: [] }, { zone: crypt, libraryId: 'lib-crypt' });
    expect(first.ok).toBe(true);
    expect(first.text).toBe('«Cripta de los Susurros» está en el mapa. Camino a Viejo Molino Quebrado. Pendiente (no está en este mundo): Ciudad de Plata.');
    expect(first.world.knownNodeIds).toEqual(['tavern']);
    expect(importZone({ world: first.world, boards: [] }, { zone: crypt, libraryId: 'lib-crypt' }).ok).toBe(false);
  });

  it('a map with zones of the player still offers the bestiary as always', () => {
    expect(encounterCandidates(3).creatures.length).toBeGreaterThan(0);
  });
});
