'use client';

import { useState } from 'react';
import { Undo, ListCollapse, RotateCcw, Settings, Copy, Check } from 'lucide-react';
import type { Move, Player } from '@/types/othello';
import type { HistoryEntry } from '@/lib/game-history';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

const ROW_LABELS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

interface MoveHistoryCardProps {
  history: HistoryEntry[];
  currentPlayer: Player;
  gameId: string | null;
  canUndo: boolean;
  canAdvancedUndo: boolean;
  onUndo: () => void;
  onAdvancedUndo: (moveCount: number) => void;
  onUndoAll: () => void;
}

export default function MoveHistoryCard({
  history,
  currentPlayer,
  gameId,
  canUndo,
  canAdvancedUndo,
  onUndo,
  onAdvancedUndo,
  onUndoAll,
}: MoveHistoryCardProps) {
  const [showAdvancedUndo, setShowAdvancedUndo] = useState(false);
  const [undoMoveCount, setUndoMoveCount] = useState(1);
  const [copiedGameId, setCopiedGameId] = useState(false);

  const availableMoves = history.length - 1;

  const handleCopyGameId = async () => {
    if (!gameId || typeof navigator === 'undefined' || !navigator.clipboard) return;
    await navigator.clipboard.writeText(gameId);
    setCopiedGameId(true);
    setTimeout(() => setCopiedGameId(false), 1500);
  };

  const formatMove = (move: Move | null) =>
    move ? `${ROW_LABELS[move.row]}${move.col + 1}` : 'Skipped';

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-lg font-medium flex items-center gap-2">
          <ListCollapse className="w-5 h-5 text-primary" />
          Move History
        </CardTitle>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onUndo} disabled={!canUndo}>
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
                  <p className="text-sm text-muted-foreground">
                    Available moves to undo: {availableMoves}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="undo-count">Number of moves to undo:</Label>
                  <Input
                    id="undo-count"
                    type="number"
                    min="1"
                    max={availableMoves}
                    value={undoMoveCount}
                    onChange={(e) =>
                      setUndoMoveCount(
                        Math.max(1, Math.min(availableMoves, parseInt(e.target.value, 10) || 1))
                      )
                    }
                    className="w-full"
                  />
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      onAdvancedUndo(undoMoveCount);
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
                      onUndoAll();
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
          <div>
            Total moves: {availableMoves} | Current player: {currentPlayer}
          </div>
          {gameId && (
            <div className="flex items-center justify-between gap-2 rounded bg-muted/50 px-2 py-1 font-mono text-[11px]">
              <span className="truncate" title={gameId}>
                DB ID: {gameId}
              </span>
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
                  <div
                    className={`w-3 h-3 rounded-full ${
                      entry.player === 'black' ? 'bg-black' : 'bg-white border'
                    }`}
                  />
                  <span className="capitalize w-14">{entry.player}</span>
                </div>
                <span className={!entry.move ? 'italic text-muted-foreground' : undefined}>
                  {formatMove(entry.move)}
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
  );
}
