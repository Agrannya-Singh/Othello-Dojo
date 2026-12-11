'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import type { GameMode, Player } from '@/types/othello';
import type { GameSummary, MoveHistoryItem, RoomPlayers, SerializedGameDocument } from '@/lib/models';
import type { ReconstructedGameState } from '@/lib/game-history';
import {
  getGameById, listBrowserGames, createGame, addMovesToGame, concludeGame, abandonGame,
} from '@/app/actions/gameActions';
import { joinOnlineRoom } from '@/app/actions/roomActions';
import {
  clearCachedGameSession, getBrowserGameIds, getOrCreateClientId, readCachedGameSession,
  reconcileCachedWithDb, recordBrowserGameId, removeBrowserGameId, updateCachedGameId,
} from '@/lib/session-cache';
import { computeWinner, type useOthelloPersistence } from '@/hooks/use-othello-persistence';
import type { useToast } from '@/hooks/use-toast';

export interface RestorableSessionParams {
  restoredGameId: string | null;
  gameMode: GameMode;
  userPlayer: Player | null;
  isSpectator?: boolean;
  roomPlayers?: RoomPlayers | null;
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
  const [isRecovering, setIsRecovering] = useState(false);
  const [activeGames, setActiveGames] = useState<GameSummary[]>([]);
  const hasAttemptedRecoveryRef = useRef(false);

  const {
    activeGameIdRef, gameSessionRef, boardGenerationRef,
    concludedGameIdRef, setGameId, enqueueDbOp, syncAbandon,
  } = persistence;

  const refreshActiveGames = useCallback(async () => {
    const clientId = getOrCreateClientId();
    const cachedIds = getBrowserGameIds();
    const res = await listBrowserGames(clientId, cachedIds, 'active', 5);
    if (res.success) {
      setActiveGames(res.games.filter((g) => g.moveCount > 0 || g.gameMode === 'onlinePvP'));
    }
  }, []);

  const loadGameById = useCallback(
    async (targetGameId: string) => {
      const trimmedId = targetGameId.trim();
      if (!trimmedId) return;

      setLoadingSavedGame(true);
      try {
        const clientId = getOrCreateClientId();
        const joinRes = await joinOnlineRoom(trimmedId, clientId);
        if (!joinRes.success) {
          toast({ title: 'Could Not Load Match', description: joinRes.message, variant: 'destructive' });
          return;
        }

        const loaded: SerializedGameDocument = joinRes.game;
        const previousGameId = activeGameIdRef.current;
        const shouldAbandon =
          gameState === 'playing' && previousGameId && previousGameId !== loaded._id;

        gameSessionRef.current += 1;
        boardGenerationRef.current += 1;
        if (shouldAbandon && previousGameId) syncAbandon(previousGameId);

        const isOnline = loaded.gameMode === 'onlinePvP';
        const isSpectator = isOnline && joinRes.assignedColor === null;
        const reconstructed = applyRestoredSession({
          restoredGameId: loaded._id,
          gameMode: loaded.gameMode,
          userPlayer: joinRes.assignedColor,
          isSpectator,
          roomPlayers: loaded.roomPlayers ?? null,
          difficulty: loaded.difficulty,
          aiDifficulties: loaded.aiDifficulties,
          moveHistory: loaded.moveHistory,
          status: loaded.status,
        });
        recordBrowserGameId(loaded._id);
        setIsSavedGamesOpen(false);
        toast({
          title: isOnline
            ? isSpectator
              ? 'Joined Room as Spectator'
              : `Joined Room as ${joinRes.assignedColor}`
            : reconstructed.isGameOver
            ? 'Completed Match Loaded'
            : 'Match Resumed',
          description: `Loaded ${loaded.moveHistory.length} moves from MongoDB.`,
        });
      } catch (error) {
        console.error('Failed to load match:', error);
        toast({ title: 'Load Failed', description: 'Could not reconstruct match state.', variant: 'destructive' });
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
      setIsRecovering(true);
      loadGameById(initialGameId).finally(() => setIsRecovering(false));
      return;
    }

    const cached = readCachedGameSession();
    if (!cached || cached.status !== 'in_progress') {
      refreshActiveGames();
      return;
    }

    const mountToken = gameSessionRef.current;

    const recoverHangingGame = async () => {
      setIsRecovering(true);
      try {
        if (cached.gameId) {
          const clientId = getOrCreateClientId();
          const dbResult =
            cached.gameMode === 'onlinePvP'
              ? await joinOnlineRoom(cached.gameId, clientId)
              : await getGameById(cached.gameId);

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
            recordBrowserGameId(plan.game._id);
            const assignedColor: Player | null =
              'assignedColor' in dbResult
                ? (dbResult.assignedColor as Player | null)
                : plan.game.userPlayer ?? null;

            const reconstructed = applyRestoredSession({
              restoredGameId: plan.game._id,
              gameMode: plan.game.gameMode,
              userPlayer: assignedColor,
              isSpectator: plan.game.gameMode === 'onlinePvP' && assignedColor === null,
              roomPlayers: plan.game.roomPlayers ?? null,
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
              title: 'Recovered Previous Match',
              description:
                plan.missingMovesToSync.length > 0
                  ? `Recovered ${plan.missingMovesToSync.length} unsaved move(s) and synced with MongoDB.`
                  : `Restored match ${plan.game._id.slice(-6)} (${plan.moveHistory.length} moves).`,
            });
            return;
          }

          if (
            dbResult.message === 'Game not found.' ||
            dbResult.message === 'Match / room not found.' ||
            dbResult.message.includes('Invalid')
          ) {
            clearCachedGameSession();
            removeBrowserGameId(cached.gameId);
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
          toast({ title: 'Resumed Cached Game', description: 'Restored match from browser cache.' });
          return;
        }

        if (cached.gameMode === 'onlinePvP') {
          clearCachedGameSession();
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
          const clientId = getOrCreateClientId();
          const created = await createGame({
            gameMode: cached.gameMode,
            userPlayer: cached.userPlayer,
            ownerClientId: clientId,
            ...(cached.gameMode === 'playerVsAi' && { difficulty: cached.difficulty }),
            ...(cached.gameMode === 'aiVsAi' && {
              aiDifficulties: { ai1: cached.ai1Difficulty, ai2: cached.ai2Difficulty },
            }),
          });
          if (!created.success || !created.gameId) return;
          if (gameSessionRef.current !== activeToken) {
            await abandonGame(created.gameId, clientId);
            return;
          }
          activeGameIdRef.current = created.gameId;
          setGameId(created.gameId);
          recordBrowserGameId(created.gameId);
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

        toast({ title: 'Recovered Previous Match', description: 'Restored and linked match to MongoDB.' });
      } finally {
        setIsRecovering(false);
      }
    };

    recoverHangingGame();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    isSavedGamesOpen,
    setIsSavedGamesOpen,
    loadingSavedGame,
    isRecovering,
    activeGames,
    refreshActiveGames,
    loadGameById,
  };
}
