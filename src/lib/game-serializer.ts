import type { WithId } from 'mongodb';
import {
  MoveHistoryItemSchema,
  type GameDocument,
  type MoveHistoryItem,
  type SerializedGameDocument,
} from './models';

export function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim()) return value;
  return new Date().toISOString();
}

export function normalizeMoveHistory(raw: unknown): MoveHistoryItem[] {
  if (!Array.isArray(raw)) return [];
  const normalized: MoveHistoryItem[] = [];
  for (const item of raw) {
    const parsed = MoveHistoryItemSchema.safeParse(item);
    if (parsed.success) normalized.push(parsed.data);
  }
  return normalized;
}

export function serializeGameDocument(game: WithId<GameDocument>): SerializedGameDocument {
  return {
    _id: game._id.toString(),
    gameMode:
      game.gameMode === 'onlinePvP'
        ? 'onlinePvP'
        : game.gameMode === 'aiVsAi'
        ? 'aiVsAi'
        : 'playerVsAi',
    userPlayer: game.userPlayer === 'black' || game.userPlayer === 'white' ? game.userPlayer : null,
    ...(game.ownerClientId && { ownerClientId: game.ownerClientId }),
    ...(typeof game.difficulty === 'number' && { difficulty: game.difficulty }),
    ...(game.aiDifficulties && {
      aiDifficulties: {
        ai1: Number(game.aiDifficulties.ai1 ?? 1),
        ai2: Number(game.aiDifficulties.ai2 ?? 1),
      },
    }),
    ...(game.roomPlayers && {
      roomPlayers: {
        blackJoined: Boolean(game.roomPlayers.blackJoined),
        whiteJoined: Boolean(game.roomPlayers.whiteJoined),
        blackClientId: game.roomPlayers.blackClientId ?? null,
        whiteClientId: game.roomPlayers.whiteClientId ?? null,
      },
    }),
    moveHistory: normalizeMoveHistory(game.moveHistory),
    status:
      game.status === 'completed' || game.status === 'abandoned'
        ? game.status
        : 'in_progress',
    winner: game.winner ?? null,
    finalScore: game.finalScore
      ? { black: Number(game.finalScore.black ?? 0), white: Number(game.finalScore.white ?? 0) }
      : null,
    createdAt: toIsoString(game.createdAt),
    updatedAt: toIsoString(game.updatedAt),
  };
}
