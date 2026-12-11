'use client';

import { Loader2, Trophy } from 'lucide-react';
import type { AnalyzeGameOutput } from '@/ai/flows/game-analysis';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';

interface GameReviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  loading: boolean;
  analysis: AnalyzeGameOutput | null;
}

export default function GameReviewDialog({
  open,
  onOpenChange,
  loading,
  analysis,
}: GameReviewDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-2xl">
            <Trophy className="w-6 h-6 text-primary" />
            Post-Game Analysis
          </DialogTitle>
          <DialogDescription>
            Here&apos;s the AI coach&apos;s review of your last game.
          </DialogDescription>
        </DialogHeader>
        {loading && (
          <div className="flex items-center justify-center h-48">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
            <p className="ml-4 text-muted-foreground">The AI is analyzing your game...</p>
          </div>
        )}
        {analysis && (
          <ScrollArea className="max-h-[60vh] pr-4">
            <div className="space-y-6 text-sm">
              <div className="space-y-2">
                <h3 className="font-semibold text-lg text-primary">Overall Feedback</h3>
                <p className="text-muted-foreground">{analysis.overallFeedback}</p>
              </div>
              <div className="space-y-2">
                <h3 className="font-semibold text-lg text-primary">Opening Summary</h3>
                <p className="text-muted-foreground">{analysis.openingSummary}</p>
              </div>
              <div className="space-y-2">
                <h3 className="font-semibold text-lg text-primary">Mid-Game Turning Point</h3>
                <p className="text-muted-foreground">{analysis.midGameTurningPoint}</p>
              </div>
              <div className="space-y-2">
                <h3 className="font-semibold text-lg text-primary">End-Game Recap</h3>
                <p className="text-muted-foreground">{analysis.endGameRecap}</p>
              </div>
            </div>
          </ScrollArea>
        )}
      </DialogContent>
    </Dialog>
  );
}
