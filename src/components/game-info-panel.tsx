'use client';

import { useState } from 'react';
import type { GameMode, Player } from '@/types/othello';
import type { RoomPlayers } from '@/lib/models';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { User, Cpu, Bot, Trophy, RefreshCw, Globe } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface GameInfoPanelProps {
  gameState: 'menu' | 'playing' | 'gameOver';
  gameMode: GameMode;
  onGameModeChange: (mode: GameMode) => void;
  currentPlayer: Player;
  score: { black: number; white: number };
  onStartPlayerVsAi: (player: Player) => void;
  onStartAiVsAi: () => void;
  onCreateOnlineRoom: (hostColor: Player) => void;
  onJoinOnlineRoom: (roomId: string) => void;
  onReviewGame: () => void;
  onResetGame: () => void;
  userPlayer: Player | null;
  isSpectator: boolean;
  roomPlayers: RoomPlayers | null;
  aiIsThinking: boolean;
  difficulty: number;
  onDifficultyChange: (level: number) => void;
  ai1Difficulty: number;
  onAi1DifficultyChange: (level: number) => void;
  ai2Difficulty: number;
  onAi2DifficultyChange: (level: number) => void;
}

const DifficultySelector = ({ id, value, onChange }: { id: string; value: number; onChange: (level: number) => void }) => (
  <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
    <SelectTrigger id={id} className="w-full">
      <SelectValue placeholder="Select difficulty" />
    </SelectTrigger>
    <SelectContent>
      <SelectItem value="1">Easy (Depth 1)</SelectItem>
      <SelectItem value="2">Medium (Depth 2)</SelectItem>
      <SelectItem value="3">Hard (Depth 3)</SelectItem>
      <SelectItem value="4">Expert (Depth 4)</SelectItem>
      <SelectItem value="5">Master (Depth 5)</SelectItem>
      <SelectItem value="6">Trained Model (SE-ResNet-6 1-Ply)</SelectItem>
      <SelectItem value="7">Grandmaster (AlphaZero MCTS-64)</SelectItem>
    </SelectContent>
  </Select>
);

export default function GameInfoPanel({
  gameState,
  gameMode,
  onGameModeChange,
  currentPlayer,
  score,
  onStartPlayerVsAi,
  onStartAiVsAi,
  onCreateOnlineRoom,
  onJoinOnlineRoom,
  onReviewGame,
  onResetGame,
  userPlayer,
  isSpectator,
  roomPlayers,
  aiIsThinking,
  difficulty,
  onDifficultyChange,
  ai1Difficulty,
  onAi1DifficultyChange,
  ai2Difficulty,
  onAi2DifficultyChange,
}: GameInfoPanelProps) {
  const [joinRoomId, setJoinRoomId] = useState('');

  const renderGameState = () => {
    if (gameState === 'gameOver') {
      const winner = score.black > score.white ? 'Black' : score.white > score.black ? 'White' : 'Draw';
      return (
        <div className="text-center">
          <h3 className="text-xl font-bold text-primary">Game Over</h3>
          <p className="mb-4">{winner === 'Draw' ? "It's a draw!" : `${winner} wins!`}</p>
          <Button onClick={onReviewGame} variant="secondary" className="w-full">
            <Trophy className="mr-2 h-4 w-4" />
            Review Game with AI
          </Button>
        </div>
      );
    }

    if (gameState === 'playing') {
      let turnText = 'Your Turn';
      if (gameMode === 'aiVsAi') {
        turnText = `AI (${currentPlayer})'s Turn`;
      } else if (gameMode === 'onlinePvP') {
        if (isSpectator) turnText = `Spectating (${currentPlayer}'s turn)`;
        else if (currentPlayer !== userPlayer) turnText = "Opponent's Turn";
        else if (!roomPlayers?.blackJoined || !roomPlayers?.whiteJoined) turnText = 'Your Turn (Share Link to Invite)';
      } else if (currentPlayer !== userPlayer) {
        turnText = "AI's Turn";
      }

      return (
        <div className="text-center">
          <h3 className="text-lg font-semibold mb-2">{turnText}</h3>
          <div
            className={cn(
              'flex items-center justify-center gap-2 p-2 rounded-md transition-all',
              currentPlayer === 'black' ? 'bg-black text-white' : 'bg-white text-black'
            )}
          >
            <p className="font-bold text-lg capitalize">{currentPlayer}</p>
            {aiIsThinking && <Cpu className="animate-spin" />}
          </div>
        </div>
      );
    }
    return null;
  };

  const renderMenu = () => (
    <div className="space-y-4 pt-4">
      <div className="space-y-2">
        <Label>Game Mode</Label>
        <RadioGroup
          value={gameMode}
          onValueChange={(value) => onGameModeChange(value as GameMode)}
          className="grid grid-cols-3 gap-2"
        >
          <div>
            <RadioGroupItem value="playerVsAi" id="playerVsAi" className="peer sr-only" />
            <Label
              htmlFor="playerVsAi"
              className="flex flex-col items-center justify-center gap-1 rounded-md border-2 border-muted bg-popover p-2 text-xs hover:bg-accent peer-data-[state=checked]:border-primary cursor-pointer"
            >
              <User className="h-4 w-4" /> Vs AI
            </Label>
          </div>
          <div>
            <RadioGroupItem value="aiVsAi" id="aiVsAi" className="peer sr-only" />
            <Label
              htmlFor="aiVsAi"
              className="flex flex-col items-center justify-center gap-1 rounded-md border-2 border-muted bg-popover p-2 text-xs hover:bg-accent peer-data-[state=checked]:border-primary cursor-pointer"
            >
              <Bot className="h-4 w-4" /> AI vs AI
            </Label>
          </div>
          <div>
            <RadioGroupItem value="onlinePvP" id="onlinePvP" className="peer sr-only" />
            <Label
              htmlFor="onlinePvP"
              className="flex flex-col items-center justify-center gap-1 rounded-md border-2 border-muted bg-popover p-2 text-xs hover:bg-accent peer-data-[state=checked]:border-primary cursor-pointer"
            >
              <Globe className="h-4 w-4" /> Room
            </Label>
          </div>
        </RadioGroup>
      </div>

      {gameMode === 'playerVsAi' && (
        <div className="space-y-4 border-t pt-4">
          <div className="space-y-2">
            <Label htmlFor="difficulty">AI Difficulty</Label>
            <DifficultySelector id="difficulty" value={difficulty} onChange={onDifficultyChange} />
          </div>
          <div className="space-y-2">
            <p className="text-center text-muted-foreground">Start a new game as:</p>
            <div className="flex gap-2">
              <Button className="w-full" onClick={() => onStartPlayerVsAi('black')}>Black</Button>
              <Button className="w-full" variant="secondary" onClick={() => onStartPlayerVsAi('white')}>White</Button>
            </div>
          </div>
        </div>
      )}

      {gameMode === 'aiVsAi' && (
        <div className="space-y-4 border-t pt-4">
          <div className="space-y-2">
            <Label htmlFor="ai1-difficulty">AI 1 (Black) Difficulty</Label>
            <DifficultySelector id="ai1-difficulty" value={ai1Difficulty} onChange={onAi1DifficultyChange} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai2-difficulty">AI 2 (White) Difficulty</Label>
            <DifficultySelector id="ai2-difficulty" value={ai2Difficulty} onChange={onAi2DifficultyChange} />
          </div>
          <Button className="w-full" onClick={onStartAiVsAi}>
            <Bot className="mr-2" /> Start AI vs AI Game
          </Button>
        </div>
      )}

      {gameMode === 'onlinePvP' && (
        <div className="space-y-4 border-t pt-4">
          <div className="space-y-2">
            <p className="text-center text-xs text-muted-foreground">
              Create a 2-player online room (MongoDB synced) and share the Match ID link:
            </p>
            <div className="flex gap-2">
              <Button className="w-full" onClick={() => onCreateOnlineRoom('black')}>Host Black</Button>
              <Button className="w-full" variant="secondary" onClick={() => onCreateOnlineRoom('white')}>Host White</Button>
            </div>
          </div>
          <div className="space-y-2 border-t pt-3">
            <Label htmlFor="join-room-id" className="text-xs">Or join an existing room ID:</Label>
            <div className="flex gap-2">
              <Input
                id="join-room-id"
                value={joinRoomId}
                onChange={(e) => setJoinRoomId(e.target.value)}
                placeholder="Room / Match ID"
                className="font-mono text-xs border-white/10 focus-visible:ring-1 focus-visible:ring-white/25 focus-visible:ring-offset-0"
              />
              <Button
                type="button"
                variant="outline"
                disabled={!joinRoomId.trim()}
                onClick={() => onJoinOnlineRoom(joinRoomId.trim())}
              >
                Join
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  const isBlackBot = gameMode === 'aiVsAi' || (gameMode === 'playerVsAi' && userPlayer === 'white');
  const isWhiteBot = gameMode === 'aiVsAi' || (gameMode === 'playerVsAi' && userPlayer === 'black');

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg font-medium">Game Status</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {gameState !== 'menu' && (
          <div className="flex justify-around text-center text-xl font-bold">
            <div>
              <p className="flex items-center gap-2">
                {isBlackBot ? <Bot /> : <User />} Black
              </p>
              <p>{score.black}</p>
            </div>
            <div>
              <p className="flex items-center gap-2">
                {isWhiteBot ? <Bot /> : <User />} White
              </p>
              <p>{score.white}</p>
            </div>
          </div>
        )}
        {renderGameState()}
        {(gameState === 'menu' || gameState === 'gameOver') && renderMenu()}
        {gameState === 'playing' && (
          <Button className="w-full" variant="outline" onClick={onResetGame}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Reset Game
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
