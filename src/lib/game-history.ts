import type { BoardState, Move, Player } from '../types/othello';
import type { GameDocument, MoveHistoryItem } from './models';
import {
  applyMove,
  createInitialBoard,
  getOpponent,
  getScore,
  getValidMoves,
} from './othello';

export interface HistoryEntry {
  board: BoardState;
  player: Player;
  move: Move | null;
  nextPlayer: Player;
}

export interface AdvanceMoveResult {
  newBoard: BoardState;
  newEntries: HistoryEntry[];
  persistedMoves: MoveHistoryItem[];
  nextPlayer: Player;
  skippedPlayer: Player | null;
  isGameOver: boolean;
}

export interface ReconstructedGameState {
  board: BoardState;
  history: HistoryEntry[];
  currentPlayer: Player;
  lastMove: Move | null;
  score: { black: number; white: number };
  isGameOver: boolean;
}

/**
 * Creates the initial sentinel entry for a fresh game's history array.
 */
export function createInitialHistory(): HistoryEntry[] {
  return [
    {
      board: createInitialBoard(),
      player: 'black',
      move: null,
      nextPlayer: 'black',
    },
  ];
}

/**
 * Applies a move and resolves any immediate opponent turn-skip or game-over
 * condition, returning entries for both React state and MongoDB persistence.
 */
export function advanceGameWithMove(
  board: BoardState,
  mover: Player,
  move: Move
): AdvanceMoveResult {
  const newBoard = applyMove(board, mover, move.row, move.col);
  const opponent = getOpponent(mover);
  const opponentMoves = getValidMoves(newBoard, opponent);

  const moveEntry: HistoryEntry = {
    board: newBoard,
    player: mover,
    move,
    nextPlayer: opponent,
  };
  const moveItem: MoveHistoryItem = { player: mover, move };

  if (opponentMoves.length > 0) {
    return {
      newBoard,
      newEntries: [moveEntry],
      persistedMoves: [moveItem],
      nextPlayer: opponent,
      skippedPlayer: null,
      isGameOver: false,
    };
  }

  const moverMoves = getValidMoves(newBoard, mover);
  if (moverMoves.length === 0) {
    return {
      newBoard,
      newEntries: [moveEntry],
      persistedMoves: [moveItem],
      nextPlayer: opponent,
      skippedPlayer: null,
      isGameOver: true,
    };
  }

  const skipEntry: HistoryEntry = {
    board: newBoard,
    player: opponent,
    move: null,
    nextPlayer: mover,
  };
  const skipItem: MoveHistoryItem = { player: opponent, move: null };

  return {
    newBoard,
    newEntries: [moveEntry, skipEntry],
    persistedMoves: [moveItem, skipItem],
    nextPlayer: mover,
    skippedPlayer: opponent,
    isGameOver: false,
  };
}

/**
 * Computes how many history entries to undo in Player vs AI mode so control
 * returns directly to the human player's previous turn.
 */
export function computePlayerUndoCount(
  history: HistoryEntry[],
  userPlayer: Player | null
): number {
  if (!userPlayer || history.length <= 1) {
    return 0;
  }

  for (let i = history.length - 1; i >= 1; i--) {
    if (history[i].player === userPlayer && history[i].move !== null) {
      return history.length - i;
    }
  }

  return 0;
}

/**
 * Returns the most recent non-null board move in a history array.
 */
export function getLatestBoardMove(history: HistoryEntry[]): Move | null {
  for (let i = history.length - 1; i >= 1; i--) {
    if (history[i].move !== null) {
      return history[i].move;
    }
  }
  return null;
}

/**
 * Replays a persisted MongoDB moveHistory array into full client game state.
 */
export function reconstructGameFromMoveHistory(
  moveHistory: MoveHistoryItem[],
  status: GameDocument['status']
): ReconstructedGameState {
  const history = createInitialHistory();
  let board = history[0].board;
  let nextPlayer: Player = 'black';
  const safeMoves = Array.isArray(moveHistory) ? moveHistory : [];

  for (const item of safeMoves) {
    if (!item || (item.player !== 'black' && item.player !== 'white')) continue;
    if (item.move === null) {
      nextPlayer = getOpponent(item.player);
      history.push({
        board,
        player: item.player,
        move: null,
        nextPlayer,
      });
    } else if (
      typeof item.move.row === 'number' &&
      typeof item.move.col === 'number'
    ) {
      board = applyMove(board, item.player, item.move.row, item.move.col);
      nextPlayer = getOpponent(item.player);
      history.push({
        board,
        player: item.player,
        move: item.move,
        nextPlayer,
      });
    }
  }

  const nextMoves = getValidMoves(board, nextPlayer);
  const opponentMoves = nextMoves.length === 0 ? getValidMoves(board, getOpponent(nextPlayer)) : [];
  const noMovesLeft = nextMoves.length === 0 && opponentMoves.length === 0;
  const isGameOver = status === 'completed' || noMovesLeft;

  if (!isGameOver && nextMoves.length === 0 && opponentMoves.length > 0) {
    nextPlayer = getOpponent(nextPlayer);
  }

  return {
    board,
    history,
    currentPlayer: nextPlayer,
    lastMove: getLatestBoardMove(history),
    score: getScore(board),
    isGameOver,
  };
}
