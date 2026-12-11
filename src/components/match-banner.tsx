'use client';

import { useState } from 'react';
import { Check, Copy, Link2, Loader2, Search, Users } from 'lucide-react';
import type { GameMode, Player } from '@/types/othello';
import type { RoomPlayers } from '@/lib/models';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface MatchBannerProps {
  gameId: string | null;
  gameState: 'menu' | 'playing' | 'gameOver';
  gameMode: GameMode;
  userPlayer: Player | null;
  isSpectator: boolean;
  roomPlayers: RoomPlayers | null;
  score: { black: number; white: number };
  moveCount: number;
  loadingMatch: boolean;
  isRecovering: boolean;
  onLoadOrJoinMatch: (matchId: string) => Promise<void>;
}

export default function MatchBanner({
  gameId,
  gameState,
  gameMode,
  userPlayer,
  isSpectator,
  roomPlayers,
  score,
  moveCount,
  loadingMatch,
  isRecovering,
  onLoadOrJoinMatch,
}: MatchBannerProps) {
  const [matchInput, setMatchInput] = useState('');
  const [copiedId, setCopiedId] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const handleCopyId = async () => {
    if (!gameId || typeof navigator === 'undefined' || !navigator.clipboard) return;
    await navigator.clipboard.writeText(gameId);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1500);
  };

  const handleCopyLink = async () => {
    if (!gameId || typeof window === 'undefined' || !navigator?.clipboard) return;
    await navigator.clipboard.writeText(`${window.location.origin}/?gameId=${gameId}`);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1500);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchInput.trim() || loadingMatch) return;
    await onLoadOrJoinMatch(matchInput.trim());
    setMatchInput('');
  };

  const bothJoined = Boolean(roomPlayers?.blackJoined && roomPlayers?.whiteJoined);

  return (
    <div className="mb-6 max-w-7xl mx-auto rounded-xl border border-white/10 bg-zinc-950/80 backdrop-blur-md px-4 py-2.5 shadow-sm">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
          {isRecovering ? (
            <span className="flex items-center gap-2 text-zinc-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
              Checking browser cache &amp; recovering session...
            </span>
          ) : gameId ? (
            <>
              <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-zinc-900/90 px-2.5 py-1">
                <span className="text-[11px] uppercase tracking-wider text-zinc-400">Match</span>
                <code className="font-mono text-xs text-zinc-100 truncate max-w-[160px] sm:max-w-[220px]" title={gameId}>
                  {gameId}
                </code>
                <button
                  type="button"
                  onClick={handleCopyId}
                  className="ml-1 text-zinc-400 hover:text-white transition-colors"
                  title="Copy Match ID"
                >
                  {copiedId ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>

              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={handleCopyLink}
                className="h-7 rounded-lg border border-white/10 bg-zinc-900/60 px-2.5 text-xs text-zinc-200 hover:bg-white/10 hover:text-white"
              >
                {copiedLink ? <Check className="h-3.5 w-3.5 mr-1 text-emerald-400" /> : <Link2 className="h-3.5 w-3.5 mr-1" />}
                {copiedLink ? 'Copied Link' : 'Share'}
              </Button>

              <span className="rounded-md bg-zinc-900/70 border border-white/5 px-2 py-1 text-zinc-300">
                {moveCount} moves · B {score.black} – W {score.white}
              </span>

              {gameMode === 'onlinePvP' && (
                <>
                  <span className="rounded-md bg-primary/15 border border-primary/30 px-2 py-1 font-medium text-primary capitalize">
                    {isSpectator ? 'Spectator' : `You: ${userPlayer ?? 'black'}`}
                  </span>
                  <span className="flex items-center gap-1 rounded-md bg-zinc-900/70 border border-white/10 px-2 py-1 text-zinc-300">
                    <Users className="h-3 w-3 text-emerald-400" />
                    {bothJoined ? '2/2 Connected' : 'Waiting 1/2'}
                  </span>
                </>
              )}
            </>
          ) : (
            <span className="text-zinc-400">
              {gameState === 'playing'
                ? 'Syncing match ID...'
                : 'Start a game or paste a Match / Room ID to recover stats, undo moves, or play online.'}
            </span>
          )}
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2 shrink-0">
          <Input
            value={matchInput}
            onChange={(e) => setMatchInput(e.target.value)}
            placeholder="Paste Match or Room ID..."
            className="h-8 w-52 sm:w-60 rounded-lg border-white/10 bg-zinc-900/80 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:ring-1 focus-visible:ring-white/25 focus-visible:ring-offset-0"
            disabled={loadingMatch}
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={!matchInput.trim() || loadingMatch}
            className="h-8 rounded-lg border border-white/10 bg-zinc-800/90 text-xs text-zinc-100 hover:bg-zinc-700"
          >
            {loadingMatch ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5 mr-1" />}
            Load
          </Button>
        </form>
      </div>
    </div>
  );
}
