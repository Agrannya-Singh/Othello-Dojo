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
  finalScore: z.object({
    black: z.number().int().min(0),
    white: z.number().int().min(0),
  }),
});

function serializeGameDocument(game: WithId<GameDocument>): SerializedGameDocument {
  return {
    ...game,
    _id: game._id.toString(),
    createdAt: game.createdAt instanceof Date ? game.createdAt.toISOString() : String(game.createdAt),
    updatedAt: game.updatedAt instanceof Date ? game.updatedAt.toISOString() : String(game.updatedAt),
  };
}

/**
 * Creates a new game record in the database.
 * @returns The ID of the newly created game document.
 */
export async function createGame(
  gameSettings: Pick<GameDocument, 'gameMode' | 'userPlayer' | 'difficulty' | 'aiDifficulties'>
) {
  try {
    const gamesCollection = await getCollection<GameDocument>('games');
    const newGameData: GameDocument = {
      ...gameSettings,
      moveHistory: [],
      status: 'in_progress',
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const validatedData = GameDBSchema.parse(newGameData);
    const result = await gamesCollection.insertOne(validatedData);

    return { success: true as const, gameId: result.insertedId.toString() };
  } catch (error) {
    console.error('Failed to create game:', error);
    return { success: false as const, message: 'Could not start a new game.' };
  }
}

/**
 * Retrieves a specific game from the database by its ID.
 */
export async function getGameById(gameId: string): Promise<
  | { success: true; game: SerializedGameDocument }
  | { success: false; message: string }
> {
  if (!ObjectId.isValid(gameId)) {
    return { success: false, message: 'Invalid game ID.' };
  }
  try {
    const gamesCollection = await getCollection<GameDocument>('games');
    const game = await gamesCollection.findOne({ _id: new ObjectId(gameId) });

    if (!game) {
      return { success: false, message: 'Game not found.' };
    }

    return { success: true, game: serializeGameDocument(game) };
  } catch (error) {
    console.error('Failed to get game:', error);
    return { success: false, message: 'Error retrieving game data.' };
  }
}

/**
 * Lists recent games stored in MongoDB without transferring full moveHistory arrays.
 */
export async function listRecentGames(limit = 15): Promise<
  | { success: true; games: GameSummary[] }
  | { success: false; message: string }
> {
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  try {
    const gamesCollection = await getCollection<GameDocument>('games');
    const docs = await gamesCollection
      .aggregate<{
        _id: ObjectId;
        gameMode: GameDocument['gameMode'];
        userPlayer: GameDocument['userPlayer'];
        difficulty?: number;
        aiDifficulties?: GameDocument['aiDifficulties'];
        status: GameDocument['status'];
        winner?: GameDocument['winner'];
        finalScore?: GameDocument['finalScore'];
        moveCount: number;
        createdAt: Date | string;
        updatedAt: Date | string;
      }>([
        { $sort: { updatedAt: -1 } },
        { $limit: safeLimit },
        {
          $project: {
            gameMode: 1,
            userPlayer: 1,
            difficulty: 1,
            aiDifficulties: 1,
            status: 1,
            winner: 1,
            finalScore: 1,
            createdAt: 1,
            updatedAt: 1,
            moveCount: { $size: { $ifNull: ['$moveHistory', []] } },
          },
        },
      ])
      .toArray();

    const games: GameSummary[] = docs.map((doc) => ({
      _id: doc._id.toString(),
      gameMode: doc.gameMode,
      userPlayer: doc.userPlayer ?? null,
      difficulty: doc.difficulty,
      aiDifficulties: doc.aiDifficulties,
      status: doc.status,
      winner: doc.winner,
      finalScore: doc.finalScore,
      moveCount: doc.moveCount ?? 0,
      createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt),
      updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : String(doc.updatedAt),
    }));

    return { success: true, games };
  } catch (error) {
    console.error('Failed to list recent games:', error);
    return { success: false, message: 'Could not load saved games.' };
  }
}

/**
 * Atomically appends one or more move entries (including turn skips with move: null)
 * to a game's moveHistory array.
 */
export async function addMovesToGame(gameId: string, moves: MoveHistoryItem[]) {
  if (!ObjectId.isValid(gameId)) {
    return { success: false as const, message: 'Invalid game ID.' };
  }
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

    if (result.matchedCount === 0) {
      return { success: false as const, message: 'Game not found.' };
    }
    return { success: true as const };
  } catch (error) {
    console.error('Failed to add moves:', error);
    return { success: false as const, message: 'Could not save the move(s).' };
  }
}

/**
 * Adds a single move (or turn skip) to a game's history.
 */
export async function addMoveToGame(gameId: string, moveData: z.infer<typeof MoveHistoryItemSchema>) {
  return addMovesToGame(gameId, [moveData]);
}

/**
 * Removes the last `movesToUndo` entries from a game's moveHistory in MongoDB
 * so undo / advanced undo / undo-all stays synchronized with the UI.
 */
export async function undoMovesInGame(gameId: string, movesToUndo: number) {
  if (!ObjectId.isValid(gameId)) {
    return { success: false as const, message: 'Invalid game ID.' };
  }
  try {
    const count = UndoCountSchema.parse(movesToUndo);
    const gamesCollection = await getCollection<GameDocument>('games');
    const objectId = new ObjectId(gameId);

    const game = await gamesCollection.findOne(
      { _id: objectId },
      { projection: { moveHistory: 1 } }
    );

    if (!game) {
      return { success: false as const, message: 'Game not found.' };
    }

    const currentHistory = Array.isArray(game.moveHistory) ? game.moveHistory : [];
    const targetLength = Math.max(0, currentHistory.length - count);
    const updatedHistory = currentHistory.slice(0, targetLength);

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

/**
 * Marks an active in-progress game as abandoned (e.g., when reset mid-game).
 */
export async function abandonGame(gameId: string) {
  if (!ObjectId.isValid(gameId)) {
    return { success: false as const, message: 'Invalid game ID.' };
  }
  try {
    const gamesCollection = await getCollection<GameDocument>('games');
    await gamesCollection.updateOne(
      { _id: new ObjectId(gameId), status: 'in_progress' },
      {
        $set: {
          status: 'abandoned',
          updatedAt: new Date(),
        },
      }
    );
    return { success: true as const };
  } catch (error) {
    console.error('Failed to abandon game:', error);
    return { success: false as const, message: 'Could not mark game as abandoned.' };
  }
}

/**
 * Updates a game record when it concludes.
 */
export async function concludeGame(
  gameId: string,
  gameResult: { winner: Player | 'draw'; finalScore: { black: number; white: number } }
) {
  if (!ObjectId.isValid(gameId)) {
    return { success: false as const, message: 'Invalid game ID.' };
  }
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
    if (result.matchedCount === 0) {
      return { success: false as const, message: 'Game not found.' };
    }
    return { success: true as const, message: 'Game saved to database!' };
  } catch (error) {
    console.error('Failed to save game:', error);
    return { success: false as const, message: 'An error occurred while saving the game.' };
  }
}
