'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import type { BoardState, GameMode, Move, Player } from '@/types/othello';
import type { RoomPlayers, SerializedGameDocument } from '@/lib/models';
import { createInitialBoard, getFlipsForMove, getScore, getValidMoves } from '@/lib/othello';
import {
  advanceGameWithMove, createInitialHistory, reconstructGameFromMoveHistory, type HistoryEntry,
} from '@/lib/game-history';
import {
  clearCachedGameSession, getOrCreateClientId, recordBrowserGameId,
  toPersistedMoveHistory, writeCachedGameSession,
} from '@/lib/session-cache';
import { createOnlineRoom as createOnlineRoomAction } from '@/app/actions/roomActions';
import { useOthelloPersistence } from '@/hooks/use-othello-persistence';
import { useSessionRecovery, type RestorableSessionParams } from '@/hooks/use-session-recovery';
import { useOthelloUndo } from '@/hooks/use-othello-undo';
import { useOnlineRoom } from '@/hooks/use-online-room';
import { useToast } from '@/hooks/use-toast';

export function useOthelloGame() {
  const { toast } = useToast();
  const persistence = useOthelloPersistence(toast);
  const {
    gameId, setGameId, activeGameIdRef, gameSessionRef,
    boardGenerationRef, concludedGameIdRef,
    syncNewGame, syncMovesAndConclusion, syncUndo, syncAbandon,
  } = persistence;

  const [board, setBoard] = useState<BoardState>(createInitialBoard);
  const [currentPlayer, setCurrentPlayer] = useState<Player>('black');
  const [userPlayer, setUserPlayer] = useState<Player | null>('black');
  const [score, setScore] = useState({ black: 2, white: 2 });
  const [gameState, setGameState] = useState<'menu' | 'playing' | 'gameOver'>('menu');
  const [gameMode, setGameMode] = useState<GameMode>('playerVsAi');
  const [history, setHistory] = useState<HistoryEntry[]>(createInitialHistory);
  const historyRef = useRef<HistoryEntry[]>(history);

  const [roomPlayers, setRoomPlayers] = useState<RoomPlayers | null>(null);
  const [isSpectator, setIsSpectator] = useState(false);
  const [difficulty, setDifficulty] = useState(1);
  const [ai1Difficulty, setAi1Difficulty] = useState(1);
  const [ai2Difficulty, setAi2Difficulty] = useState(1);
  const [validMoves, setValidMoves] = useState<Move[]>([]);
  const [aiIsThinking, setAiIsThinking] = useState(false);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [flippingPieces, setFlippingPieces] = useState<Move[]>([]);

  const applyBoardSnapshot = useCallback(
    (snap: {
      nextBoard: BoardState; nextHistory: HistoryEntry[]; nextPlayer: Player;
      nextLastMove: Move | null; nextScore: { black: number; white: number };
      nextValidMoves: Move[]; nextGameState: 'menu' | 'playing' | 'gameOver'; nextGameId: string | null;
    }) => {
      historyRef.current = snap.nextHistory;
      setBoard(snap.nextBoard);
      setHistory(snap.nextHistory);
      setCurrentPlayer(snap.nextPlayer);
      setLastMove(snap.nextLastMove);
      setScore(snap.nextScore);
      setValidMoves(snap.nextValidMoves);
      setGameState(snap.nextGameState);
      setGameId(snap.nextGameId);
      setAiIsThinking(false);
      setFlippingPieces([]);
    },
    [setGameId]
  );

  const applyRestoredSession = useCallback(
    (params: RestorableSessionParams) => {
      const reconstructed = reconstructGameFromMoveHistory(params.moveHistory, params.status);
      activeGameIdRef.current = params.restoredGameId;
      concludedGameIdRef.current = params.status === 'completed' ? params.restoredGameId : null;

      setGameMode(params.gameMode);
      setUserPlayer(params.userPlayer);
      setIsSpectator(Boolean(params.isSpectator));
      setRoomPlayers(params.roomPlayers ?? null);
      if (typeof params.difficulty === 'number') setDifficulty(params.difficulty);
      if (params.aiDifficulties) {
        setAi1Difficulty(params.aiDifficulties.ai1);
        setAi2Difficulty(params.aiDifficulties.ai2);
      }

      applyBoardSnapshot({
        nextBoard: reconstructed.board, nextHistory: reconstructed.history,
        nextPlayer: reconstructed.currentPlayer, nextLastMove: reconstructed.lastMove,
        nextScore: reconstructed.score,
        nextValidMoves: reconstructed.isGameOver ? [] : getValidMoves(reconstructed.board, reconstructed.currentPlayer),
        nextGameState: reconstructed.isGameOver ? 'gameOver' : 'playing',
        nextGameId: params.restoredGameId,
      });

      if (reconstructed.isGameOver) clearCachedGameSession();
      else {
        writeCachedGameSession({
          gameId: params.restoredGameId, gameMode: params.gameMode, userPlayer: params.userPlayer,
          difficulty: typeof params.difficulty === 'number' ? params.difficulty : difficulty,
          ai1Difficulty: params.aiDifficulties?.ai1 ?? ai1Difficulty,
          ai2Difficulty: params.aiDifficulties?.ai2 ?? ai2Difficulty,
          moveHistory: params.moveHistory,
        });
      }
      return reconstructed;
    },
    [activeGameIdRef, ai1Difficulty, ai2Difficulty, applyBoardSnapshot, concludedGameIdRef, difficulty]
  );

  const recovery = useSessionRecovery({ gameState, persistence, applyRestoredSession, toast });

  const handleRemoteRoomSync = useCallback(
    (remote: SerializedGameDocument) => {
      boardGenerationRef.current += 1;
      applyRestoredSession({
        restoredGameId: remote._id,
        gameMode: remote.gameMode,
        userPlayer,
        isSpectator,
        roomPlayers: remote.roomPlayers ?? null,
        moveHistory: remote.moveHistory,
        status: remote.status,
      });
    },
    [applyRestoredSession, boardGenerationRef, isSpectator, userPlayer]
  );

  useOnlineRoom({
    gameId, gameMode, gameState, moveCount: history.length - 1,
    roomPlayers, onRemoteRoomSync: handleRemoteRoomSync,
    onRoomPlayersChange: setRoomPlayers, toast,
  });

  // Flush active in-progress session before page hide / tab close
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const flushCache = () => {
      if (gameState !== 'playing') return;
      writeCachedGameSession({
        gameId: activeGameIdRef.current, gameMode, userPlayer,
        difficulty, ai1Difficulty, ai2Difficulty,
        moveHistory: toPersistedMoveHistory(historyRef.current),
      });
    };
    window.addEventListener('pagehide', flushCache);
    return () => window.removeEventListener('pagehide', flushCache);
  }, [activeGameIdRef, ai1Difficulty, ai2Difficulty, difficulty, gameMode, gameState, userPlayer]);

  const undo = useOthelloUndo({
    history, historyRef, gameState, gameMode, userPlayer, isSpectator, aiIsThinking,
    difficulty, ai1Difficulty, ai2Difficulty, activeGameIdRef, gameSessionRef,
    boardGenerationRef, concludedGameIdRef, setBoard, setCurrentPlayer, setLastMove,
    setHistory, setScore, setValidMoves, setGameState, syncUndo, toast,
  });

  const handlePlayerMove = useCallback(
    (move: Move) => {
      const priorMoveCount = historyRef.current.length - 1;
      const outcome = advanceGameWithMove(board, currentPlayer, move);
      const flipped = getFlipsForMove(board, currentPlayer, move.row, move.col);
      const finalScore = getScore(outcome.newBoard);

      setFlippingPieces(flipped.map((p) => ({ ...p })));
      setTimeout(() => setFlippingPieces([]), 500);
      boardGenerationRef.current += 1;

      const nextHistory = [...historyRef.current, ...outcome.newEntries];
      historyRef.current = nextHistory;
      setHistory(nextHistory);
      setBoard(outcome.newBoard);
      setLastMove(move);
      setScore(finalScore);
      setCurrentPlayer(outcome.nextPlayer);

      if (outcome.isGameOver) {
        setValidMoves([]);
        setGameState('gameOver');
        clearCachedGameSession();
      } else {
        setValidMoves(getValidMoves(outcome.newBoard, outcome.nextPlayer));
        writeCachedGameSession({
          gameId: activeGameIdRef.current, gameMode, userPlayer,
          difficulty, ai1Difficulty, ai2Difficulty, moveHistory: toPersistedMoveHistory(nextHistory),
        });
        if (outcome.skippedPlayer) {
          toast({ title: 'Turn Skipped', description: `No moves for ${outcome.skippedPlayer}. ${outcome.nextPlayer}'s turn.` });
        }
      }

      syncMovesAndConclusion(
        outcome.persistedMoves, outcome.isGameOver, finalScore,
        gameSessionRef.current, gameMode, priorMoveCount
      );
    },
    [
      activeGameIdRef, ai1Difficulty, ai2Difficulty, board, boardGenerationRef,
      currentPlayer, difficulty, gameMode, gameSessionRef, syncMovesAndConclusion, toast, userPlayer,
    ]
  );

  const handleCellClick = (move: Move) => {
    if (gameState !== 'playing' || isSpectator || aiIsThinking || gameMode === 'aiVsAi') return;
    if (currentPlayer !== userPlayer) return;
    if (!validMoves.some((m) => m.row === move.row && m.col === move.col)) return;
    handlePlayerMove(move);
  };

  const resetGame = () => {
    const prevId = activeGameIdRef.current;
    const wasPlaying = gameState === 'playing';
    gameSessionRef.current += 1;
    boardGenerationRef.current += 1;
    activeGameIdRef.current = null;
    concludedGameIdRef.current = null;

    const initialHistory = createInitialHistory();
    clearCachedGameSession();
    setIsSpectator(false);
    setRoomPlayers(null);
    applyBoardSnapshot({
      nextBoard: initialHistory[0].board, nextHistory: initialHistory, nextPlayer: 'black',
      nextLastMove: null, nextScore: getScore(initialHistory[0].board),
      nextValidMoves: [], nextGameState: 'menu', nextGameId: null,
    });
    if (prevId && wasPlaying) syncAbandon(prevId);
  };

  const startGame = async (mode: 'playerVsAi' | 'aiVsAi', player: Player | null) => {
    const prevId = activeGameIdRef.current;
    const wasPlaying = gameState === 'playing';
    gameSessionRef.current += 1;
    boardGenerationRef.current += 1;
    const token = gameSessionRef.current;
    activeGameIdRef.current = null;
    concludedGameIdRef.current = null;

    const initialHistory = createInitialHistory();
    setUserPlayer(player);
    setGameMode(mode);
    setIsSpectator(false);
    setRoomPlayers(null);
    applyBoardSnapshot({
      nextBoard: initialHistory[0].board, nextHistory: initialHistory, nextPlayer: 'black',
      nextLastMove: null, nextScore: getScore(initialHistory[0].board),
      nextValidMoves: getValidMoves(initialHistory[0].board, 'black'),
      nextGameState: 'playing', nextGameId: null,
    });
    writeCachedGameSession({
      gameId: null, gameMode: mode, userPlayer: player,
      difficulty, ai1Difficulty, ai2Difficulty, moveHistory: [],
    });
    syncNewGame(
      {
        gameMode: mode, userPlayer: player,
        ...(mode === 'playerVsAi' && { difficulty }),
        ...(mode === 'aiVsAi' && { aiDifficulties: { ai1: ai1Difficulty, ai2: ai2Difficulty } }),
      },
      prevId, wasPlaying, token
    );
  };

  const createOnlineRoom = async (hostColor: Player) => {
    const prevId = activeGameIdRef.current;
    const wasPlaying = gameState === 'playing';
    gameSessionRef.current += 1;
    boardGenerationRef.current += 1;
    if (prevId && wasPlaying) syncAbandon(prevId);

    const res = await createOnlineRoomAction(hostColor, getOrCreateClientId());
    if (!res.success) {
      toast({ title: 'Room Error', description: res.message, variant: 'destructive' });
      return;
    }
    recordBrowserGameId(res.roomId);
    applyRestoredSession({
      restoredGameId: res.roomId, gameMode: 'onlinePvP', userPlayer: res.assignedColor,
      isSpectator: false, roomPlayers: res.roomPlayers, moveHistory: [], status: 'in_progress',
    });
    toast({ title: 'Online Room Created', description: `Share Match ID ${res.roomId} with Player 2!` });
  };

  return {
    toast, board, currentPlayer, userPlayer, score, gameState, gameMode, setGameMode,
    history, gameId, roomPlayers, isSpectator, difficulty, setDifficulty,
    ai1Difficulty, setAi1Difficulty, ai2Difficulty, setAi2Difficulty,
    validMoves, aiIsThinking, setAiIsThinking, lastMove, flippingPieces, boardGenerationRef,
    startPlayerVsAiGame: (player: Player) => startGame('playerVsAi', player),
    startAiVsAiGame: () => startGame('aiVsAi', null),
    createOnlineRoom, joinOnlineRoomById: recovery.loadGameById,
    resetGame, handlePlayerMove, handleCellClick, ...undo, ...recovery,
  };
}
