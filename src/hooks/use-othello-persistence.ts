'use client';

import { useState, useCallback, useRef } from 'react';
import type { GameMode, Player } from '@/types/othello';
import type { GameDocument, MoveHistoryItem } from '@/lib/models';
import {
  createGame,
  addMovesToGame,
  undoMovesInGame,
  concludeGame,
  abandonGame,
} from '@/app/actions/gameActions';
import { submitOnlineMove } from '@/app/actions/roomActions';
import {
  getOrCreateClientId,
  recordBrowserGameId,
  updateCachedGameId,
} from '@/lib/session-cache';
import { useToast } from '@/hooks/use-toast';

type ToastFn = ReturnType<typeof useToast>['toast'];

export function computeWinner(score: { black: number; white: number }): Player | 'draw' {
  if (score.black > score.white) return 'black';
  if (score.white > score.black) return 'white';
  return 'draw';
}

export function useOthelloPersistence(toast: ToastFn) {
  const [gameId, setGameId] = useState<string | null>(null);
  const activeGameIdRef = useRef<string | null>(null);
  const dbQueueRef = useRef<Promise<void>>(Promise.resolve());
  const gameSessionRef = useRef(0);
  const boardGenerationRef = useRef(0);
  const concludedGameIdRef = useRef<string | null>(null);

  const enqueueDbOp = useCallback((task: () => Promise<void>) => {
    const next = dbQueueRef.current.then(task, task);
    dbQueueRef.current = next;
    return next;
  }, []);

  const syncNewGame = useCallback(
    (
      gameSettings: Pick<GameDocument, 'gameMode' | 'userPlayer' | 'difficulty' | 'aiDifficulties'>,
      previousGameId: string | null,
      wasPlaying: boolean,
      sessionToken: number
    ) => {
      enqueueDbOp(async () => {
        if (previousGameId && wasPlaying) {
          await abandonGame(previousGameId);
        }

        const result = await createGame({
          ...gameSettings,
          ownerClientId: getOrCreateClientId(),
        });
        if (result.success && result.gameId) {
          if (gameSessionRef.current !== sessionToken) {
            await abandonGame(result.gameId);
            return;
          }
          activeGameIdRef.current = result.gameId;
          setGameId(result.gameId);
          updateCachedGameId(result.gameId);
          recordBrowserGameId(result.gameId);
          toast({ title: 'New Game Started', description: 'Game session is being saved.' });
        } else if (gameSessionRef.current === sessionToken) {
          toast({
            title: 'Database Error',
            description: 'Could not create a new game record.',
            variant: 'destructive',
          });
        }
      });
    },
    [enqueueDbOp, toast]
  );

  const syncMovesAndConclusion = useCallback(
    (
      persistedMoves: MoveHistoryItem[],
      isGameOver: boolean,
      finalScore: { black: number; white: number },
      sessionToken: number,
      mode: GameMode = 'playerVsAi',
      expectedMoveCount?: number
    ) => {
      enqueueDbOp(async () => {
        const currentDbGameId = activeGameIdRef.current;
        if (!currentDbGameId || gameSessionRef.current !== sessionToken) {
          if (isGameOver) {
            toast({ title: 'Game Over!', description: `Winner: ${computeWinner(finalScore)}.` });
          }
          return;
        }

        const moveResult =
          mode === 'onlinePvP' && typeof expectedMoveCount === 'number'
            ? await submitOnlineMove(
                currentDbGameId,
                getOrCreateClientId(),
                expectedMoveCount,
                persistedMoves
              )
            : await addMovesToGame(currentDbGameId, persistedMoves);

        if (!moveResult.success) {
          toast({
            title: 'Save Error',
            description: moveResult.message || 'The last move could not be saved.',
            variant: 'destructive',
          });
        }

        if (isGameOver && concludedGameIdRef.current !== currentDbGameId) {
          concludedGameIdRef.current = currentDbGameId;
          const winner = computeWinner(finalScore);
          const concludeResult = await concludeGame(currentDbGameId, { winner, finalScore });
          if (concludeResult.success) {
            toast({ title: 'Game Over!', description: `Winner: ${winner}. Game result saved.` });
          } else {
            toast({
              title: 'Save Failed',
              description: concludeResult.message,
              variant: 'destructive',
            });
          }
        }
      });
    },
    [enqueueDbOp, toast]
  );

  const syncUndo = useCallback(
    (movesToUndo: number, sessionToken: number) => {
      enqueueDbOp(async () => {
        const currentDbGameId = activeGameIdRef.current;
        if (!currentDbGameId || gameSessionRef.current !== sessionToken) return;
        const result = await undoMovesInGame(currentDbGameId, movesToUndo, getOrCreateClientId());
        if (!result.success) {
          toast({
            title: 'Database Sync Warning',
            description: result.message || 'Could not sync undo to MongoDB.',
            variant: 'destructive',
          });
        }
      });
    },
    [enqueueDbOp, toast]
  );

  const syncAbandon = useCallback(
    (targetGameId: string | null) => {
      if (!targetGameId) return;
      enqueueDbOp(async () => {
        await abandonGame(targetGameId, getOrCreateClientId());
      });
    },
    [enqueueDbOp]
  );

  return {
    gameId,
    setGameId,
    activeGameIdRef,
    gameSessionRef,
    boardGenerationRef,
    concludedGameIdRef,
    enqueueDbOp,
    syncNewGame,
    syncMovesAndConclusion,
    syncUndo,
    syncAbandon,
  };
}
