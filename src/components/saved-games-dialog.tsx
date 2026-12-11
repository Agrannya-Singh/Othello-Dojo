'use client';

import { useState, useEffect, useCallback } from 'react';
import { History, Loader2, RefreshCw, Play, Eye, AlertCircle, Trash2 } from 'lucide-react';
import type { GameSummary } from '@/lib/models';
import { abandonGame, listBrowserGames } from '@/app/actions/gameActions';
import { getBrowserGameIds, getOrCreateClientId, removeBrowserGameId } from '@/lib/session-cache';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';

interface SavedGamesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLoadGame: (gameId: string) => Promise<void>;
  loadingGame: boolean;
  activeGameId: string | null;
}

const STATUS_DOT: Record<GameSummary['status'], string> = {
  in_progress: 'bg-emerald-400',
  completed: 'bg-zinc-400',
  abandoned: 'bg-amber-400/70',
};

const STATUS_LABELS: Record<GameSummary['status'], string> = {
  in_progress: 'Active',
  completed: 'Completed',
  abandoned: 'Archived',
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
    const clientId = getOrCreateClientId();
    const cachedIds = getBrowserGameIds();
    const result = await listBrowserGames(clientId, cachedIds, mode, 15);
    if (result.success) {
      setGames(
        mode === 'active'
          ? result.games.filter((g) => g.moveCount > 0 || g.gameMode === 'onlinePvP' || g._id === activeGameId)
          : result.games
      );
    } else {
      setErrorMessage(result.message);
      setGames([]);
    }
    setFetching(false);
  }, [activeGameId]);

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

  const handleDismiss = async (gameId: string) => {
    removeBrowserGameId(gameId);
    await abandonGame(gameId, getOrCreateClientId());
    setGames((prev) => prev.filter((g) => g._id !== gameId));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl border-white/10 bg-zinc-950/95 backdrop-blur-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <History className="w-5 h-5 text-primary" />
            Your Saved &amp; Active Matches
          </DialogTitle>
          <DialogDescription className="text-xs text-zinc-400">
            Scoped to your browser cache &amp; session ID, synced with MongoDB. Paste any shared Match ID below to join or inspect.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border border-white/10 bg-zinc-900 p-0.5">
            <button
              type="button"
              onClick={() => setFilter('active')}
              disabled={fetching || loadingGame}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                filter === 'active'
                  ? 'bg-zinc-800 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Your Active
            </button>
            <button
              type="button"
              onClick={() => setFilter('all')}
              disabled={fetching || loadingGame}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                filter === 'all'
                  ? 'bg-zinc-800 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Your History
            </button>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => fetchGames(filter)}
            disabled={fetching || loadingGame}
            className="h-8 rounded-lg border border-white/10 px-2.5 text-xs text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${fetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>

        <form onSubmit={handleManualSubmit} className="flex gap-2">
          <Input
            placeholder="Paste any shared Match or Room ID..."
            value={manualGameId}
            onChange={(e) => setManualGameId(e.target.value)}
            className="h-9 rounded-lg border-white/10 bg-zinc-900/90 font-mono text-xs placeholder:text-zinc-500 focus-visible:ring-1 focus-visible:ring-white/25 focus-visible:ring-offset-0"
            disabled={loadingGame}
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={!manualGameId.trim() || loadingGame}
            className="h-9 rounded-lg border border-white/10 bg-zinc-800 px-4 text-xs text-white hover:bg-zinc-700"
          >
            {loadingGame ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Load'}
          </Button>
        </form>

        {errorMessage && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <ScrollArea className="max-h-[44vh] pr-2">
          {fetching ? (
            <div className="flex items-center justify-center py-10 text-xs text-zinc-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
              Checking your cached sessions...
            </div>
          ) : games.length === 0 && !errorMessage ? (
            <div className="rounded-lg border border-dashed border-white/10 py-10 px-4 text-center text-xs text-zinc-400">
              {filter === 'active'
                ? 'No active matches cached for this browser yet. Start a game or paste a shared Match ID above.'
                : 'No saved match history for this browser yet.'}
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
                    className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-zinc-900/50 px-3.5 py-2.5 transition-colors hover:border-white/20 hover:bg-zinc-900/80"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${STATUS_DOT[game.status]}`} />
                        <span className="font-medium text-xs text-zinc-100">{modeLabel}</span>
                        <span className="text-[11px] text-zinc-400">{STATUS_LABELS[game.status]}</span>
                        {isCurrent && (
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-200">
                            Current
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-400 flex flex-wrap gap-x-2.5">
                        <span>{game.moveCount} moves</span>
                        {game.finalScore && (
                          <span>B {game.finalScore.black} – W {game.finalScore.white}</span>
                        )}
                        {game.winner && <span className="capitalize">Winner: {game.winner}</span>}
                        <span>{new Date(game.updatedAt).toLocaleString()}</span>
                      </div>
                      <div className="font-mono text-[10px] text-zinc-500 truncate">{game._id}</div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isCurrent && game.status === 'in_progress' && (
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => handleDismiss(game._id)}
                          className="h-8 w-8 text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
                          title="Archive & remove from list"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant={game.status === 'completed' ? 'outline' : 'default'}
                        disabled={loadingGame}
                        onClick={() => onLoadGame(game._id)}
                        className="h-8 rounded-lg px-3 text-xs"
                      >
                        {loadingGame ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : game.status === 'completed' ? (
                          <>
                            <Eye className="mr-1.5 h-3.5 w-3.5" /> Inspect
                          </>
                        ) : (
                          <>
                            <Play className="mr-1.5 h-3.5 w-3.5" /> Resume
                          </>
                        )}
                      </Button>
                    </div>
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
