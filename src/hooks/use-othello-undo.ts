'use client';

import type { MutableRefObject } from 'react';
import type { BoardState, Move, Player } from '@/types/othello';
import { getScore, getValidMoves } from '@/lib/othello';
import {
  computePlayerUndoCount,
  getLatestBoardMove,
  type HistoryEntry,
} from '@/lib/game-history';
import { toPersistedMoveHistory, writeCachedGameSession } from '@/lib/session-cache';
import type { useToast } from '@/hooks/use-toast';

interface UseOthelloUndoOptions {
  history: HistoryEntry[];
  historyRef: MutableRefObject<HistoryEntry[]>;
  gameState: 'menu' | 'playing' | 'gameOver';
  gameMode: 'playerVsAi' | 'aiVsAi';
  userPlayer: Player | null;
  aiIsThinking: boolean;
  difficulty: number;
  ai1Difficulty: number;
  ai2Difficulty: number;
  activeGameIdRef: MutableRefObject<string | null>;
  gameSessionRef: MutableRefObject<number>;
  boardGenerationRef: MutableRefObject<number>;
  setBoard: (board: BoardState) => void;
  setCurrentPlayer: (player: Player) => void;
  setLastMove: (move: Move | null) => void;
  setHistory: (history: HistoryEntry[]) => void;
  setScore: (score: { black: number; white: number }) => void;
  setValidMoves: (moves: Move[]) => void;
  syncUndo: (movesToUndo: number, sessionToken: number) => void;
  toast: ReturnType<typeof useToast>['toast'];
}

export function useOthelloUndo({
  history,
  historyRef,
  gameState,
  gameMode,
  userPlayer,
  aiIsThinking,
  difficulty,
  ai1Difficulty,
  ai2Difficulty,
  activeGameIdRef,
  gameSessionRef,
  boardGenerationRef,
  setBoard,
  setCurrentPlayer,
  setLastMove,
  setHistory,
  setScore,
  setValidMoves,
  syncUndo,
  toast,
}: UseOthelloUndoOptions) {
  const handleUndo = (movesToUndo?: number, forceUndo: boolean = false) => {
    if (!forceUndo && (history.length < 2 || gameMode === 'aiVsAi')) {
      toast({
        title: 'Cannot Undo',
        description: 'No moves to undo or action not allowed in AI vs AI mode.',
        variant: 'destructive',
      });
      return;
    }

    const count = movesToUndo !== undefined ? movesToUndo : computePlayerUndoCount(history, userPlayer);
    if (count <= 0 || count >= history.length) {
      toast({
        title: 'Invalid Undo',
        description: 'No valid moves available to undo.',
        variant: 'destructive',
      });
      return;
    }

    const newHistory = history.slice(0, -count);
    const lastState = newHistory[newHistory.length - 1];
    if (!lastState) return;

    boardGenerationRef.current += 1;
    historyRef.current = newHistory;
    setBoard(lastState.board);
    setCurrentPlayer(lastState.nextPlayer);
    setLastMove(getLatestBoardMove(newHistory));
    setHistory(newHistory);
    setScore(getScore(lastState.board));
    setValidMoves(getValidMoves(lastState.board, lastState.nextPlayer));

    writeCachedGameSession({
      gameId: activeGameIdRef.current,
      gameMode,
      userPlayer,
      difficulty,
      ai1Difficulty,
      ai2Difficulty,
      moveHistory: toPersistedMoveHistory(newHistory),
    });

    toast(
      newHistory.length === 1
        ? { title: 'Game Reset', description: `Undid all ${count} moves. Game reset to initial state.` }
        : { title: 'Undo Successful', description: `Undid ${count} ${count === 1 ? 'move' : 'moves'}.` }
    );

    syncUndo(count, gameSessionRef.current);
  };

  const handleAdvancedUndo = (moveCount: number) => {
    if (moveCount <= 0 || moveCount >= history.length) {
      toast({
        title: 'Invalid Input',
        description: `Please enter a number between 1 and ${history.length - 1}.`,
        variant: 'destructive',
      });
      return;
    }
    handleUndo(moveCount, true);
  };

  const handleUndoAll = () => {
    if (history.length <= 1) {
      toast({
        title: 'No Moves to Undo',
        description: 'Game is already at the initial state.',
        variant: 'destructive',
      });
      return;
    }
    handleUndo(history.length - 1, true);
  };

  const canUndo =
    gameState === 'playing' &&
    !aiIsThinking &&
    gameMode === 'playerVsAi' &&
    currentPlayerFromHistory(history) === userPlayer &&
    computePlayerUndoCount(history, userPlayer) > 0;

  return {
    canUndo,
    canAdvancedUndo: gameState === 'playing' && history.length > 1 && !aiIsThinking,
    handleUndo,
    handleAdvancedUndo,
    handleUndoAll,
  };
}

function currentPlayerFromHistory(history: HistoryEntry[]): Player {
  return history[history.length - 1]?.nextPlayer ?? 'black';
}
