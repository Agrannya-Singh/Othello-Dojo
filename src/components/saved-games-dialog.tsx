'use client';

import { useState, useEffect, useCallback } from 'react';
import { History, Loader2, RefreshCw, Play, Eye, AlertCircle } from 'lucide-react';
import type { GameSummary } from '@/lib/models';
import { listActiveGames, listRecentGames } from '@/app/actions/gameActions';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';

interface SavedGamesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLoadGame: (gameId: string) => Promise<void>;
  loadingGame: boolean;
  activeGameId: string | null;
}

const STATUS_VARIANTS: Record<GameSummary['status'], 'default' | 'secondary' | 'outline'> = {
  in_progress: 'default',
  completed: 'secondary',
  abandoned: 'outline',
};

const STATUS_LABELS: Record<GameSummary['status'], string> = {
  in_progress: 'In Progress',
  completed: 'Completed',
  abandoned: 'Abandoned',
};

export default function SavedGamesDialog({
  open,
  onOpenChange,
  onLoadGame,
  loadingGame,
  activeGameId,
}: SavedGamesDialogProps) {
  const [filter, setFilter] = useState<'active' | 'all'>('active');
  const [games, setGames] = useState<GameSummary[]>([]);
  const [fetching, setFetching] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [manualGameId, setManualGameId] = useState('');

  const fetchGames = useCallback(async (mode: 'active' | 'all') => {
    setFetching(true);
    setErrorMessage(null);
    const result = mode === 'active' ? await listActiveGames(15) : await listRecentGames(15);
    if (result.success) {
      setGames(result.games);
    } else {
      setErrorMessage(result.message);
      setGames([]);
    }
    setFetching(false);
  }, []);

  useEffect(() => {
    if (open) {
      fetchGames(filter);
    }
  }, [open, filter, fetchGames]);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualGameId.trim() || loadingGame) return;
    await onLoadGame(manualGameId.trim());
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-2xl">
            <History className="w-6 h-6 text-primary" />
            Saved Games (MongoDB)
          </DialogTitle>
          <DialogDescription>
            Resume an active in-progress match (indexed by MongoDB) or inspect any saved game by ID.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={filter === 'active' ? 'default' : 'outline'}
              onClick={() => setFilter('active')}
              disabled={fetching || loadingGame}
            >
              Active Games
            </Button>
            <Button
              type="button"
              size="sm"
              variant={filter === 'all' ? 'default' : 'outline'}
              onClick={() => setFilter('all')}
              disabled={fetching || loadingGame}
            >
              All Recent
            </Button>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fetchGames(filter)}
            disabled={fetching || loadingGame}
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${fetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>

        <form onSubmit={handleManualSubmit} className="flex gap-2">
          <Input
            placeholder="Paste MongoDB Game ID (24-char hex)..."
            value={manualGameId}
            onChange={(e) => setManualGameId(e.target.value)}
            className="font-mono text-xs"
            disabled={loadingGame}
          />
          <Button type="submit" disabled={!manualGameId.trim() || loadingGame}>
            {loadingGame ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Load ID'}
          </Button>
        </form>

        {errorMessage && (
          <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <ScrollArea className="max-h-[45vh] pr-3">
          {fetching ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground">
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary" />
              Loading saved sessions...
            </div>
          ) : games.length === 0 && !errorMessage ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              {filter === 'active'
                ? 'No active in-progress games in MongoDB. Switch to "All Recent" or start a new game.'
                : 'No saved games found in MongoDB yet. Start a match to record your first session.'}
            </div>
          ) : (
            <div className="space-y-2">
              {games.map((game) => {
                const isCurrent = activeGameId === game._id;
                const modeLabel =
                  game.gameMode === 'onlinePvP'
                    ? 'Online 2P Room'
                    : game.gameMode === 'playerVsAi'
                    ? `Player (${game.userPlayer ?? 'black'}) vs AI`
                    : 'AI vs AI';

                return (
                  <div
                    key={game._id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-sm">{modeLabel}</span>
                        <Badge variant={STATUS_VARIANTS[game.status]}>
                          {STATUS_LABELS[game.status]}
                        </Badge>
                        {isCurrent && <Badge variant="outline">Current</Badge>}
                      </div>
                      <div className="text-xs text-muted-foreground flex flex-wrap gap-x-3 gap-y-1">
                        <span>Moves: {game.moveCount}</span>
                        {game.finalScore && (
                          <span>
                            Score: B {game.finalScore.black} – W {game.finalScore.white}
                          </span>
                        )}
                        {game.winner && <span className="capitalize">Winner: {game.winner}</span>}
                        <span>{new Date(game.updatedAt).toLocaleString()}</span>
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground truncate">
                        ID: {game._id}
                      </div>
                    </div>

                    <Button
                      size="sm"
                      variant={game.status === 'completed' ? 'secondary' : 'default'}
                      disabled={loadingGame}
                      onClick={() => onLoadGame(game._id)}
                      className="shrink-0"
                    >
                      {loadingGame ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : game.status === 'completed' ? (
                        <Eye className="mr-1.5 h-3.5 w-3.5" />
                      ) : (
                        <Play className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      {game.status === 'completed' ? 'Inspect' : 'Resume'}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
