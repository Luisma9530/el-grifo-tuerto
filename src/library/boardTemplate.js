// A custom battle board of the account's Library (library.js, kind 'board'): made
// square by square in the board editor, with its size, obstacles, difficult terrain,
// creatures, hidden traps and the creatures a human DM plays. The rules of a board
// and how it is used in a campaign (always as a copy) are in utils/customBoard.js.
//
// Data stored: { v: BOARD_TEMPLATE_VERSION, board }. Loading never trusts what comes
// back (normalizeCustomBoard drops unknown fields and squares off the board); a board
// saved by a newer version of the game is refused rather than half-read.
//
// Size: a full 16×16 board with every square painted and 20 hidden traps stays
// under the 32 KB the game sends (about 19 KB; see libraryZonesBoards.test.js).

import { normalizeCustomBoard, describeCustomBoard, MAX_BOARD_NAME } from '../utils/customBoard';

export const BOARD_TEMPLATE_VERSION = 1;

/** What the Library stores for a board. */
export function boardDataFromBoard(board) {
  const clean = normalizeCustomBoard(board);
  if (!clean) throw new Error('El tablero no se puede guardar: ponle un nombre.');
  return { v: BOARD_TEMPLATE_VERSION, board: clean };
}

/** The board of a stored item: { ok: true, value } | { ok: false, error }. */
export function boardFromData(data) {
  if (!data || typeof data !== 'object') return { ok: false, error: 'Este tablero está dañado.' };
  const v = Number.isInteger(data.v) ? data.v : 1;
  if (v > BOARD_TEMPLATE_VERSION) return { ok: false, error: 'Este tablero se guardó con una versión más nueva del juego. Recarga la página para usarlo.' };
  const board = normalizeCustomBoard(data.board);
  return board ? { ok: true, value: board } : { ok: false, error: 'Este tablero está dañado.' };
}

/** The light summary of the list (creature ids as they are: the list doesn't load the bestiary). */
export const boardSummary = data => {
  const board = normalizeCustomBoard(data?.board);
  return { line: board ? describeCustomBoard(board).slice(0, 300) : '' };
};

export const defaultBoardName = board => (typeof board?.name === 'string' && board.name.trim() ? board.name.trim() : 'Tablero sin nombre').slice(0, MAX_BOARD_NAME);
export { MAX_BOARD_NAME };
