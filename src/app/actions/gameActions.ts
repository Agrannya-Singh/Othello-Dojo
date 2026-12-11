'use server';

import { z } from 'zod';
import { getCollection } from '@/lib/database';
import type { Player } from '@/types/othello';
import { ObjectId, type WithId } from 'mongodb';
import {
  GameDBSchema,
  MoveHistoryItemSchema,
  type GameDocument,
  type GameSummary,
  type MoveHistoryItem,
  type SerializedGameDocument,
} from '@/lib/models';

const MoveHistoryBatchSchema = z.array(MoveHistoryItemSchema).min(1);
const UndoCountSchema = z.number().int().min(1);
const ConcludeGameSchema = z.object({
  winner: z.enum(['black', 'white', 'draw']),
  finalScore: z.object({ black: z.number().int().min(0), white: z.number().int().min(0) }),
});

function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim()) return value;
  return new Date().toISOString();
}

function normalizeMoveHistory(raw: unknown): MoveHistoryItem[] {
  if (!Array.isArray(raw)) return [];
  const normalized: MoveHistoryItem[] = [];
  for (const item of raw) {
    const parsed = MoveHistoryItemSchema.safeParse(item);
    if (parsed.success) normalized.push(parsed.data);
  }
  return normalized;
}

function serializeGameDocument(game: WithId<GameDocument>): SerializedGameDocument {
  return {
    _id: game._id.toString(),
    gameMode:
      game.gameMode === 'onlinePvP'
        ? 'onlinePvP'
        : game.gameMode === 'aiVsAi'
        ? 'aiVsAi'
        : 'playerVsAi',
    userPlayer: game.userPlayer === 'black' || game.userPlayer === 'white' ? game.userPlayer : null,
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

async function queryGameSummaries(
  limit: number,
  statusFilter?: GameDocument['status']
): Promise<{ success: true; games: GameSummary[] } | { success: false; message: string }> {
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  try {
    const gamesCollection = await getCollection<GameDocument>('games');
    const pipeline: Array<Record<string, unknown>> = [];
    if (statusFilter) {
      pipeline.push({ $match: { status: statusFilter } });
    }
    pipeline.push(
      { $sort: { updatedAt: -1 } },
      { $limit: safeLimit },
      {
        $project: {
          gameMode: 1, userPlayer: 1, difficulty: 1, aiDifficulties: 1,
          status: 1, winner: 1, finalScore: 1, createdAt: 1, updatedAt: 1,
          moveCount: { $size: { $ifNull: ['$moveHistory', []] } },
        },
      }
    );

    const docs = await gamesCollection.aggregate<Record<string, unknown>>(pipeline).toArray();
    const games: GameSummary[] = docs.map((doc) => ({
      _id: String(doc._id),
      gameMode:
        doc.gameMode === 'onlinePvP'
          ? 'onlinePvP'
          : doc.gameMode === 'aiVsAi'
          ? 'aiVsAi'
          : 'playerVsAi',
      userPlayer: doc.userPlayer === 'black' || doc.userPlayer === 'white' ? doc.userPlayer : null,
      ...(typeof doc.difficulty === 'number' && { difficulty: doc.difficulty }),
      ...(doc.aiDifficulties ? { aiDifficulties: doc.aiDifficulties as GameDocument['aiDifficulties'] } : {}),
      status:
        doc.status === 'completed' || doc.status === 'abandoned'
          ? doc.status
          : 'in_progress',
      winner: (doc.winner as GameDocument['winner']) ?? null,
      finalScore: (doc.finalScore as GameDocument['finalScore']) ?? null,
      moveCount: typeof doc.moveCount === 'number' ? doc.moveCount : 0,
      createdAt: toIsoString(doc.createdAt),
      updatedAt: toIsoString(doc.updatedAt),
    }));

    return { success: true, games };
  } catch (error) {
    console.error('Failed to query saved games:', error);
    return { success: false, message: 'Could not load saved games.' };
  }
}

export async function createGame(
  gameSettings: Pick<GameDocument, 'gameMode' | 'userPlayer' | 'difficulty' | 'aiDifficulties'>
) {
  try {
    const gamesCollection = await getCollection<GameDocument>('games');
    const validatedData = GameDBSchema.parse({
      ...gameSettings,
      moveHistory: [],
      status: 'in_progress',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const result = await gamesCollection.insertOne(validatedData);
    return { success: true as const, gameId: result.insertedId.toString() };
  } catch (error) {
    console.error('Failed to create game:', error);
    return { success: false as const, message: 'Could not start a new game.' };
  }
}

export async function getGameById(gameId: string): Promise<
  | { success: true; game: SerializedGameDocument }
  | { success: false; message: string }
> {
  if (!ObjectId.isValid(gameId)) return { success: false, message: 'Invalid game ID.' };
  try {
    const gamesCollection = await getCollection<GameDocument>('games');
    const game = await gamesCollection.findOne({ _id: new ObjectId(gameId) });
    if (!game) return { success: false, message: 'Game not found.' };
    return { success: true, game: serializeGameDocument(game) };
  } catch (error) {
    console.error('Failed to get game:', error);
    return { success: false, message: 'Error retrieving game data.' };
  }
}

export async function listRecentGames(limit = 15) {
  return queryGameSummaries(limit);
}

export async function listActiveGames(limit = 15) {
  return queryGameSummaries(limit, 'in_progress');
}

export async function addMovesToGame(gameId: string, moves: MoveHistoryItem[]) {
  if (!ObjectId.isValid(gameId)) return { success: false as const, message: 'Invalid game ID.' };
  try {
    const validatedMoves = MoveHistoryBatchSchema.parse(moves);
    const gamesCollection = await getCollection<GameDocument>('games');
    const result = await gamesCollection.updateOne(
      { _id: new ObjectId(gameId) },
      {
        $push: { moveHistory: { $each: validatedMoves } },
        $set: { status: 'in_progress', updatedAt: new Date() },
      }
    );
    if (result.matchedCount === 0) return { success: false as const, message: 'Game not found.' };
    return { success: true as const };
  } catch (error) {
    console.error('Failed to add moves:', error);
    return { success: false as const, message: 'Could not save the move(s).' };
  }
}

export async function addMoveToGame(gameId: string, moveData: z.infer<typeof MoveHistoryItemSchema>) {
  return addMovesToGame(gameId, [moveData]);
}

export async function undoMovesInGame(gameId: string, movesToUndo: number) {
  if (!ObjectId.isValid(gameId)) return { success: false as const, message: 'Invalid game ID.' };
  try {
    const count = UndoCountSchema.parse(movesToUndo);
    const gamesCollection = await getCollection<GameDocument>('games');
    const objectId = new ObjectId(gameId);
    const game = await gamesCollection.findOne({ _id: objectId }, { projection: { moveHistory: 1 } });
    if (!game) return { success: false as const, message: 'Game not found.' };

    const currentHistory = Array.isArray(game.moveHistory) ? game.moveHistory : [];
    const updatedHistory = currentHistory.slice(0, Math.max(0, currentHistory.length - count));
    await gamesCollection.updateOne(
      { _id: objectId },
      {
        $set: {
          moveHistory: updatedHistory,
          status: 'in_progress',
          winner: null,
          finalScore: null,
          updatedAt: new Date(),
        },
      }
    );
    return { success: true as const, moveCount: updatedHistory.length };
  } catch (error) {
    console.error('Failed to undo moves in database:', error);
    return { success: false as const, message: 'Could not sync undo to database.' };
  }
}

export async function abandonGame(gameId: string) {
  if (!ObjectId.isValid(gameId)) return { success: false as const, message: 'Invalid game ID.' };
  try {
    const gamesCollection = await getCollection<GameDocument>('games');
    await gamesCollection.updateOne(
      { _id: new ObjectId(gameId), status: 'in_progress' },
      { $set: { status: 'abandoned', updatedAt: new Date() } }
    );
    return { success: true as const };
  } catch (error) {
    console.error('Failed to abandon game:', error);
    return { success: false as const, message: 'Could not mark game as abandoned.' };
  }
}

export async function concludeGame(
  gameId: string,
  gameResult: { winner: Player | 'draw'; finalScore: { black: number; white: number } }
) {
  if (!ObjectId.isValid(gameId)) return { success: false as const, message: 'Invalid game ID.' };
  try {
    const validatedResult = ConcludeGameSchema.parse(gameResult);
    const gamesCollection = await getCollection<GameDocument>('games');
    const result = await gamesCollection.updateOne(
      { _id: new ObjectId(gameId) },
      {
        $set: {
          status: 'completed',
          winner: validatedResult.winner,
          finalScore: validatedResult.finalScore,
          updatedAt: new Date(),
        },
      }
    );
    if (result.matchedCount === 0) return { success: false as const, message: 'Game not found.' };
    return { success: true as const, message: 'Game saved to database!' };
  } catch (error) {
    console.error('Failed to save game:', error);
    return { success: false as const, message: 'An error occurred while saving the game.' };
  }
}
