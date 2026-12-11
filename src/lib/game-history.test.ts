import { describe, it } from '../../tests/test-harness';
import assert from 'node:assert/strict';
import {
  advanceGameWithMove,
  computePlayerUndoCount,
  createInitialHistory,
  getLatestBoardMove,
  reconstructGameFromMoveHistory,
} from './game-history';
import { GameDBSchema, MoveHistoryItemSchema } from './models';
import { createInitialBoard } from './othello';
import type { BoardState } from '@/types/othello';

function createEmptyBoard(): BoardState {
  return Array.from({ length: 8 }, () =>
    Array.from({ length: 8 }, () => 'empty' as const)
  );
}

describe('game-history helpers', () => {
  it('createInitialHistory returns single sentinel entry with initial 2-2 board', () => {
    const h = createInitialHistory();
    assert.equal(h.length, 1);
    assert.equal(h[0].player, 'black');
    assert.equal(h[0].move, null);
    assert.equal(h[0].nextPlayer, 'black');
    assert.equal(h[0].board[3][3], 'white');
    assert.equal(h[0].board[3][4], 'black');
  });

  it('advanceGameWithMove handles standard turn transition without skipping', () => {
    const initial = createInitialBoard();
    const res = advanceGameWithMove(initial, 'black', { row: 2, col: 3 });

    assert.equal(res.isGameOver, false);
    assert.equal(res.skippedPlayer, null);
    assert.equal(res.nextPlayer, 'white');
    assert.equal(res.newEntries.length, 1);
    assert.equal(res.persistedMoves.length, 1);
    assert.deepEqual(res.persistedMoves[0], {
      player: 'black',
      move: { row: 2, col: 3 },
    });
    // Input board remains immutable
    assert.equal(initial[2][3], 'empty');
  });

  it('advanceGameWithMove emits both move and null turn-skip when opponent has no legal moves', () => {
    const board = createEmptyBoard();
    board[0][0] = 'black';
    board[0][1] = 'white';
    board[7][0] = 'black';
    board[7][1] = 'white';

    const res = advanceGameWithMove(board, 'black', { row: 0, col: 2 });

    assert.equal(res.isGameOver, false);
    assert.equal(res.skippedPlayer, 'white');
    assert.equal(res.nextPlayer, 'black');
    assert.equal(res.newEntries.length, 2);
    assert.equal(res.persistedMoves.length, 2);
    assert.deepEqual(res.persistedMoves, [
      { player: 'black', move: { row: 0, col: 2 } },
      { player: 'white', move: null },
    ]);
    assert.equal(res.newEntries[1].nextPlayer, 'black');
  });

  it('advanceGameWithMove detects game over when neither player has valid moves', () => {
    const board = createEmptyBoard();
    board[0][0] = 'black';
    board[0][1] = 'white';

    const res = advanceGameWithMove(board, 'black', { row: 0, col: 2 });

    assert.equal(res.isGameOver, true);
    assert.equal(res.skippedPlayer, null);
    assert.equal(res.persistedMoves.length, 1);
  });

  it('computePlayerUndoCount returns 0 before user has made any move', () => {
    const h0 = createInitialHistory();
    assert.equal(computePlayerUndoCount(h0, 'black'), 0);
    assert.equal(computePlayerUndoCount(h0, null), 0);

    const m1 = advanceGameWithMove(h0[0].board, 'black', { row: 2, col: 3 });
    const hAfterBlackOnly = [...h0, ...m1.newEntries];
    assert.equal(computePlayerUndoCount(hAfterBlackOnly, 'white'), 0);
  });

  it('computePlayerUndoCount undoes AI response + user move, including skipped turns', () => {
    const h0 = createInitialHistory();
    const m1 = advanceGameWithMove(h0[0].board, 'black', { row: 2, col: 3 });
    const m2 = advanceGameWithMove(m1.newBoard, 'white', { row: 2, col: 2 });
    const hWithSkip = [
      ...h0,
      ...m1.newEntries,
      ...m2.newEntries,
      {
        board: m2.newBoard,
        player: 'black' as const,
        move: null,
        nextPlayer: 'white' as const,
      },
      {
        board: m2.newBoard,
        player: 'white' as const,
        move: { row: 2, col: 4 },
        nextPlayer: 'black' as const,
      },
    ];

    // Undoing for black rolls back white's move, black's skip, white's move, and black's move (4 entries)
    assert.equal(computePlayerUndoCount(hWithSkip, 'black'), 4);
  });

  it('getLatestBoardMove skips trailing null pass entries', () => {
    const h0 = createInitialHistory();
    assert.equal(getLatestBoardMove(h0), null);

    const m1 = advanceGameWithMove(h0[0].board, 'black', { row: 2, col: 3 });
    const hWithPass = [
      ...h0,
      ...m1.newEntries,
      {
        board: m1.newBoard,
        player: 'white' as const,
        move: null,
        nextPlayer: 'black' as const,
      },
    ];

    assert.deepEqual(getLatestBoardMove(hWithPass), { row: 2, col: 3 });
  });

  it('reconstructGameFromMoveHistory replays moves and null passes accurately', () => {
    const moves = [
      { player: 'black' as const, move: { row: 2, col: 3 } },
      { player: 'white' as const, move: { row: 2, col: 2 } },
      { player: 'black' as const, move: null },
    ];

    moves.forEach((m) => MoveHistoryItemSchema.parse(m));
    GameDBSchema.parse({
      gameMode: 'playerVsAi',
      userPlayer: 'black',
      difficulty: 3,
      moveHistory: moves,
      status: 'in_progress',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const reconstructed = reconstructGameFromMoveHistory(moves, 'in_progress');
    assert.equal(reconstructed.history.length, 4);
    assert.equal(reconstructed.currentPlayer, 'white');
    assert.deepEqual(reconstructed.lastMove, { row: 2, col: 2 });
    assert.equal(reconstructed.isGameOver, false);
    assert.deepEqual(reconstructed.score, { black: 3, white: 3 });
  });

  it('reconstructGameFromMoveHistory respects completed status and legacy unrecorded passes', () => {
    const completed = reconstructGameFromMoveHistory(
      [{ player: 'black', move: { row: 2, col: 3 } }],
      'completed'
    );
    assert.equal(completed.isGameOver, true);

    const abandoned = reconstructGameFromMoveHistory(
      [{ player: 'black', move: { row: 2, col: 3 } }],
      'abandoned'
    );
    assert.equal(abandoned.isGameOver, false);
    assert.equal(abandoned.currentPlayer, 'white');
  });
});
