'use client';

import { useState } from 'react';
import { Undo, ListCollapse, RotateCcw, Settings } from 'lucide-react';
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
  canUndo: boolean;
  canAdvancedUndo: boolean;
  onUndo: () => void;
  onAdvancedUndo: (moveCount: number) => void;
  onUndoAll: () => void;
}

export default function MoveHistoryCard({
  history,
  currentPlayer,
  canUndo,
  canAdvancedUndo,
  onUndo,
  onAdvancedUndo,
  onUndoAll,
}: MoveHistoryCardProps) {
  const [showAdvancedUndo, setShowAdvancedUndo] = useState(false);
  const [undoMoveCount, setUndoMoveCount] = useState(1);

  const availableMoves = history.length - 1;
  const formatMove = (move: Move | null) =>
    move ? `${ROW_LABELS[move.row]}${move.col + 1}` : 'Skipped';

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <CardTitle className="text-base font-medium flex items-center gap-2 whitespace-nowrap">
          <ListCollapse className="w-4 h-4 text-primary shrink-0" />
          Move History
        </CardTitle>
        <div className="flex gap-1.5 shrink-0">
          <Button variant="outline" size="sm" onClick={onUndo} disabled={!canUndo} className="h-8 px-2.5 text-xs">
            <Undo className="mr-1.5 h-3.5 w-3.5" /> Undo
          </Button>
          <Popover open={showAdvancedUndo} onOpenChange={setShowAdvancedUndo}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" disabled={!canAdvancedUndo} className="h-8 px-2.5 text-xs">
                <Settings className="mr-1.5 h-3.5 w-3.5" /> Edit
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80 border-white/10 bg-zinc-950" align="end">
              <div className="space-y-4">
                <div className="space-y-1">
                  <h4 className="font-medium leading-none">Rollback Moves</h4>
                  <p className="text-xs text-muted-foreground">
                    Available moves to undo: {availableMoves}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="undo-count" className="text-xs">Number of moves to undo:</Label>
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
                    className="w-full border-white/10 focus-visible:ring-1 focus-visible:ring-white/25 focus-visible:ring-offset-0"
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
                    Undo {undoMoveCount}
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
                    <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                    Undo All
                  </Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </CardHeader>
      <CardContent>
        <div className="mb-3 text-xs text-muted-foreground">
          Total moves: {availableMoves} | Turn: <span className="capitalize">{currentPlayer}</span>
        </div>
        <ScrollArea className="h-48 w-full">
          <div className="space-y-1.5 font-code text-sm">
            {history.slice(1).map((entry, index) => (
              <div key={index} className="flex gap-4 px-2 py-1 rounded-md bg-muted/50 items-center">
                <span className="font-bold w-6 text-right text-xs text-muted-foreground">{index + 1}.</span>
                <div className="flex items-center gap-1.5">
                  <div
                    className={`w-3 h-3 rounded-full ${
                      entry.player === 'black' ? 'bg-black border border-white/20' : 'bg-white border'
                    }`}
                  />
                  <span className="capitalize w-14 text-xs">{entry.player}</span>
                </div>
                <span className={!entry.move ? 'italic text-muted-foreground text-xs' : 'text-xs'}>
                  {formatMove(entry.move)}
                </span>
              </div>
            ))}
            {history.length <= 1 && (
              <p className="text-muted-foreground text-center text-xs p-4">No moves yet.</p>
            )}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}
