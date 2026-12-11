'use client';

import { useState, useEffect, useMemo, useCallback, type MutableRefObject } from 'react';
import type { BoardState, GameMode, Move, Player } from '@/types/othello';
import type { HistoryEntry } from '@/lib/game-history';
import { applyMove, boardToString, getOpponent, getScore, getValidMoves } from '@/lib/othello';
import { minimax } from '@/lib/minimax';
import { getCnnModelMove, preloadCnnModel } from '@/lib/cnn-model';
import { visualizeAiDecision } from '@/ai/flows/real-time-decision-visualization';
import { analyzeGame, type AnalyzeGameOutput } from '@/ai/flows/game-analysis';
import type { useToast } from '@/hooks/use-toast';

const ROW_LABELS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

interface UseOthelloAiOptions {
  board: BoardState;
  currentPlayer: Player;
  userPlayer: Player | null;
  gameState: 'menu' | 'playing' | 'gameOver';
  gameMode: GameMode;
  difficulty: number;
  ai1Difficulty: number;
  ai2Difficulty: number;
  history: HistoryEntry[];
  aiIsThinking: boolean;
  setAiIsThinking: (thinking: boolean) => void;
  boardGenerationRef: MutableRefObject<number>;
  onAiMoveSelected: (move: Move) => void;
  toast: ReturnType<typeof useToast>['toast'];
}

export function useOthelloAi({
  board,
  currentPlayer,
  userPlayer,
  gameState,
  gameMode,
  difficulty,
  ai1Difficulty,
  ai2Difficulty,
  history,
  aiIsThinking,
  setAiIsThinking,
  boardGenerationRef,
  onAiMoveSelected,
  toast,
}: UseOthelloAiOptions) {
  const [suggestion, setSuggestion] = useState<{ move: Move; rationale: string } | null>(null);
  const [suggestionLoading, setSuggestionLoading] = useState(false);
  const [visualization, setVisualization] = useState<{ explanation: string } | null>(null);
  const [visualizationLoading, setVisualizationLoading] = useState(false);
  const [isReviewDialogOpen, setIsReviewDialogOpen] = useState(false);
  const [gameAnalysis, setGameAnalysis] = useState<AnalyzeGameOutput | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);

  useEffect(() => {
    preloadCnnModel();
  }, []);

  const clearAiFeedback = useCallback(() => {
    setSuggestion(null);
    setVisualization(null);
    setGameAnalysis(null);
  }, []);

  const clearSuggestion = useCallback(() => setSuggestion(null), []);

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
        const res =
          aiDifficulty >= 6
            ? await getCnnModelMove(board, aiColor, {
                mctsSims: aiDifficulty >= 7 ? 64 : 0,
                shouldAbort: () => boardGenerationRef.current !== generation,
              })
            : minimax(board, aiDifficulty, true, aiColor);

        if (boardGenerationRef.current !== generation) {
          setAiIsThinking(false);
          return;
        }
        if (res.move) {
          onAiMoveSelected(res.move);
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
  }, [
    gameState,
    currentPlayer,
    aiPlayer,
    aiIsThinking,
    board,
    difficulty,
    gameMode,
    ai1Difficulty,
    ai2Difficulty,
    boardGenerationRef,
    setAiIsThinking,
    onAiMoveSelected,
  ]);

  const handleSuggestMove = async () => {
    if (gameMode !== 'playerVsAi' || !userPlayer) return;
    setSuggestionLoading(true);
    setSuggestion(null);

    try {
      if (difficulty >= 6) {
        const mctsSims = difficulty >= 7 ? 64 : 0;
        const { move, rationale } = await getCnnModelMove(board, currentPlayer, { mctsSims });
        if (move) {
          setSuggestion({ move, rationale });
          const moveStr = `${ROW_LABELS[move.row]}${move.col + 1}`;
          const label = mctsSims > 0 ? `AlphaZero MCTS(${mctsSims})` : 'AlphaZero SE-ResNet-6';
          toast({ title: 'Trained Model Suggestion', description: `${label} suggests moving to ${moveStr}.` });
        } else {
          toast({ title: 'No Suggestion Available', description: 'There are no valid moves to suggest.', variant: 'destructive' });
        }
      } else {
        const { move } = minimax(board, difficulty, true, currentPlayer);
        if (move) {
          const moveStr = `${ROW_LABELS[move.row]}${move.col + 1}`;
          const rationale = `The optimal move is ${moveStr}. This move maximizes your score based on the AI's analysis.`;
          setSuggestion({ move, rationale });
          toast({ title: 'AI Suggestion', description: `The AI suggests moving to ${moveStr}.` });
        } else {
          toast({ title: 'No Suggestion Available', description: 'There are no valid moves to suggest.', variant: 'destructive' });
        }
      }
    } catch (error) {
      console.error('Error getting move suggestion:', error);
      toast({ title: 'Error', description: 'Could not get a move suggestion.', variant: 'destructive' });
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
      const possibleMoves = getValidMoves(board, opponent).map((move) => {
        const tempBoard = applyMove(board, opponent, move.row, move.col);
        const newScore = getScore(tempBoard);
        return { row: move.row, col: move.col, score: newScore[opponent] - currentScore[opponent] };
      });

      const response = await visualizeAiDecision({ boardState: boardToString(board), possibleMoves });
      setVisualization(response);
      toast({ title: 'AI Decision Visualization', description: "The AI's thought process has been visualized." });
    } catch (error) {
      console.error('Error visualizing decision:', error);
      toast({ title: 'Error', description: 'Could not visualize AI decision.', variant: 'destructive' });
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
      const moveHistoryStr = history
        .slice(1)
        .map(
          (entry, index) =>
            `${index + 1}. ${entry.player} ${entry.move ? `${ROW_LABELS[entry.move.row]}${entry.move.col + 1}` : 'Skipped'}`
        )
        .join(', ');

      const finalScore = getScore(board);
      const winner =
        finalScore.black > finalScore.white ? 'black' : finalScore.white > finalScore.black ? 'white' : 'draw';
      const finalScoreStr = `Black: ${finalScore.black}, White: ${finalScore.white}`;

      const response = await analyzeGame({ moveHistory: moveHistoryStr, winner, finalScore: finalScoreStr });
      setGameAnalysis(response);
    } catch (error) {
      console.error('Error analyzing game:', error);
      toast({ title: 'Analysis Failed', description: 'Could not get game analysis from the AI.', variant: 'destructive' });
      setIsReviewDialogOpen(false);
    } finally {
      setAnalysisLoading(false);
    }
  };

  return {
    suggestion,
    suggestionLoading,
    visualization,
    visualizationLoading,
    isReviewDialogOpen,
    setIsReviewDialogOpen,
    gameAnalysis,
    analysisLoading,
    clearAiFeedback,
    clearSuggestion,
    handleSuggestMove,
    handleVisualize,
    handleReviewGame,
  };
}
