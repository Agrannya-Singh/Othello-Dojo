'use server';

import { z } from 'zod';
import { getCollection } from '@/lib/database';
import type { Player } from '@/types/othello';
import { ObjectId } from 'mongodb';
import {
  GameDBSchema,
  MoveHistoryItemSchema,
  type GameDocument,
  type GameSummary,
  type MoveHistoryItem,
  type SerializedGameDocument,
} from '@/lib/models';
import { serializeGameDocument, toIsoString } from '@/lib/game-serializer';

const MoveHistoryBatchSchema = z.array(MoveHistoryItemSchema).min(1);
const UndoCountSchema = z.number().int().min(1);
const ConcludeGameSchema = z.object({
  winner: z.enum(['black', 'white', 'draw']),
  finalScore: z.object({ black: z.number().int().min(0), white: z.number().int().min(0) }),
});

async function queryGameSummaries(
  limit: number,
  matchStage?: Record<string, unknown>
): Promise<{ success: true; games: GameSummary[] } | { success: false; message: string }> {
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  try {
    const gamesCollection = await getCollection<GameDocument>('games');
    const pipeline: Array<Record<string, unknown>> = [];
    if (matchStage && Object.keys(matchStage).length > 0) {
      pipeline.push({ $match: matchStage });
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
  gameSettings: Pick<
    GameDocument,
    'gameMode' | 'userPlayer' | 'ownerClientId' | 'difficulty' | 'aiDifficulties'
  >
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
  return queryGameSummaries(limit, { status: 'in_progress' });
}

/**
 * Least-privilege listing: requires a non-empty clientId and returns ONLY games
 * owned by or seated for this client (plus legacy unowned games in browser cache).
 * Even if another user's gameId is injected into cachedGameIds, it is denied.
 */
export async function listBrowserGames(
  clientId: string,
  cachedGameIds: string[],
  filter: 'active' | 'all' = 'active',
  limit = 15
) {
  const trimmedClientId = clientId.trim();
  if (!trimmedClientId) {
    return { success: true as const, games: [] as GameSummary[] };
  }

  const validObjectIds = cachedGameIds
    .filter((id) => ObjectId.isValid(id))
    .slice(0, 30)
    .map((id) => new ObjectId(id));

  const ownershipClauses: Array<Record<string, unknown>> = [
    { ownerClientId: trimmedClientId },
    { 'roomPlayers.blackClientId': trimmedClientId },
    { 'roomPlayers.whiteClientId': trimmedClientId },
  ];
  if (validObjectIds.length > 0) {
    ownershipClauses.push({ _id: { $in: validObjectIds }, ownerClientId: null });
  }

  const matchStage: Record<string, unknown> = { $or: ownershipClauses };
  if (filter === 'active') {
    matchStage.status = 'in_progress';
  }

  return queryGameSummaries(limit, matchStage);
}

function isAuthorizedForGame(game: GameDocument, clientId?: string): boolean {
  const trimmed = clientId?.trim();
  if (!trimmed) return true;
  if (!game.ownerClientId && !game.roomPlayers) return true;
  if (game.ownerClientId === trimmed) return true;
  if (game.roomPlayers?.blackClientId === trimmed) return true;
  if (game.roomPlayers?.whiteClientId === trimmed) return true;
  return false;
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

export async function undoMovesInGame(gameId: string, movesToUndo: number, clientId?: string) {
  if (!ObjectId.isValid(gameId)) return { success: false as const, message: 'Invalid game ID.' };
  try {
    const count = UndoCountSchema.parse(movesToUndo);
    const gamesCollection = await getCollection<GameDocument>('games');
    const objectId = new ObjectId(gameId);
    const game = await gamesCollection.findOne(
      { _id: objectId },
      { projection: { moveHistory: 1, ownerClientId: 1, roomPlayers: 1 } }
    );
    if (!game) return { success: false as const, message: 'Game not found.' };
    if (!isAuthorizedForGame(game, clientId)) {
      return { success: false as const, message: 'Unauthorized: you do not own this game.' };
    }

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

export async function abandonGame(gameId: string, clientId?: string) {
  if (!ObjectId.isValid(gameId)) return { success: false as const, message: 'Invalid game ID.' };
  try {
    const gamesCollection = await getCollection<GameDocument>('games');
    const objectId = new ObjectId(gameId);
    if (clientId?.trim()) {
      const existing = await gamesCollection.findOne(
        { _id: objectId },
        { projection: { ownerClientId: 1, roomPlayers: 1 } }
      );
      if (existing && !isAuthorizedForGame(existing, clientId)) {
        return { success: false as const, message: 'Unauthorized: you do not own this game.' };
      }
    }
    await gamesCollection.updateOne(
      { _id: objectId, status: 'in_progress' },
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
