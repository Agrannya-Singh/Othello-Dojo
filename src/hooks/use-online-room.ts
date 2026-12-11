'use client';

import { useEffect, useRef } from 'react';
import type { GameMode } from '@/types/othello';
import type { RoomPlayers, SerializedGameDocument } from '@/lib/models';
import { pollOnlineRoom } from '@/app/actions/roomActions';
import type { useToast } from '@/hooks/use-toast';

interface UseOnlineRoomOptions {
  gameId: string | null;
  gameMode: GameMode;
  gameState: 'menu' | 'playing' | 'gameOver';
  moveCount: number;
  roomPlayers: RoomPlayers | null;
  onRemoteRoomSync: (game: SerializedGameDocument) => void;
  onRoomPlayersChange: (players: RoomPlayers | null) => void;
  toast: ReturnType<typeof useToast>['toast'];
}

export function useOnlineRoom({
  gameId,
  gameMode,
  gameState,
  moveCount,
  roomPlayers,
  onRemoteRoomSync,
  onRoomPlayersChange,
  toast,
}: UseOnlineRoomOptions) {
  const prevBothJoinedRef = useRef(false);
  const moveCountRef = useRef(moveCount);
  const gameStateRef = useRef(gameState);
  moveCountRef.current = moveCount;
  gameStateRef.current = gameState;

  useEffect(() => {
    const bothJoined = Boolean(roomPlayers?.blackJoined && roomPlayers?.whiteJoined);
    if (gameMode === 'onlinePvP' && bothJoined && !prevBothJoinedRef.current) {
      toast({
        title: 'Opponent Joined Room',
        description: 'Both players are connected. Match is live!',
      });
    }
    prevBothJoinedRef.current = bothJoined;
  }, [gameMode, roomPlayers, toast]);

  useEffect(() => {
    if (gameMode !== 'onlinePvP' || !gameId || gameState === 'menu') return;

    let cancelled = false;
    let inFlight = false;

    const timer = setInterval(async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const res = await pollOnlineRoom(gameId);
        if (cancelled || !res.success) return;

        const remote = res.game;
        if (remote.roomPlayers) {
          onRoomPlayersChange(remote.roomPlayers);
        }

        const remoteMoves = remote.moveHistory.length;
        const remoteDone = remote.status === 'completed';
        const localDone = gameStateRef.current === 'gameOver';

        if (remoteMoves !== moveCountRef.current || remoteDone !== localDone) {
          onRemoteRoomSync(remote);
        }
      } finally {
        inFlight = false;
      }
    }, 1200);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [gameId, gameMode, gameState, onRemoteRoomSync, onRoomPlayersChange]);
}
