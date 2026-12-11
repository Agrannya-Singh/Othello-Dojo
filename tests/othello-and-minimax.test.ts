import { describe, it } from './test-harness';
import assert from 'node:assert/strict';
import {
  applyMove,
  boardToString,
  createInitialBoard,
  getFlipsForMove,
  getOpponent,
  getScore,
  getValidMoves,
  isValidMove,
} from '@/lib/othello';
import { minimax } from '@/lib/minimax';
import { boardToTensorData } from '@/lib/cnn-model';
import type { BoardState } from '@/types/othello';

function createEmptyBoard(): BoardState {
  return Array.from({ length: 8 }, () =>
    Array.from({ length: 8 }, () => 'empty' as const)
  );
}

describe('othello core rules', () => {
  it('initializes standard 8x8 board with 4 center pieces', () => {
    const board = createInitialBoard();
    assert.equal(board.length, 8);
    assert.deepEqual(getScore(board), { black: 2, white: 2 });
    assert.equal(getValidMoves(board, 'black').length, 4);
    assert.equal(getValidMoves(board, 'white').length, 4);
  });

  it('flips bracketed pieces across multiple directions without mutating original board', () => {
    const board = createEmptyBoard();
    board[2][2] = 'black';
    board[3][3] = 'white';
    board[4][2] = 'black';
    board[4][3] = 'white';

    const flips = getFlipsForMove(board, 'black', 4, 4);
    assert.equal(flips.length, 2); // (3,3) diagonally and (4,3) horizontally

    const next = applyMove(board, 'black', 4, 4);
    assert.equal(next[4][4], 'black');
    assert.equal(next[3][3], 'black');
    assert.equal(next[4][3], 'black');
    assert.equal(board[4][4], 'empty');
    assert.equal(board[3][3], 'white');
  });

  it('rejects out-of-bounds and occupied moves cleanly', () => {
    const board = createInitialBoard();
    assert.equal(isValidMove(board, 'black', -1, 0), false);
    assert.equal(isValidMove(board, 'black', 8, 8), false);
    assert.equal(isValidMove(board, 'black', 3, 3), false);
    assert.equal(getOpponent('black'), 'white');
    assert.equal(getOpponent('white'), 'black');
  });

  it('formats boardToString accurately', () => {
    const board = createInitialBoard();
    const lines = boardToString(board).split('\n');
    assert.equal(lines.length, 8);
    assert.equal(lines[3], '___WB___');
    assert.equal(lines[4], '___BW___');
  });
});

describe('minimax engine', () => {
  it('prefers claiming an available corner over an adjacent X-square', () => {
    const board = createEmptyBoard();
    // Black can play corner (0,0) flipping (0,1) & (1,0), OR X-square (1,1) flipping (2,2)
    board[0][1] = 'white';
    board[0][2] = 'black';
    board[1][0] = 'white';
    board[2][0] = 'black';
    board[2][2] = 'white';
    board[3][3] = 'black';

    const result = minimax(board, 1, true, 'black');
    assert.deepEqual(result.move, { row: 0, col: 0 });
  });

  it('returns null move when no legal moves exist', () => {
    const board = createEmptyBoard();
    board[0][0] = 'black';
    const result = minimax(board, 3, true, 'black');
    assert.equal(result.move, null);
  });
});

describe('cnn-model tensor encoding', () => {
  it('encodes own pieces in channel 0 and opponent pieces in channel 1 ([1, 2, 8, 8])', () => {
    const board = createInitialBoard();
    const blackTensor = boardToTensorData(board, 'black');
    const whiteTensor = boardToTensorData(board, 'white');

    assert.equal(blackTensor.length, 128);
    assert.equal(whiteTensor.length, 128);

    // (3,3) is white (idx = 27), (3,4) is black (idx = 28)
    assert.equal(blackTensor[28], 1);       // black own channel
    assert.equal(blackTensor[64 + 27], 1);  // black opponent channel
    assert.equal(blackTensor[27], 0);

    // Channels flip symmetrically for white
    assert.equal(whiteTensor[27], 1);       // white own channel
    assert.equal(whiteTensor[64 + 28], 1);  // white opponent channel
    assert.equal(whiteTensor[28], 0);
  });
});
