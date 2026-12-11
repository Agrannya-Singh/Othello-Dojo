'use client';

import { BookOpen, BrainCircuit, Cpu } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export default function NeuralArchitectureCard() {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-lg font-medium flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-primary" />
          Neural Architecture &amp; ONNX Deployment
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="p-3 bg-muted/50 rounded-lg space-y-1">
          <h4 className="font-semibold text-primary flex items-center gap-1.5">
            <BrainCircuit className="w-4 h-4" />
            David et al. (AlphaZero) Architecture
          </h4>
          <p className="text-muted-foreground text-xs leading-relaxed">
            Based on the neural network design established by Silver et al. (DeepMind AlphaZero). It
            features a 6-block Squeeze-and-Excitation Residual Network (SE-ResNet-6, 96 channels)
            with dual prediction heads — a <strong>Policy Head</strong> (64 logit outputs) and a{' '}
            <strong>Value Head</strong> (board evaluation) — paired with client-side{' '}
            <strong>PUCT MCTS</strong> search.
          </p>
        </div>

        <div className="p-3 bg-muted/50 rounded-lg space-y-1">
          <h4 className="font-semibold text-primary flex items-center gap-1.5">
            <Cpu className="w-4 h-4" />
            Client-Side ONNX Web Execution
          </h4>
          <p className="text-muted-foreground text-xs leading-relaxed">
            PyTorch model weights are stored in ONNX format (
            <code className="text-primary font-mono text-[11px]">othello_model_final.onnx</code>)
            and downloaded directly into your browser via{' '}
            <code className="text-primary font-mono text-[11px]">onnxruntime-web</code>. Inferences
            run 100% client-side with WebAssembly, requiring zero backend server cost.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
