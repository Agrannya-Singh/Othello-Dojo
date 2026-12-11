/**
 * @file cnn-model.ts
 * @description ONNX Runtime integration for the AlphaZero SE-ResNet-6 model.
 * Loads othello_model_final.onnx and performs client-side 1-ply or PUCT MCTS inference in Next.js.
 */

import * as ort from 'onnxruntime-web';
import type { BoardState, Player, Move } from '@/types/othello';
import { getValidMoves } from '@/lib/othello';
import { runPuctMcts, type NetEvaluation } from '@/lib/mcts';

// Set up CDN fallback for WASM binaries matching installed onnxruntime-web version
ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/';

export const DEFAULT_MCTS_SIMS = 64;

let sessionPromise: Promise<ort.InferenceSession> | null = null;
let inferenceQueue: Promise<unknown> = Promise.resolve();

export async function getOrLoadCnnSession(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      try {
        // Attempt loading model from relative public path
        const session = await ort.InferenceSession.create('/models/othello_model_final.onnx', {
          executionProviders: ['wasm'],
        });
        return session;
      } catch (err) {
        console.error('Failed to load ONNX model:', err);
        sessionPromise = null;
        throw err;
      }
    })();
  }
  return sessionPromise;
}

/**
 * Preloads the ONNX model weights and WASM binaries in the background when page mounts.
 */
export function preloadCnnModel(): void {
  if (typeof window !== 'undefined') {
    getOrLoadCnnSession().catch(err => {
      console.warn('Background preloading of ONNX model failed:', err);
    });
  }
}

/**
 * Converts Next.js BoardState into [1, 2, 8, 8] Float32Array tensor format expected by OthelloSEResNet.
 * Channel 0: 1.0 where cell has current player's piece, 0.0 otherwise.
 * Channel 1: 1.0 where cell has opponent's piece, 0.0 otherwise.
 */
export function boardToTensorData(board: BoardState, player: Player): Float32Array {
  const tensorData = new Float32Array(1 * 2 * 8 * 8);
  const ownChannelOffset = 0;
  const oppChannelOffset = 64;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const idx = r * 8 + c;
      const cell = board[r][c];
      if (cell === player) {
        tensorData[ownChannelOffset + idx] = 1.0;
      } else if (cell !== 'empty') {
        tensorData[oppChannelOffset + idx] = 1.0;
      }
    }
  }

  return tensorData;
}

/**
 * Runs a single serialized ONNX inference pass and copies outputs out of WASM memory.
 */
export async function evaluateBoardTensor(tensorData: Float32Array): Promise<NetEvaluation> {
  const task = inferenceQueue.then(async () => {
    const session = await getOrLoadCnnSession();
    const inputTensor = new ort.Tensor('float32', tensorData, [1, 2, 8, 8]);
    const results = await session.run({ board_input: inputTensor });
    const policyLogits = new Float32Array(results.policy_logits.data as Float32Array);
    const value = results.value ? (results.value.data as Float32Array)[0] : 0;
    return { policyLogits, value };
  });
  inferenceQueue = task.catch(() => undefined);
  return task;
}

export interface CnnMoveOptions {
  mctsSims?: number;
  cPuct?: number;
  shouldAbort?: () => boolean;
}

/**
 * Runs inference using the AlphaZero SE-ResNet-6 ONNX model (with optional client-side PUCT MCTS).
 * Defaults to 64 MCTS simulations; pass `{ mctsSims: 0 }` for instant 1-ply policy evaluation.
 */
export async function getCnnModelMove(
  board: BoardState,
  player: Player,
  options: CnnMoveOptions = {}
): Promise<{ move: Move | null; valueScore: number; rationale: string }> {
  const validMoves = getValidMoves(board, player);
  if (validMoves.length === 0) {
    return { move: null, valueScore: 0, rationale: 'No legal moves available.' };
  }

  const mctsSims = options.mctsSims ?? DEFAULT_MCTS_SIMS;
  const rowLabels = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

  try {
    if (mctsSims > 0) {
      const mcts = await runPuctMcts(board, player, evaluateBoardTensor, {
        numSims: mctsSims,
        cPuct: options.cPuct ?? 1.5,
        shouldAbort: options.shouldAbort,
      });
      const bestMove = mcts.move ?? validMoves[0];
      const moveStr = `${rowLabels[bestMove.row]}${bestMove.col + 1}`;
      const winPct = (((mcts.valueScore + 1) / 2) * 100).toFixed(1);
      const rationale =
        `AlphaZero SE-ResNet-6 + MCTS(${mctsSims}) selected ${moveStr} ` +
        `(Visits: ${mcts.visitCount}/${mcts.totalVisits}, Prior: ${(mcts.prior * 100).toFixed(1)}%, Win Estimate: ${winPct}%).`;
      return { move: bestMove, valueScore: mcts.valueScore, rationale };
    }

    const tensorData = boardToTensorData(board, player);
    const { policyLogits, value: valueScore } = await evaluateBoardTensor(tensorData);

    let bestMove: Move | null = null;
    let maxLogit = -Infinity;

    for (const move of validMoves) {
      const flatIndex = move.row * 8 + move.col;
      const logit = policyLogits[flatIndex] ?? -Infinity;
      if (logit > maxLogit) {
        maxLogit = logit;
        bestMove = move;
      }
    }

    if (!bestMove) {
      bestMove = validMoves[0];
    }

    const moveStr = `${rowLabels[bestMove.row]}${bestMove.col + 1}`;
    const winPct = (((valueScore + 1) / 2) * 100).toFixed(1);
    const rationale = `AlphaZero SE-ResNet-6 (1-Ply) selected ${moveStr} (Policy Logit: ${maxLogit.toFixed(3)}, Win Estimate: ${winPct}%).`;

    return { move: bestMove, valueScore, rationale };
  } catch (error) {
    console.warn('Falling back from CNN model to legal move due to inference error:', error);
    return {
      move: validMoves[0],
      valueScore: 0,
      rationale: 'Fallback move selected.',
    };
  }
}
