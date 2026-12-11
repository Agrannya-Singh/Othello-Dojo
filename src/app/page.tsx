/**
 * @file page.tsx
 * @description The main component for the OthelloAI Dojo application.
 * It manages all game state and logic, handles user interactions, and orchestrates
 * the rendering of all UI components and server actions for game persistence.
 */
'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { Bot, BrainCircuit, Lightbulb, BarChart, Info, Undo, ListCollapse, Users, Trophy, RotateCcw, Settings, BookOpen, Cpu, History, Copy, Check } from 'lucide-react';
import type { BoardState, Player, Move } from '@/types/othello';
import { createInitialBoard, getValidMoves, applyMove, getScore, getOpponent, boardToString, getFlipsForMove } from '@/lib/othello';
import {
  advanceGameWithMove,
  computePlayerUndoCount,
  createInitialHistory,
  getLatestBoardMove,
  reconstructGameFromMoveHistory,
  type HistoryEntry,
} from '@/lib/game-history';
import {
  clearCachedGameSession,
  readCachedGameSession,
  reconcileCachedWithDb,
  toPersistedMoveHistory,
  updateCachedGameId,
  writeCachedGameSession,
} from '@/lib/session-cache';
import type { MoveHistoryItem, SerializedGameDocument } from '@/lib/models';
import OthelloBoard from '@/components/othello-board';
import GameInfoPanel from '@/components/game-info-panel';
import AiPanel from '@/components/ai-panel';
import SavedGamesDialog from '@/components/saved-games-dialog';
import { visualizeAiDecision } from '@/ai/flows/real-time-decision-visualization';
import { analyzeGame } from '@/ai/flows/game-analysis';
import type { AnalyzeGameOutput } from '@/ai/flows/game-analysis';
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { minimax } from '@/lib/minimax';
import { getCnnModelMove, preloadCnnModel } from '@/lib/cnn-model';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Loader2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
// Server actions for full MongoDB game lifecycle persistence & retrieval.
import {
  createGame,
  addMovesToGame,
  undoMovesInGame,
  concludeGame,
  getGameById,
  abandonGame,
} from '@/app/actions/gameActions';

const rowLabels = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

export default function Home() {
  // Core Game State
  const [board, setBoard] = useState<BoardState>(createInitialBoard());
  const [currentPlayer, setCurrentPlayer] = useState<Player>('black');
  const [userPlayer, setUserPlayer] = useState<Player | null>('black');
  const [score, setScore] = useState({ black: 2, white: 2 });
  const [gameState, setGameState] = useState<'menu' | 'playing' | 'gameOver'>('menu');
  const [gameMode, setGameMode] = useState<'playerVsAi' | 'aiVsAi'>('playerVsAi');
  const [history, setHistory] = useState<HistoryEntry[]>(() => createInitialHistory());

  /**
   * @state {string | null} gameId - The MongoDB document _id for the current game session.
   * This is crucial for persisting moves, syncing undo/skips, and concluding the game.
   */
  const [gameId, setGameId] = useState<string | null>(null);
  const [isSavedGamesOpen, setIsSavedGamesOpen] = useState(false);
  const [loadingSavedGame, setLoadingSavedGame] = useState(false);
  const [copiedGameId, setCopiedGameId] = useState(false);

  // Refs for sequential MongoDB ordering and preventing async AI/DB stale writes across game transitions.
  const activeGameIdRef = useRef<string | null>(null);
  const dbQueueRef = useRef<Promise<void>>(Promise.resolve());
  const gameSessionRef = useRef(0);
  const boardGenerationRef = useRef(0);
  const concludedGameIdRef = useRef<string | null>(null);
  const historyRef = useRef<HistoryEntry[]>(history);

  // Difficulty State
  const [difficulty, setDifficulty] = useState(1);
  const [ai1Difficulty, setAi1Difficulty] = useState(1);
  const [ai2Difficulty, setAi2Difficulty] = useState(1);

  // UI & Interaction State
  const [validMoves, setValidMoves] = useState<Move[]>([]);
  const [aiIsThinking, setAiIsThinking] = useState(false);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [flippingPieces, setFlippingPieces] = useState<Move[]>([]);
  const { toast } = useToast();

  // AI Feature State
  const [suggestion, setSuggestion] = useState<{ move: Move; rationale: string } | null>(null);
  const [suggestionLoading, setSuggestionLoading] = useState(false);
  const [visualization, setVisualization] = useState<{ explanation: string } | null>(null);
  const [visualizationLoading, setVisualizationLoading] = useState(false);
  const [isReviewDialogOpen, setIsReviewDialogOpen] = useState(false);
  const [gameAnalysis, setGameAnalysis] = useState<AnalyzeGameOutput | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);

  // Advanced Undo State
  const [showAdvancedUndo, setShowAdvancedUndo] = useState(false);
  const [undoMoveCount, setUndoMoveCount] = useState(1);

  // Preload model weights in the browser on page load
  useEffect(() => {
    preloadCnnModel();
  }, []);

  const playSound = (sound: 'place' | 'flip') => {
    // Sound logic can be re-enabled here if needed.
  };

  /**
   * Enqueues a MongoDB Server Action sequentially so createGame, move appends,
   * undo syncs, and game conclusion always execute in strict FIFO order.
   */
  const enqueueDbOp = useCallback((task: () => Promise<void>) => {
    const next = dbQueueRef.current.then(task, task);
    dbQueueRef.current = next;
    return next;
  }, []);

  /**
   * Restores React board, history, and game metadata from a MongoDB or cached move sequence.
   */
  const applyRestoredSession = useCallback(
    (params: {
      restoredGameId: string | null;
      gameMode: 'playerVsAi' | 'aiVsAi';
      userPlayer: Player | null;
      difficulty?: number;
      aiDifficulties?: { ai1: number; ai2: number };
      moveHistory: MoveHistoryItem[];
      status: 'in_progress' | 'completed' | 'abandoned';
    }) => {
      const reconstructed = reconstructGameFromMoveHistory(params.moveHistory, params.status);

      activeGameIdRef.current = params.restoredGameId;
      concludedGameIdRef.current = params.status === 'completed' ? params.restoredGameId : null;
      historyRef.current = reconstructed.history;

      setGameId(params.restoredGameId);
      setGameMode(params.gameMode);
      setUserPlayer(params.userPlayer);
      if (typeof params.difficulty === 'number') {
        setDifficulty(params.difficulty);
      }
      if (params.aiDifficulties) {
        setAi1Difficulty(params.aiDifficulties.ai1);
        setAi2Difficulty(params.aiDifficulties.ai2);
      }

      setBoard(reconstructed.board);
      setHistory(reconstructed.history);
      setCurrentPlayer(reconstructed.currentPlayer);
      setLastMove(reconstructed.lastMove);
      setScore(reconstructed.score);
      setValidMoves(
        reconstructed.isGameOver
          ? []
          : getValidMoves(reconstructed.board, reconstructed.currentPlayer)
      );
      setGameState(reconstructed.isGameOver ? 'gameOver' : 'playing');
      setAiIsThinking(false);
      setSuggestion(null);
      setVisualization(null);
      setGameAnalysis(null);
      setFlippingPieces([]);
      setIsSavedGamesOpen(false);

      if (reconstructed.isGameOver) {
        clearCachedGameSession();
      } else {
        writeCachedGameSession({
          gameId: params.restoredGameId,
          gameMode: params.gameMode,
          userPlayer: params.userPlayer,
          difficulty: typeof params.difficulty === 'number' ? params.difficulty : difficulty,
          ai1Difficulty: params.aiDifficulties?.ai1 ?? ai1Difficulty,
          ai2Difficulty: params.aiDifficulties?.ai2 ?? ai2Difficulty,
          moveHistory: params.moveHistory,
        });
      }

      return reconstructed;
    },
    [ai1Difficulty, ai2Difficulty, difficulty]
  );

  /**
   * Loads and reconstructs a saved game session from MongoDB via `getGameById`.
   */
  const handleLoadGameById = useCallback(async (targetGameId: string) => {
    const trimmedId = targetGameId.trim();
    if (!trimmedId) return;

    setLoadingSavedGame(true);
    try {
      const result = await getGameById(trimmedId);
      if (!result.success) {
        toast({
          title: "Could Not Load Game",
          description: result.message,
          variant: "destructive",
        });
        return;
      }

      const loaded: SerializedGameDocument = result.game;
      const previousGameId = activeGameIdRef.current;
      const shouldAbandonPrevious =
        gameState === 'playing' && previousGameId && previousGameId !== loaded._id;

      gameSessionRef.current += 1;
      boardGenerationRef.current += 1;

      if (shouldAbandonPrevious && previousGameId) {
        enqueueDbOp(async () => {
          await abandonGame(previousGameId);
        });
      }

      const reconstructed = applyRestoredSession({
        restoredGameId: loaded._id,
        gameMode: loaded.gameMode,
        userPlayer: loaded.userPlayer ?? null,
        difficulty: loaded.difficulty,
        aiDifficulties: loaded.aiDifficulties,
        moveHistory: loaded.moveHistory,
        status: loaded.status,
      });

      toast({
        title: reconstructed.isGameOver ? "Completed Game Loaded" : "Game Resumed",
        description: `Loaded ${loaded.moveHistory.length} moves from MongoDB.`,
      });
    } finally {
      setLoadingSavedGame(false);
    }
  }, [applyRestoredSession, enqueueDbOp, gameState, toast]);

  // Recover either an explicit `/?gameId=` link or a hanging in-progress browser session married to MongoDB
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const initialGameId = params.get('gameId');
    if (initialGameId) {
      handleLoadGameById(initialGameId);
      return;
    }

    const cached = readCachedGameSession();
    if (!cached || cached.status !== 'in_progress') {
      return;
    }

    const mountSessionToken = gameSessionRef.current;

    const recoverHangingGame = async () => {
      if (cached.gameId) {
        const dbResult = await getGameById(cached.gameId);
        if (gameSessionRef.current !== mountSessionToken) {
          return;
        }

        if (dbResult.success) {
          const plan = reconcileCachedWithDb(cached, dbResult.game);
          if (plan.action === 'clear') {
            clearCachedGameSession();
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
                const winner: Player | 'draw' =
                  reconstructed.score.black > reconstructed.score.white
                    ? 'black'
                    : reconstructed.score.white > reconstructed.score.black
                    ? 'white'
                    : 'draw';
                await concludeGame(plan.game._id, { winner, finalScore: reconstructed.score });
              }
            });
          }

          toast({
            title: "Resumed Previous Game",
            description:
              plan.missingMovesToSync.length > 0
                ? `Recovered ${plan.missingMovesToSync.length} unsaved move(s) and synced with MongoDB.`
                : `Restored your in-progress match (${plan.moveHistory.length} moves) from MongoDB.`,
          });
          return;
        }

        if (
          dbResult.message === 'Game not found.' ||
          dbResult.message === 'Invalid game ID.'
        ) {
          clearCachedGameSession();
          return;
        }

        // Transient DB connectivity issue: resume from browser cache without dropping the game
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
          title: "Resumed Cached Game",
          description: "Restored your in-progress game from browser cache.",
        });
        return;
      }

      // Hanging game had not yet received a MongoDB ID before tab closed: restore and persist to MongoDB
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
        if (!reconstructed.isGameOver) {
          updateCachedGameId(created.gameId);
        }

        if (cached.moveHistory.length > 0) {
          await addMovesToGame(created.gameId, cached.moveHistory);
        }
        if (reconstructed.isGameOver && concludedGameIdRef.current !== created.gameId) {
          concludedGameIdRef.current = created.gameId;
          const winner: Player | 'draw' =
            reconstructed.score.black > reconstructed.score.white
              ? 'black'
              : reconstructed.score.white > reconstructed.score.black
              ? 'white'
              : 'draw';
          await concludeGame(created.gameId, { winner, finalScore: reconstructed.score });
        }
      });

      toast({
        title: "Resumed Previous Game",
        description: "Restored your in-progress match and linked it to MongoDB.",
      });
    };

    recoverHangingGame();
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Processes a player or AI move, resolves immediate turn-skips or game-over
   * state, updates local history, and atomically persists move(s) to MongoDB.
   * @param {Move} move - The move to be executed.
   */
  const handlePlayerMove = useCallback((move: Move) => {
    const outcome = advanceGameWithMove(board, currentPlayer, move);
    const flipped = getFlipsForMove(board, currentPlayer, move.row, move.col);
    const finalScore = getScore(outcome.newBoard);

    setFlippingPieces(flipped.map(p => ({ ...p })));
    setTimeout(() => setFlippingPieces([]), 500);

    playSound('place');
    if (flipped.length > 0) {
      setTimeout(() => playSound('flip'), 200);
    }

    boardGenerationRef.current += 1;
    const nextHistory = [...historyRef.current, ...outcome.newEntries];
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    setBoard(outcome.newBoard);
    setLastMove(move);
    setScore(finalScore);
    setCurrentPlayer(outcome.nextPlayer);
    setSuggestion(null);

    if (outcome.isGameOver) {
      setValidMoves([]);
      setGameState('gameOver');
      clearCachedGameSession();
    } else {
      setValidMoves(getValidMoves(outcome.newBoard, outcome.nextPlayer));
      writeCachedGameSession({
        gameId: activeGameIdRef.current,
        gameMode,
        userPlayer,
        difficulty,
        ai1Difficulty,
        ai2Difficulty,
        moveHistory: toPersistedMoveHistory(nextHistory),
      });
      if (outcome.skippedPlayer) {
        toast({
          title: "Turn Skipped",
          description: `No valid moves for ${outcome.skippedPlayer}. ${outcome.nextPlayer}'s turn.`,
        });
      }
    }

    const sessionToken = gameSessionRef.current;
    enqueueDbOp(async () => {
      const currentDbGameId = activeGameIdRef.current;
      if (!currentDbGameId || gameSessionRef.current !== sessionToken) {
        if (outcome.isGameOver) {
          const winner: Player | 'draw' =
            finalScore.black > finalScore.white
              ? 'black'
              : finalScore.white > finalScore.black
              ? 'white'
              : 'draw';
          toast({ title: "Game Over!", description: `Winner: ${winner}.` });
        }
        return;
      }

      const moveResult = await addMovesToGame(currentDbGameId, outcome.persistedMoves);
      if (!moveResult.success) {
        toast({ title: "Save Error", description: "The last move could not be saved.", variant: "destructive" });
      }

      if (outcome.isGameOver && concludedGameIdRef.current !== currentDbGameId) {
        concludedGameIdRef.current = currentDbGameId;
        const winner: Player | 'draw' =
          finalScore.black > finalScore.white
            ? 'black'
            : finalScore.white > finalScore.black
            ? 'white'
            : 'draw';

        const concludeResult = await concludeGame(currentDbGameId, { winner, finalScore });
        if (concludeResult.success) {
          toast({ title: "Game Over!", description: `Winner: ${winner}. Game result saved.` });
        } else {
          toast({ title: "Save Failed", description: concludeResult.message, variant: "destructive" });
        }
      }
    });
  }, [ai1Difficulty, ai2Difficulty, board, currentPlayer, difficulty, enqueueDbOp, gameMode, toast, userPlayer]);

  /**
   * Handles user clicks on the Othello board cells, validating and executing the move.
   * @param {Move} move - The cell coordinates that were clicked.
   */
  const handleCellClick = (move: Move) => {
    if (gameState !== 'playing' || currentPlayer !== userPlayer || aiIsThinking || gameMode === 'aiVsAi') return;
    const isMoveValid = validMoves.some(m => m.row === move.row && m.col === move.col);
    if (!isMoveValid) return;

    handlePlayerMove(move);
  };

  /**
   * Resets the entire game state to its initial default values.
   * Marks any active in-progress database session as abandoned and clears `gameId`.
   */
  const resetGame = () => {
    const previousGameId = activeGameIdRef.current;
    const wasPlaying = gameState === 'playing';

    gameSessionRef.current += 1;
    boardGenerationRef.current += 1;
    activeGameIdRef.current = null;
    concludedGameIdRef.current = null;

    const initialHistory = createInitialHistory();
    const initialBoard = initialHistory[0].board;
    historyRef.current = initialHistory;
    clearCachedGameSession();
    setBoard(initialBoard);
    setCurrentPlayer('black');
    setScore(getScore(initialBoard));
    setValidMoves([]);
    setAiIsThinking(false);
    setGameState('menu');
    setSuggestion(null);
    setVisualization(null);
    setLastMove(null);
    setFlippingPieces([]);
    setHistory(initialHistory);
    setGameAnalysis(null);
    setGameId(null);

    if (previousGameId && wasPlaying) {
      enqueueDbOp(async () => {
        await abandonGame(previousGameId);
      });
    }
  };

  /**
   * Initializes a new game session. Resets local state and enqueues `createGame`
   * so all subsequent moves and undo operations share the resolved MongoDB `_id`.
   * @param {'playerVsAi' | 'aiVsAi'} mode - The selected game mode.
   * @param {Player | null} player - The color the user chose to play as, if applicable.
   */
  const startGame = async (mode: 'playerVsAi' | 'aiVsAi', player: Player | null) => {
    const previousGameId = activeGameIdRef.current;
    const wasPlaying = gameState === 'playing';

    gameSessionRef.current += 1;
    boardGenerationRef.current += 1;
    const sessionToken = gameSessionRef.current;
    activeGameIdRef.current = null;
    concludedGameIdRef.current = null;

    const initialHistory = createInitialHistory();
    const initialBoard = initialHistory[0].board;
    historyRef.current = initialHistory;
    setBoard(initialBoard);
    setCurrentPlayer('black');
    setScore(getScore(initialBoard));
    setValidMoves(getValidMoves(initialBoard, 'black'));
    setAiIsThinking(false);
    setGameState('playing');
    setHistory(initialHistory);
    setGameAnalysis(null);
    setSuggestion(null);
    setVisualization(null);
    setLastMove(null);
    setFlippingPieces([]);
    setUserPlayer(player);
    setGameMode(mode);
    setGameId(null);

    writeCachedGameSession({
      gameId: null,
      gameMode: mode,
      userPlayer: player,
      difficulty,
      ai1Difficulty,
      ai2Difficulty,
      moveHistory: [],
    });

    // Prepare settings for the new game document.
    const gameSettings = {
      gameMode: mode,
      userPlayer: player,
      ...(mode === 'playerVsAi' && { difficulty }),
      ...(mode === 'aiVsAi' && { aiDifficulties: { ai1: ai1Difficulty, ai2: ai2Difficulty } }),
    };

    // Create the game document in MongoDB via the sequential queue.
    enqueueDbOp(async () => {
      if (previousGameId && wasPlaying) {
        await abandonGame(previousGameId);
      }

      const result = await createGame(gameSettings);
      if (result.success && result.gameId) {
        if (gameSessionRef.current !== sessionToken) {
          await abandonGame(result.gameId);
          return;
        }
        activeGameIdRef.current = result.gameId;
        setGameId(result.gameId);
        updateCachedGameId(result.gameId);
        toast({ title: "New Game Started", description: "Game session is being saved." });
      } else if (gameSessionRef.current === sessionToken) {
        toast({ title: "Database Error", description: "Could not create a new game record.", variant: "destructive" });
      }
    });
  };

  const startPlayerVsAiGame = async (player: Player) => startGame('playerVsAi', player);
  const startAiVsAiGame = async () => startGame('aiVsAi', null);

  const handleSuggestMove = async () => {
    if (gameMode === 'aiVsAi' || !userPlayer) return;
    setSuggestionLoading(true);
    setSuggestion(null);

    try {
      if (difficulty === 6) {
        const { move, rationale } = await getCnnModelMove(board, currentPlayer);
        if (move) {
          setSuggestion({ move, rationale });
          const moveString = `${rowLabels[move.row]}${move.col + 1}`;
          toast({ title: "Trained Model Suggestion", description: `ResNet-8 CNN V3 suggests moving to ${moveString}.` });
        } else {
          toast({ title: "No Suggestion Available", description: "There are no valid moves to suggest.", variant: "destructive" });
        }
      } else {
        const { move } = minimax(board, difficulty, true, currentPlayer);
        if (move) {
          const moveString = `${rowLabels[move.row]}${move.col + 1}`;
          const rationale = `The optimal move is ${moveString}. This move maximizes your score based on the AI's analysis.`;
          setSuggestion({ move, rationale });
          toast({ title: "AI Suggestion", description: `The AI suggests moving to ${moveString}.` });
        } else {
          toast({ title: "No Suggestion Available", description: "There are no valid moves to suggest.", variant: "destructive" });
        }
      }
    } catch (error) {
      console.error("Error getting move suggestion:", error);
      toast({ title: "Error", description: "Could not get a move suggestion.", variant: "destructive" });
    } finally {
      setSuggestionLoading(false);
    }
  };

  const handleVisualize = async () => {
    setVisualizationLoading(true);
    setVisualization(null);
    try {
      const opponent = gameMode === 'playerVsAi' && userPlayer ? getOpponent(userPlayer) : 'white';
      const currentScore = getScore(board);
      const possibleMoves = getValidMoves(board, opponent).map(move => {
        const tempBoard = applyMove(board, opponent, move.row, move.col);
        const newScore = getScore(tempBoard);
        return { row: move.row, col: move.col, score: newScore[opponent] - currentScore[opponent] };
      });

      const response = await visualizeAiDecision({ boardState: boardToString(board), possibleMoves });
      setVisualization(response);
      toast({ title: "AI Decision Visualization", description: "The AI's thought process has been visualized." });
    } catch (error) {
      console.error("Error visualizing decision:", error);
      toast({ title: "Error", description: "Could not visualize AI decision.", variant: "destructive" });
    } finally {
      setVisualizationLoading(false);
    }
  };

  const handleReviewGame = async () => {
    if (history.length <= 1) return;
    setAnalysisLoading(true);
    setIsReviewDialogOpen(true);
    setGameAnalysis(null);

    try {
      const moveHistoryStr = history.slice(1).map((entry, index) =>
        `${index + 1}. ${entry.player} ${entry.move ? `${rowLabels[entry.move.row]}${entry.move.col + 1}` : 'Skipped'}`
      ).join(', ');

      const finalScore = getScore(board);
      const winner = finalScore.black > finalScore.white ? 'black' : finalScore.white > finalScore.black ? 'white' : 'draw';
      const finalScoreStr = `Black: ${finalScore.black}, White: ${finalScore.white}`;

      const response = await analyzeGame({ moveHistory: moveHistoryStr, winner, finalScore: finalScoreStr });
      setGameAnalysis(response);
    } catch (error) {
      console.error("Error analyzing game:", error);
      toast({ title: "Analysis Failed", description: "Could not get game analysis from the AI.", variant: "destructive" });
      setIsReviewDialogOpen(false);
    } finally {
      setAnalysisLoading(false);
    }
  };

  const runNewTrainingSession = () => {
    if (gameMode === 'playerVsAi' && userPlayer) {
      startPlayerVsAiGame(userPlayer);
    } else if (gameMode === 'aiVsAi') {
      startAiVsAiGame();
    }
    toast({ title: "New Training Session", description: "AI model game state reset." });
  };

  const handleUndo = (movesToUndo?: number, forceUndo: boolean = false) => {
    if (!forceUndo && (history.length < 2 || gameMode === 'aiVsAi')) {
      toast({ title: "Cannot Undo", description: "No moves to undo or action not allowed in AI vs AI mode.", variant: "destructive" });
      return;
    }

    const calculatedMovesToUndo =
      movesToUndo !== undefined
        ? movesToUndo
        : computePlayerUndoCount(history, userPlayer);

    if (calculatedMovesToUndo <= 0 || calculatedMovesToUndo >= history.length) {
      toast({ title: "Invalid Undo", description: "No valid moves available to undo.", variant: "destructive" });
      return;
    }

    const newHistory = history.slice(0, -calculatedMovesToUndo);
    const lastState = newHistory[newHistory.length - 1];
    if (!lastState) {
      return;
    }

    boardGenerationRef.current += 1;
    historyRef.current = newHistory;
    setBoard(lastState.board);
    setCurrentPlayer(lastState.nextPlayer);
    setLastMove(getLatestBoardMove(newHistory));
    setHistory(newHistory);
    setScore(getScore(lastState.board));
    setValidMoves(getValidMoves(lastState.board, lastState.nextPlayer));
    setSuggestion(null);
    setVisualization(null);

    writeCachedGameSession({
      gameId: activeGameIdRef.current,
      gameMode,
      userPlayer,
      difficulty,
      ai1Difficulty,
      ai2Difficulty,
      moveHistory: toPersistedMoveHistory(newHistory),
    });

    if (newHistory.length === 1) {
      toast({ title: "Game Reset", description: `Undid all ${calculatedMovesToUndo} moves. Game reset to initial state.` });
    } else {
      const moveText = calculatedMovesToUndo === 1 ? 'move' : 'moves';
      toast({ title: "Undo Successful", description: `Undid ${calculatedMovesToUndo} ${moveText}.` });
    }

    const sessionToken = gameSessionRef.current;
    enqueueDbOp(async () => {
      const currentDbGameId = activeGameIdRef.current;
      if (!currentDbGameId || gameSessionRef.current !== sessionToken) return;
      const result = await undoMovesInGame(currentDbGameId, calculatedMovesToUndo);
      if (!result.success) {
        toast({
          title: "Database Sync Warning",
          description: result.message || "Could not sync undo to MongoDB.",
          variant: "destructive",
        });
      }
    });
  };

  const handleAdvancedUndo = (moveCount: number) => {
    if (moveCount <= 0 || moveCount >= history.length) {
      toast({ title: "Invalid Input", description: `Please enter a number between 1 and ${history.length - 1}.`, variant: "destructive" });
      return;
    }
    handleUndo(moveCount, true);
  };

  const handleUndoAll = () => {
    if (history.length <= 1) {
      toast({ title: "No Moves to Undo", description: "Game is already at the initial state.", variant: "destructive" });
      return;
    }
    handleUndo(history.length - 1, true);
  };

  const aiPlayer = useMemo(() => {
    if (gameMode === 'playerVsAi' && userPlayer) {
      return getOpponent(userPlayer);
    }
    return null;
  }, [userPlayer, gameMode]);

  useEffect(() => {
    if (gameState !== 'playing' || aiIsThinking) return;

    const handleAiMove = async (aiDifficulty: number, aiColor: Player) => {
      const generation = boardGenerationRef.current;
      setAiIsThinking(true);
      const moves = getValidMoves(board, aiColor);
      if (moves.length > 0) {
        let bestMove: Move | null = null;
        if (aiDifficulty === 6) {
          const res = await getCnnModelMove(board, aiColor);
          bestMove = res.move;
        } else {
          const res = minimax(board, aiDifficulty, true, aiColor);
          bestMove = res.move;
        }
        if (boardGenerationRef.current !== generation) {
          setAiIsThinking(false);
          return;
        }
        if (bestMove) {
          handlePlayerMove(bestMove);
        }
      }
      setAiIsThinking(false);
    };

    if (gameMode === 'playerVsAi' && currentPlayer === aiPlayer) {
      handleAiMove(difficulty, aiPlayer);
    } else if (gameMode === 'aiVsAi') {
      const currentAiDifficulty = currentPlayer === 'black' ? ai1Difficulty : ai2Difficulty;
      handleAiMove(currentAiDifficulty, currentPlayer);
    }
  }, [gameState, currentPlayer, aiPlayer, aiIsThinking, board, difficulty, gameMode, ai1Difficulty, ai2Difficulty, handlePlayerMove]);

  const handleCopyGameId = async () => {
    if (!gameId || typeof navigator === 'undefined' || !navigator.clipboard) return;
    await navigator.clipboard.writeText(gameId);
    setCopiedGameId(true);
    setTimeout(() => setCopiedGameId(false), 1500);
  };

  const displayedSuggestion = suggestion && (
    <div className="text-sm p-3 bg-muted rounded-md space-y-1">
      <p><strong className="text-primary">Suggested Move:</strong> {`${rowLabels[suggestion.move.row]}${suggestion.move.col + 1}`}</p>
      <p className="font-code text-muted-foreground">{suggestion.rationale}</p>
    </div>
  );

  const canUndo =
    gameState === 'playing' &&
    !aiIsThinking &&
    gameMode === 'playerVsAi' &&
    currentPlayer === userPlayer &&
    computePlayerUndoCount(history, userPlayer) > 0;
  const canAdvancedUndo = gameState === 'playing' && history.length > 1 && !aiIsThinking;
  const availableMoves = history.length - 1;

  return (
    <div className="min-h-screen bg-background text-foreground p-4 sm:p-6 lg:p-8 font-body">
      <header className="mb-8 text-center">
        <div className="flex items-center justify-center gap-4">
          <Bot className="w-10 h-10 text-primary" />
          <h1 className="text-4xl sm:text-5xl font-bold font-headline tracking-tighter text-primary">
            OthelloAI Dojo
          </h1>
        </div>
        <p className="text-muted-foreground mt-2">Observe, Learn, and Play against a learning Othello AI.</p>
        <div className="mt-4 flex items-center justify-center gap-4">
          <Link href="/about" className="text-sm text-primary hover:underline flex items-center justify-center gap-1">
            <Info className="w-4 h-4" />
            About this App
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsSavedGamesOpen(true)}
            className="gap-1.5"
          >
            <History className="w-4 h-4" />
            Saved Games
          </Button>
        </div>
      </header>

      <main className="grid grid-cols-1 lg:grid-cols-12 gap-6 max-w-7xl mx-auto">
        <div className="lg:col-span-3 space-y-6">
          <GameInfoPanel
            gameState={gameState}
            gameMode={gameMode}
            onGameModeChange={setGameMode}
            currentPlayer={currentPlayer}
            score={score}
            onStartPlayerVsAi={startPlayerVsAiGame}
            onStartAiVsAi={startAiVsAiGame}
            userPlayer={userPlayer}
            aiIsThinking={aiIsThinking}
            difficulty={difficulty}
            onDifficultyChange={setDifficulty}
            ai1Difficulty={ai1Difficulty}
            onAi1DifficultyChange={setAi1Difficulty}
            ai2Difficulty={ai2Difficulty}
            onAi2DifficultyChange={setAi2Difficulty}
            onReviewGame={handleReviewGame}
            onResetGame={resetGame}
          />
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-lg font-medium flex items-center gap-2">
                <BrainCircuit className="w-5 h-5 text-primary" />
                AI Training
              </CardTitle>
            </CardHeader>
            <CardContent>
              <AiPanel
                onSuggestMove={handleSuggestMove}
                suggestion={displayedSuggestion}
                suggestionLoading={suggestionLoading}
                onVisualize={handleVisualize}
                visualization={visualization}
                visualizationLoading={visualizationLoading}
                onNewTraining={runNewTrainingSession}
                isPlayerTurn={gameMode === 'playerVsAi' && currentPlayer === userPlayer && gameState === 'playing'}
                gameMode={gameMode}
              />
            </CardContent>
          </Card>
        </div>

        <div className="lg:col-span-6">
          <OthelloBoard
            board={board}
            onCellClick={handleCellClick}
            validMoves={currentPlayer === userPlayer ? validMoves : []}
            player={userPlayer}
            suggestedMove={suggestion?.move ?? null}
            lastMove={lastMove}
            flippingPieces={flippingPieces}
          />
        </div>

        <div className="lg:col-span-3 space-y-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-lg font-medium flex items-center gap-2">
                <ListCollapse className="w-5 h-5 text-primary" />
                Move History
              </CardTitle>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => handleUndo()} disabled={!canUndo}>
                  <Undo className="mr-2 h-4 w-4" /> Undo
                </Button>
                <Popover open={showAdvancedUndo} onOpenChange={setShowAdvancedUndo}>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm" disabled={!canAdvancedUndo}>
                      <Settings className="mr-2 h-4 w-4" /> Advanced
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-80" align="end">
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <h4 className="font-medium leading-none">Advanced Undo Options</h4>
                        <p className="text-sm text-muted-foreground">Available moves to undo: {availableMoves}</p>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="undo-count">Number of moves to undo:</Label>
                        <Input
                          id="undo-count"
                          type="number"
                          min="1"
                          max={availableMoves}
                          value={undoMoveCount}
                          onChange={(e) => setUndoMoveCount(Math.max(1, Math.min(availableMoves, parseInt(e.target.value) || 1)))}
                          className="w-full"
                        />
                      </div>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={() => {
                            handleAdvancedUndo(undoMoveCount);
                            setShowAdvancedUndo(false);
                          }}
                          className="flex-1"
                        >
                          Undo {undoMoveCount} {undoMoveCount === 1 ? 'Move' : 'Moves'}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            handleUndoAll();
                            setShowAdvancedUndo(false);
                          }}
                          className="flex-1"
                        >
                          <RotateCcw className="mr-2 h-4 w-4" />
                          Undo All
                        </Button>
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
              </div>
            </CardHeader>
            <CardContent>
              <div className="mb-3 flex flex-col gap-1 text-xs text-muted-foreground">
                <div>Total moves: {availableMoves} | Current player: {currentPlayer}</div>
                {gameId && (
                  <div className="flex items-center justify-between gap-2 rounded bg-muted/50 px-2 py-1 font-mono text-[11px]">
                    <span className="truncate" title={gameId}>DB ID: {gameId}</span>
                    <button
                      type="button"
                      onClick={handleCopyGameId}
                      className="text-primary hover:opacity-80 shrink-0"
                      title="Copy MongoDB Game ID"
                    >
                      {copiedGameId ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                )}
              </div>
              <ScrollArea className="h-48 w-full">
                <div className="space-y-2 font-code text-sm">
                  {history.slice(1).map((entry, index) => (
                    <div key={index} className="flex gap-4 p-1 rounded-md bg-muted/50 items-center">
                      <span className="font-bold w-6 text-right">{index + 1}.</span>
                      <div className="flex items-center gap-1">
                        <div className={`w-3 h-3 rounded-full ${entry.player === 'black' ? 'bg-black' : 'bg-white border'}`} />
                        <span className="capitalize w-14">{entry.player}</span>
                      </div>
                      <span className={!entry.move ? 'italic text-muted-foreground' : undefined}>
                        {entry.move ? `${rowLabels[entry.move.row]}${entry.move.col + 1}` : 'Skipped'}
                      </span>
                    </div>
                  ))}
                  {history.length <= 1 && (
                    <p className="text-muted-foreground text-center p-4">No moves yet.</p>
                  )}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-lg font-medium flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-primary" />
                Neural Architecture & ONNX Deployment
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="p-3 bg-muted/50 rounded-lg space-y-1">
                <h4 className="font-semibold text-primary flex items-center gap-1.5">
                  <BrainCircuit className="w-4 h-4" />
                  David et al. (AlphaZero) Architecture
                </h4>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  Based on the neural network design established by David et al. (DeepMind AlphaZero). It features an 8-residual-block Convolutional Neural Network (ResNet-8) with dual prediction heads: a <strong>Policy Head</strong> (64 logit outputs for move selection) and a <strong>Value Head</strong> (board evaluation).
                </p>
              </div>

              <div className="p-3 bg-muted/50 rounded-lg space-y-1">
                <h4 className="font-semibold text-primary flex items-center gap-1.5">
                  <Cpu className="w-4 h-4" />
                  Client-Side ONNX Web Execution
                </h4>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  PyTorch model weights are stored in ONNX format (<code className="text-primary font-mono text-[11px]">othello_model_final.onnx</code>) and downloaded directly into your browser via <code className="text-primary font-mono text-[11px]">onnxruntime-web</code>. Inferences run 100% client-side with WebAssembly, requiring zero backend server cost.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>

      <Dialog open={isReviewDialogOpen} onOpenChange={setIsReviewDialogOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-2xl">
              <Trophy className="w-6 h-6 text-primary" />
              Post-Game Analysis
            </DialogTitle>
            <DialogDescription>
              Here's the AI coach's review of your last game.
            </DialogDescription>
          </DialogHeader>
          {analysisLoading && (
            <div className="flex items-center justify-center h-48">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
              <p className="ml-4 text-muted-foreground">The AI is analyzing your game...</p>
            </div>
          )}
          {gameAnalysis && (
            <ScrollArea className="max-h-[60vh] pr-4">
              <div className="space-y-6 text-sm">
                <div className="space-y-2">
                  <h3 className="font-semibold text-lg text-primary">Overall Feedback</h3>
                  <p className="text-muted-foreground">{gameAnalysis.overallFeedback}</p>
                </div>
                <div className="space-y-2">
                  <h3 className="font-semibold text-lg text-primary">Opening Summary</h3>
                  <p className="text-muted-foreground">{gameAnalysis.openingSummary}</p>
                </div>
                <div className="space-y-2">
                  <h3 className="font-semibold text-lg text-primary">Mid-Game Turning Point</h3>
                  <p className="text-muted-foreground">{gameAnalysis.midGameTurningPoint}</p>
                </div>
                <div className="space-y-2">
                  <h3 className="font-semibold text-lg text-primary">End-Game Recap</h3>
                  <p className="text-muted-foreground">{gameAnalysis.endGameRecap}</p>
                </div>
              </div>
            </ScrollArea>
          )}
        </DialogContent>
      </Dialog>

      <SavedGamesDialog
        open={isSavedGamesOpen}
        onOpenChange={setIsSavedGamesOpen}
        onLoadGame={handleLoadGameById}
        loadingGame={loadingSavedGame}
        activeGameId={gameId}
      />
    </div>
  );
}
