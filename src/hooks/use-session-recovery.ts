'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import type { Player } from '@/types/othello';
import type { GameSummary, MoveHistoryItem, SerializedGameDocument } from '@/lib/models';
import type { ReconstructedGameState } from '@/lib/game-history';
import {
  getGameById,
  listActiveGames,
  createGame,
  addMovesToGame,
  concludeGame,
  abandonGame,
} from '@/app/actions/gameActions';
import {
  clearCachedGameSession,
  readCachedGameSession,
  reconcileCachedWithDb,
  updateCachedGameId,
} from '@/lib/session-cache';
import { computeWinner, type useOthelloPersistence } from '@/hooks/use-othello-persistence';
import type { useToast } from '@/hooks/use-toast';

export interface RestorableSessionParams {
  restoredGameId: string | null;
  gameMode: 'playerVsAi' | 'aiVsAi';
  userPlayer: Player | null;
  difficulty?: number;
  aiDifficulties?: { ai1: number; ai2: number };
  moveHistory: MoveHistoryItem[];
  status: 'in_progress' | 'completed' | 'abandoned';
}

interface UseSessionRecoveryOptions {
  gameState: 'menu' | 'playing' | 'gameOver';
  persistence: ReturnType<typeof useOthelloPersistence>;
  applyRestoredSession: (params: RestorableSessionParams) => ReconstructedGameState;
  toast: ReturnType<typeof useToast>['toast'];
}

export function useSessionRecovery({
  gameState,
  persistence,
  applyRestoredSession,
  toast,
}: UseSessionRecoveryOptions) {
  const [isSavedGamesOpen, setIsSavedGamesOpen] = useState(false);
  const [loadingSavedGame, setLoadingSavedGame] = useState(false);
  const [activeGames, setActiveGames] = useState<GameSummary[]>([]);
  const hasAttemptedRecoveryRef = useRef(false);

  const {
    activeGameIdRef, gameSessionRef, boardGenerationRef,
    concludedGameIdRef, setGameId, enqueueDbOp, syncAbandon,
  } = persistence;

  const refreshActiveGames = useCallback(async () => {
    const res = await listActiveGames(5);
    if (res.success) {
      setActiveGames(res.games);
    }
  }, []);

  const loadGameById = useCallback(
    async (targetGameId: string) => {
      const trimmedId = targetGameId.trim();
      if (!trimmedId) return;

      setLoadingSavedGame(true);
      try {
        const result = await getGameById(trimmedId);
        if (!result.success) {
          toast({ title: 'Could Not Load Game', description: result.message, variant: 'destructive' });
          return;
        }

        const loaded: SerializedGameDocument = result.game;
        const previousGameId = activeGameIdRef.current;
        const shouldAbandon =
          gameState === 'playing' && previousGameId && previousGameId !== loaded._id;

        gameSessionRef.current += 1;
        boardGenerationRef.current += 1;
        if (shouldAbandon && previousGameId) syncAbandon(previousGameId);

        const reconstructed = applyRestoredSession({
          restoredGameId: loaded._id,
          gameMode: loaded.gameMode,
          userPlayer: loaded.userPlayer ?? null,
          difficulty: loaded.difficulty,
          aiDifficulties: loaded.aiDifficulties,
          moveHistory: loaded.moveHistory,
          status: loaded.status,
        });
        setIsSavedGamesOpen(false);
        toast({
          title: reconstructed.isGameOver ? 'Completed Game Loaded' : 'Game Resumed',
          description: `Loaded ${loaded.moveHistory.length} moves from MongoDB.`,
        });
      } catch (error) {
        console.error('Failed to load game:', error);
        toast({
          title: 'Load Failed',
          description: 'Could not reconstruct game state from database.',
          variant: 'destructive',
        });
      } finally {
        setLoadingSavedGame(false);
      }
    },
    [activeGameIdRef, applyRestoredSession, boardGenerationRef, gameSessionRef, gameState, syncAbandon, toast]
  );

  useEffect(() => {
    if (typeof window === 'undefined' || hasAttemptedRecoveryRef.current) return;
    hasAttemptedRecoveryRef.current = true;

    const initialGameId = new URLSearchParams(window.location.search).get('gameId');
    if (initialGameId) {
      loadGameById(initialGameId);
      return;
    }

    const cached = readCachedGameSession();
    if (!cached || cached.status !== 'in_progress') {
      refreshActiveGames();
      return;
    }

    const mountToken = gameSessionRef.current;

    const recoverHangingGame = async () => {
      if (cached.gameId) {
        const dbResult = await getGameById(cached.gameId);
        if (gameSessionRef.current !== mountToken) return;

        if (dbResult.success) {
          const plan = reconcileCachedWithDb(cached, dbResult.game);
          if (plan.action === 'clear') {
            clearCachedGameSession();
            refreshActiveGames();
            return;
          }

          gameSessionRef.current += 1;
          boardGenerationRef.current += 1;
          const activeToken = gameSessionRef.current;
          const reconstructed = applyRestoredSession({
            restoredGameId: plan.game._id,
            gameMode: plan.game.gameMode,
            userPlayer: plan.game.userPlayer ?? null,
            difficulty: plan.game.difficulty,
            aiDifficulties: plan.game.aiDifficulties,
            moveHistory: plan.moveHistory,
            status: plan.game.status,
          });

          if (plan.missingMovesToSync.length > 0 || reconstructed.isGameOver) {
            enqueueDbOp(async () => {
              if (gameSessionRef.current !== activeToken) return;
              if (plan.missingMovesToSync.length > 0) {
                await addMovesToGame(plan.game._id, plan.missingMovesToSync);
              }
              if (reconstructed.isGameOver && concludedGameIdRef.current !== plan.game._id) {
                concludedGameIdRef.current = plan.game._id;
                await concludeGame(plan.game._id, {
                  winner: computeWinner(reconstructed.score),
                  finalScore: reconstructed.score,
                });
              }
            });
          }

          toast({
            title: 'Resumed Previous Game',
            description:
              plan.missingMovesToSync.length > 0
                ? `Recovered ${plan.missingMovesToSync.length} unsaved move(s) and synced with MongoDB.`
                : `Restored your in-progress match (${plan.moveHistory.length} moves) from MongoDB.`,
          });
          return;
        }

        if (dbResult.message === 'Game not found.' || dbResult.message === 'Invalid game ID.') {
          clearCachedGameSession();
          refreshActiveGames();
          return;
        }

        gameSessionRef.current += 1;
        boardGenerationRef.current += 1;
        applyRestoredSession({
          restoredGameId: cached.gameId,
          gameMode: cached.gameMode,
          userPlayer: cached.userPlayer,
          difficulty: cached.difficulty,
          aiDifficulties: { ai1: cached.ai1Difficulty, ai2: cached.ai2Difficulty },
          moveHistory: cached.moveHistory,
          status: 'in_progress',
        });
        toast({
          title: 'Resumed Cached Game',
          description: 'Restored your in-progress game from browser cache.',
        });
        return;
      }

      gameSessionRef.current += 1;
      boardGenerationRef.current += 1;
      const activeToken = gameSessionRef.current;
      const reconstructed = applyRestoredSession({
        restoredGameId: null,
        gameMode: cached.gameMode,
        userPlayer: cached.userPlayer,
        difficulty: cached.difficulty,
        aiDifficulties: { ai1: cached.ai1Difficulty, ai2: cached.ai2Difficulty },
        moveHistory: cached.moveHistory,
        status: 'in_progress',
      });

      enqueueDbOp(async () => {
        const created = await createGame({
          gameMode: cached.gameMode,
          userPlayer: cached.userPlayer,
          ...(cached.gameMode === 'playerVsAi' && { difficulty: cached.difficulty }),
          ...(cached.gameMode === 'aiVsAi' && {
            aiDifficulties: { ai1: cached.ai1Difficulty, ai2: cached.ai2Difficulty },
          }),
        });
        if (!created.success || !created.gameId) return;
        if (gameSessionRef.current !== activeToken) {
          await abandonGame(created.gameId);
          return;
        }

        activeGameIdRef.current = created.gameId;
        setGameId(created.gameId);
        if (!reconstructed.isGameOver) updateCachedGameId(created.gameId);
        if (cached.moveHistory.length > 0) await addMovesToGame(created.gameId, cached.moveHistory);
        if (reconstructed.isGameOver && concludedGameIdRef.current !== created.gameId) {
          concludedGameIdRef.current = created.gameId;
          await concludeGame(created.gameId, {
            winner: computeWinner(reconstructed.score),
            finalScore: reconstructed.score,
          });
        }
      });

      toast({
        title: 'Resumed Previous Game',
        description: 'Restored your in-progress match and linked it to MongoDB.',
      });
    };

    recoverHangingGame();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    isSavedGamesOpen,
    setIsSavedGamesOpen,
    loadingSavedGame,
    activeGames,
    refreshActiveGames,
    loadGameById,
  };
}
