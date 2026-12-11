'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { Bot, BrainCircuit, History, Info } from 'lucide-react';
import type { Player } from '@/types/othello';
import OthelloBoard from '@/components/othello-board';
import GameInfoPanel from '@/components/game-info-panel';
import AiPanel from '@/components/ai-panel';
import MatchBanner from '@/components/match-banner';
import MoveHistoryCard from '@/components/move-history-card';
import NeuralArchitectureCard from '@/components/neural-architecture-card';
import GameReviewDialog from '@/components/game-review-dialog';
import SavedGamesDialog from '@/components/saved-games-dialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useOthelloGame } from '@/hooks/use-othello-game';
import { useOthelloAi } from '@/hooks/use-othello-ai';

const ROW_LABELS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

export default function Home() {
  const game = useOthelloGame();
  const ai = useOthelloAi({
    board: game.board,
    currentPlayer: game.currentPlayer,
    userPlayer: game.userPlayer,
    gameState: game.gameState,
    gameMode: game.gameMode,
    difficulty: game.difficulty,
    ai1Difficulty: game.ai1Difficulty,
    ai2Difficulty: game.ai2Difficulty,
    history: game.history,
    aiIsThinking: game.aiIsThinking,
    setAiIsThinking: game.setAiIsThinking,
    boardGenerationRef: game.boardGenerationRef,
    onAiMoveSelected: game.handlePlayerMove,
    toast: game.toast,
  });

  const { clearSuggestion, clearAiFeedback } = ai;

  useEffect(() => {
    clearSuggestion();
  }, [game.history, clearSuggestion]);

  useEffect(() => {
    if (game.gameState === 'menu') clearAiFeedback();
  }, [game.gameState, clearAiFeedback]);

  const handleStartPlayerVsAi = async (player: Player) => {
    clearAiFeedback();
    await game.startPlayerVsAiGame(player);
  };

  const handleStartAiVsAi = async () => {
    clearAiFeedback();
    await game.startAiVsAiGame();
  };

  const handleLoadOrJoin = async (id: string) => {
    clearAiFeedback();
    await game.loadGameById(id);
  };

  const handleNewTraining = () => {
    if (game.gameMode === 'playerVsAi' && game.userPlayer) {
      handleStartPlayerVsAi(game.userPlayer);
    } else if (game.gameMode === 'aiVsAi') {
      handleStartAiVsAi();
    }
    game.toast({ title: 'New Training Session', description: 'AI model game state reset.' });
  };

  const displayedSuggestion = ai.suggestion && (
    <div className="text-sm p-3 bg-muted rounded-md space-y-1">
      <p>
        <strong className="text-primary">Suggested Move:</strong>{' '}
        {`${ROW_LABELS[ai.suggestion.move.row]}${ai.suggestion.move.col + 1}`}
      </p>
      <p className="font-code text-muted-foreground">{ai.suggestion.rationale}</p>
    </div>
  );

  const canPlayTurn =
    !game.isSpectator &&
    game.currentPlayer === game.userPlayer &&
    game.gameState === 'playing';

  return (
    <div className="min-h-screen bg-background text-foreground p-4 sm:p-6 lg:p-8 font-body">
      <header className="mb-6 text-center">
        <div className="flex items-center justify-center gap-4">
          <Bot className="w-10 h-10 text-primary" />
          <h1 className="text-4xl sm:text-5xl font-bold font-headline tracking-tighter text-primary">
            OthelloAI Dojo
          </h1>
        </div>
        <p className="text-muted-foreground mt-2">
          Observe, Learn, and Play Othello against AI or friends online.
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          <Link href="/about" className="text-sm text-primary hover:underline flex items-center gap-1">
            <Info className="w-4 h-4" />
            About this App
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={() => game.setIsSavedGamesOpen(true)}
            className="gap-1.5"
          >
            <History className="w-4 h-4" />
            Saved Games
          </Button>
          {game.gameState === 'menu' && game.activeGames.length > 0 && (
            <Button
              size="sm"
              disabled={game.loadingSavedGame}
              onClick={() => handleLoadOrJoin(game.activeGames[0]._id)}
            >
              Resume Active Game ({game.activeGames[0].moveCount} moves)
            </Button>
          )}
        </div>
      </header>

      <MatchBanner
        gameId={game.gameId}
        gameState={game.gameState}
        gameMode={game.gameMode}
        userPlayer={game.userPlayer}
        isSpectator={game.isSpectator}
        roomPlayers={game.roomPlayers}
        score={game.score}
        moveCount={game.history.length - 1}
        loadingMatch={game.loadingSavedGame}
        isRecovering={game.isRecovering}
        onLoadOrJoinMatch={handleLoadOrJoin}
      />

      <main className="grid grid-cols-1 lg:grid-cols-12 gap-6 max-w-7xl mx-auto">
        <div className="lg:col-span-3 space-y-6">
          <GameInfoPanel
            gameState={game.gameState}
            gameMode={game.gameMode}
            onGameModeChange={game.setGameMode}
            currentPlayer={game.currentPlayer}
            score={game.score}
            onStartPlayerVsAi={handleStartPlayerVsAi}
            onStartAiVsAi={handleStartAiVsAi}
            onCreateOnlineRoom={async (color) => {
              clearAiFeedback();
              await game.createOnlineRoom(color);
            }}
            onJoinOnlineRoom={handleLoadOrJoin}
            userPlayer={game.userPlayer}
            isSpectator={game.isSpectator}
            roomPlayers={game.roomPlayers}
            aiIsThinking={game.aiIsThinking}
            difficulty={game.difficulty}
            onDifficultyChange={game.setDifficulty}
            ai1Difficulty={game.ai1Difficulty}
            onAi1DifficultyChange={game.setAi1Difficulty}
            ai2Difficulty={game.ai2Difficulty}
            onAi2DifficultyChange={game.setAi2Difficulty}
            onReviewGame={ai.handleReviewGame}
            onResetGame={() => {
              clearAiFeedback();
              game.resetGame();
            }}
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
                onSuggestMove={ai.handleSuggestMove}
                suggestion={displayedSuggestion}
                suggestionLoading={ai.suggestionLoading}
                onVisualize={ai.handleVisualize}
                visualization={ai.visualization}
                visualizationLoading={ai.visualizationLoading}
                onNewTraining={handleNewTraining}
                isPlayerTurn={game.gameMode === 'playerVsAi' && canPlayTurn}
                gameMode={game.gameMode === 'onlinePvP' ? 'playerVsAi' : game.gameMode}
              />
            </CardContent>
          </Card>
        </div>

        <div className="lg:col-span-6">
          <OthelloBoard
            board={game.board}
            onCellClick={game.handleCellClick}
            validMoves={!game.isSpectator && game.currentPlayer === game.userPlayer ? game.validMoves : []}
            player={game.userPlayer}
            suggestedMove={ai.suggestion?.move ?? null}
            lastMove={game.lastMove}
            flippingPieces={game.flippingPieces}
          />
        </div>

        <div className="lg:col-span-3 space-y-6">
          <MoveHistoryCard
            history={game.history}
            currentPlayer={game.currentPlayer}
            gameId={game.gameId}
            canUndo={game.canUndo}
            canAdvancedUndo={game.canAdvancedUndo}
            onUndo={() => game.handleUndo()}
            onAdvancedUndo={game.handleAdvancedUndo}
            onUndoAll={game.handleUndoAll}
          />
          <NeuralArchitectureCard />
        </div>
      </main>

      <GameReviewDialog
        open={ai.isReviewDialogOpen}
        onOpenChange={ai.setIsReviewDialogOpen}
        loading={ai.analysisLoading}
        analysis={ai.gameAnalysis}
      />

      <SavedGamesDialog
        open={game.isSavedGamesOpen}
        onOpenChange={game.setIsSavedGamesOpen}
        onLoadGame={handleLoadOrJoin}
        loadingGame={game.loadingSavedGame}
        activeGameId={game.gameId}
      />
    </div>
  );
}
