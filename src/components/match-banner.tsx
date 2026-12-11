'use client';

import { useState } from 'react';
import { Check, Copy, Link2, Loader2, Search, Users } from 'lucide-react';
import type { GameMode, Player } from '@/types/othello';
import type { RoomPlayers } from '@/lib/models';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';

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
    const url = `${window.location.origin}/?gameId=${gameId}`;
    await navigator.clipboard.writeText(url);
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
    <Card className="mb-6 max-w-7xl mx-auto border-primary/30 bg-muted/20">
      <CardContent className="py-3 px-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm min-w-0">
          {isRecovering ? (
            <span className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              Checking browser cache &amp; syncing match with MongoDB...
            </span>
          ) : gameId ? (
            <>
              <span className="font-semibold text-primary">Match ID:</span>
              <code className="rounded bg-background px-2 py-1 font-mono text-xs border truncate max-w-[230px] sm:max-w-none">
                {gameId}
              </code>
              <Button type="button" size="sm" variant="outline" onClick={handleCopyId} className="h-7 px-2 text-xs">
                {copiedId ? <Check className="h-3.5 w-3.5 mr-1" /> : <Copy className="h-3.5 w-3.5 mr-1" />}
                {copiedId ? 'Copied' : 'Copy ID'}
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={handleCopyLink} className="h-7 px-2 text-xs">
                {copiedLink ? <Check className="h-3.5 w-3.5 mr-1" /> : <Link2 className="h-3.5 w-3.5 mr-1" />}
                {copiedLink ? 'Link Copied' : 'Share Link'}
              </Button>
              <Badge variant="outline">
                Moves: {moveCount} | B {score.black} – W {score.white}
              </Badge>
              {gameMode === 'onlinePvP' && (
                <>
                  <Badge variant={isSpectator ? 'secondary' : 'default'} className="capitalize">
                    {isSpectator ? 'Spectator' : `You: ${userPlayer ?? 'black'}`}
                  </Badge>
                  <Badge variant={bothJoined ? 'secondary' : 'outline'} className="gap-1">
                    <Users className="h-3 w-3" />
                    {bothJoined ? '2/2 Joined' : 'Waiting for Opponent (1/2)'}
                  </Badge>
                </>
              )}
            </>
          ) : (
            <span className="text-muted-foreground">
              {gameState === 'playing'
                ? 'Syncing Match ID with MongoDB...'
                : 'Start a game or paste a Match / Room ID to recover stats, undo moves, or join online.'}
            </span>
          )}
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2 shrink-0">
          <Input
            value={matchInput}
            onChange={(e) => setMatchInput(e.target.value)}
            placeholder="Paste Match / Room ID..."
            className="h-8 w-52 sm:w-64 font-mono text-xs"
            disabled={loadingMatch}
          />
          <Button type="submit" size="sm" disabled={!matchInput.trim() || loadingMatch} className="h-8">
            {loadingMatch ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5 mr-1" />}
            Load / Join
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
