/**
 * @file mcts.ts
 * @description Client-side PUCT Monte Carlo Tree Search (AlphaZero-style) for Othello.
 * Designed to pair with the ONNX SE-ResNet policy/value network in browser WASM.
 */

import type { BoardState, Move, Player } from '@/types/othello';

export type CompactPlayer = 1 | 2; // 1 = black, 2 = white

const BOARD_SIZE = 8;
const DIRECTIONS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1], [1, 0], [1, 1],
] as const;

export interface NetEvaluation {
  policyLogits: Float32Array;
  value: number;
}

export type EvaluateBoardFn = (tensorData: Float32Array) => Promise<NetEvaluation>;

export interface MctsOptions {
  numSims?: number;
  cPuct?: number;
  yieldEvery?: number;
  shouldAbort?: () => boolean;
}

export interface MctsSearchResult {
  move: Move | null;
  valueScore: number;
  visitCount: number;
  totalVisits: number;
  prior: number;
  evaluations: number;
  cacheHits: number;
}

export function playerToCompact(player: Player): CompactPlayer {
  return player === 'black' ? 1 : 2;
}

export function compactOpponent(player: CompactPlayer): CompactPlayer {
  return player === 1 ? 2 : 1;
}

export function boardStateToCompact(board: BoardState): Uint8Array {
  const cells = new Uint8Array(64);
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const cell = board[r][c];
      cells[r * BOARD_SIZE + c] = cell === 'black' ? 1 : cell === 'white' ? 2 : 0;
    }
  }
  return cells;
}

export function compactToTensorData(cells: Uint8Array, player: CompactPlayer): Float32Array {
  const opp = compactOpponent(player);
  const tensorData = new Float32Array(128);
  for (let i = 0; i < 64; i++) {
    const v = cells[i];
    if (v === player) {
      tensorData[i] = 1.0;
    } else if (v === opp) {
      tensorData[64 + i] = 1.0;
    }
  }
  return tensorData;
}

export function getCompactFlips(cells: Uint8Array, player: CompactPlayer, idx: number): number[] {
  if (cells[idx] !== 0) return [];
  const row = (idx / BOARD_SIZE) | 0;
  const col = idx % BOARD_SIZE;
  const opp = compactOpponent(player);
  const flips: number[] = [];

  for (let d = 0; d < DIRECTIONS.length; d++) {
    const dr = DIRECTIONS[d][0];
    const dc = DIRECTIONS[d][1];
    let r = row + dr;
    let c = col + dc;
    const line: number[] = [];

    while (r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE && cells[r * BOARD_SIZE + c] === opp) {
      line.push(r * BOARD_SIZE + c);
      r += dr;
      c += dc;
    }

    if (r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE && cells[r * BOARD_SIZE + c] === player && line.length > 0) {
      for (let i = 0; i < line.length; i++) {
        flips.push(line[i]);
      }
    }
  }

  return flips;
}

export function getLegalMoveIndices(cells: Uint8Array, player: CompactPlayer): number[] {
  const legal: number[] = [];
  for (let idx = 0; idx < 64; idx++) {
    if (cells[idx] === 0 && getCompactFlips(cells, player, idx).length > 0) {
      legal.push(idx);
    }
  }
  return legal;
}

export function applyCompactMove(cells: Uint8Array, player: CompactPlayer, idx: number): Uint8Array {
  const flips = getCompactFlips(cells, player, idx);
  const next = new Uint8Array(cells);
  next[idx] = player;
  for (let i = 0; i < flips.length; i++) {
    next[flips[i]] = player;
  }
  return next;
}

function terminalScore(cells: Uint8Array, player: CompactPlayer): number {
  const opp = compactOpponent(player);
  let ownCount = 0;
  let oppCount = 0;
  for (let i = 0; i < 64; i++) {
    if (cells[i] === player) ownCount++;
    else if (cells[i] === opp) oppCount++;
  }
  if (ownCount > oppCount) return 1.0;
  if (ownCount < oppCount) return -1.0;
  return 0.0;
}

function boardCacheKey(cells: Uint8Array, player: CompactPlayer): string {
  let key = String(player);
  for (let i = 0; i < 64; i++) {
    key += String(cells[i]);
  }
  return key;
}

class PUCTNode {
  cells: Uint8Array;
  player: CompactPlayer;
  move: number;
  parent: PUCTNode | null;
  prior: number;
  visits = 0;
  valueSum = 0;
  children: PUCTNode[] = [];
  expanded = false;

  constructor(
    cells: Uint8Array,
    player: CompactPlayer,
    move = -1,
    parent: PUCTNode | null = null,
    prior = 1.0
  ) {
    this.cells = cells;
    this.player = player;
    this.move = move;
    this.parent = parent;
    this.prior = prior;
  }

  qFromParent(): number {
    if (this.visits === 0) return 0;
    const meanVal = this.valueSum / this.visits;
    if (this.parent !== null && this.parent.player !== this.player) {
      return -meanVal;
    }
    return meanVal;
  }
}

function selectLeaf(root: PUCTNode, cPuct: number): { leaf: PUCTNode; terminalValue: number | null } {
  let node = root;
  while (node.expanded) {
    if (node.children.length === 0) {
      return { leaf: node, terminalValue: terminalScore(node.cells, node.player) };
    }
    if (node.children.length === 1) {
      node = node.children[0];
      continue;
    }

    const sqrtVisits = Math.sqrt(Math.max(1, node.visits));
    let bestScore = -Infinity;
    let bestChild = node.children[0];

    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      const u = (cPuct * child.prior * sqrtVisits) / (1 + child.visits);
      const score = child.qFromParent() + u;
      if (score > bestScore) {
        bestScore = score;
        bestChild = child;
      }
    }
    node = bestChild;
  }
  return { leaf: node, terminalValue: null };
}

function backprop(leaf: PUCTNode, leafValueForLeafPlayer: number): void {
  const leafPlayer = leaf.player;
  let curr: PUCTNode | null = leaf;
  while (curr !== null) {
    curr.visits += 1;
    curr.valueSum += curr.player === leafPlayer ? leafValueForLeafPlayer : -leafValueForLeafPlayer;
    curr = curr.parent;
  }
}

function expandWithLogits(
  node: PUCTNode,
  logits: Float32Array,
  legalIndices: number[]
): void {
  let maxLogit = -Infinity;
  for (let i = 0; i < legalIndices.length; i++) {
    const l = logits[legalIndices[i]] ?? -Infinity;
    if (l > maxLogit) maxLogit = l;
  }

  const priors = new Float32Array(legalIndices.length);
  let sumExp = 0;
  for (let i = 0; i < legalIndices.length; i++) {
    const e = Math.exp((logits[legalIndices[i]] ?? -Infinity) - maxLogit);
    priors[i] = e;
    sumExp += e;
  }

  const denom = sumExp + 1e-8;
  const nextPlayer = compactOpponent(node.player);
  const children: PUCTNode[] = new Array(legalIndices.length);

  for (let i = 0; i < legalIndices.length; i++) {
    const idx = legalIndices[i];
    const nextCells = applyCompactMove(node.cells, node.player, idx);
    children[i] = new PUCTNode(nextCells, nextPlayer, idx, node, priors[i] / denom);
  }

  node.children = children;
  node.expanded = true;
}

/**
 * Executes PUCT MCTS from `board` for `player` using the supplied neural evaluator.
 */
export async function runPuctMcts(
  board: BoardState,
  player: Player,
  evaluateBoard: EvaluateBoardFn,
  options: MctsOptions = {}
): Promise<MctsSearchResult> {
  const numSims = options.numSims ?? 64;
  const cPuct = options.cPuct ?? 1.5;
  const yieldEvery = options.yieldEvery ?? 16;
  const shouldAbort = options.shouldAbort;

  const rootCells = boardStateToCompact(board);
  const rootPlayer = playerToCompact(player);
  const rootLegal = getLegalMoveIndices(rootCells, rootPlayer);

  if (rootLegal.length === 0) {
    return {
      move: null,
      valueScore: 0,
      visitCount: 0,
      totalVisits: 0,
      prior: 0,
      evaluations: 0,
      cacheHits: 0,
    };
  }

  const root = new PUCTNode(rootCells, rootPlayer);
  const cache = new Map<string, NetEvaluation>();
  let evaluations = 0;
  let cacheHits = 0;

  const evalPosition = async (cells: Uint8Array, p: CompactPlayer): Promise<NetEvaluation> => {
    const key = boardCacheKey(cells, p);
    const cached = cache.get(key);
    if (cached) {
      cacheHits += 1;
      return cached;
    }
    const tensor = compactToTensorData(cells, p);
    const res = await evaluateBoard(tensor);
    evaluations += 1;
    cache.set(key, res);
    return res;
  };

  // Expand root first so every simulation begins descending from root's children.
  const rootNet = await evalPosition(root.cells, root.player);
  expandWithLogits(root, rootNet.policyLogits, rootLegal);
  backprop(root, rootNet.value);

  // Only one legal move at root: no search needed beyond root evaluation.
  if (root.children.length > 1) {
    for (let sim = 0; sim < numSims; sim++) {
      if (shouldAbort?.()) break;

      const { leaf, terminalValue } = selectLeaf(root, cPuct);
      if (terminalValue !== null) {
        backprop(leaf, terminalValue);
      } else {
        const legal = getLegalMoveIndices(leaf.cells, leaf.player);
        if (legal.length === 0) {
          const opp = compactOpponent(leaf.player);
          const oppLegal = getLegalMoveIndices(leaf.cells, opp);
          if (oppLegal.length === 0) {
            leaf.children = [];
            leaf.expanded = true;
            backprop(leaf, terminalScore(leaf.cells, leaf.player));
          } else {
            // Mandatory pass: single child with opponent's turn; evaluate opponent view and negate.
            const passChild = new PUCTNode(leaf.cells, opp, -1, leaf, 1.0);
            leaf.children = [passChild];
            leaf.expanded = true;
            const oppNet = await evalPosition(leaf.cells, opp);
            backprop(leaf, -oppNet.value);
          }
        } else {
          const net = await evalPosition(leaf.cells, leaf.player);
          expandWithLogits(leaf, net.policyLogits, legal);
          backprop(leaf, net.value);
        }
      }

      if (yieldEvery > 0 && (sim + 1) % yieldEvery === 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
  }

  let bestChild = root.children[0];
  for (let i = 1; i < root.children.length; i++) {
    const c = root.children[i];
    if (
      c.visits > bestChild.visits ||
      (c.visits === bestChild.visits &&
        (c.qFromParent() > bestChild.qFromParent() ||
          (c.qFromParent() === bestChild.qFromParent() && c.prior > bestChild.prior)))
    ) {
      bestChild = c;
    }
  }

  const moveIdx = bestChild.move;
  const row = (moveIdx / BOARD_SIZE) | 0;
  const col = moveIdx % BOARD_SIZE;
  const valueScore = root.visits > 0 ? root.valueSum / root.visits : rootNet.value;

  return {
    move: { row, col },
    valueScore,
    visitCount: bestChild.visits,
    totalVisits: root.visits,
    prior: bestChild.prior,
    evaluations,
    cacheHits,
  };
}
