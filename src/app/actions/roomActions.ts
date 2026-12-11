'use server';

import { z } from 'zod';
import { ObjectId, type WithId } from 'mongodb';
import { getCollection } from '@/lib/database';
import {
  GameDBSchema,
  MoveHistoryItemSchema,
  type GameDocument,
  type MoveHistoryItem,
  type RoomPlayers,
  type SerializedGameDocument,
} from '@/lib/models';

const ClientIdSchema = z.string().trim().min(1).max(128);
const MoveHistoryBatchSchema = z.array(MoveHistoryItemSchema).min(1);

function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim()) return value;
  return new Date().toISOString();
}

function serializeRoomGame(game: WithId<GameDocument>): SerializedGameDocument {
  const moves: MoveHistoryItem[] = [];
  if (Array.isArray(game.moveHistory)) {
    for (const item of game.moveHistory) {
      const parsed = MoveHistoryItemSchema.safeParse(item);
      if (parsed.success) moves.push(parsed.data);
    }
  }
  const rp = game.roomPlayers;
  return {
    _id: game._id.toString(),
    gameMode: game.gameMode === 'onlinePvP' ? 'onlinePvP' : game.gameMode === 'aiVsAi' ? 'aiVsAi' : 'playerVsAi',
    userPlayer: game.userPlayer === 'black' || game.userPlayer === 'white' ? game.userPlayer : null,
    ...(typeof game.difficulty === 'number' && { difficulty: game.difficulty }),
    ...(game.aiDifficulties && { aiDifficulties: game.aiDifficulties }),
    ...(rp && {
      roomPlayers: {
        blackJoined: Boolean(rp.blackJoined),
        whiteJoined: Boolean(rp.whiteJoined),
        blackClientId: rp.blackClientId ?? null,
        whiteClientId: rp.whiteClientId ?? null,
      },
    }),
    moveHistory: moves,
    status: game.status === 'completed' || game.status === 'abandoned' ? game.status : 'in_progress',
    winner: game.winner ?? null,
    finalScore: game.finalScore
      ? { black: Number(game.finalScore.black ?? 0), white: Number(game.finalScore.white ?? 0) }
      : null,
    createdAt: toIsoString(game.createdAt),
    updatedAt: toIsoString(game.updatedAt),
  };
}

export async function createOnlineRoom(hostColor: 'black' | 'white', clientId: string) {
  try {
    const validClientId = ClientIdSchema.parse(clientId);
    const gamesCollection = await getCollection<GameDocument>('games');
    const roomPlayers: RoomPlayers = {
      blackJoined: hostColor === 'black',
      whiteJoined: hostColor === 'white',
      blackClientId: hostColor === 'black' ? validClientId : null,
      whiteClientId: hostColor === 'white' ? validClientId : null,
    };

    const validatedData = GameDBSchema.parse({
      gameMode: 'onlinePvP',
      userPlayer: null,
      roomPlayers,
      moveHistory: [],
      status: 'in_progress',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await gamesCollection.insertOne(validatedData);
    return {
      success: true as const,
      roomId: result.insertedId.toString(),
      assignedColor: hostColor,
      roomPlayers,
    };
  } catch (error) {
    console.error('Failed to create online room:', error);
    return { success: false as const, message: 'Could not create online game room.' };
  }
}

export async function joinOnlineRoom(roomId: string, clientId: string): Promise<
  | { success: true; game: SerializedGameDocument; assignedColor: 'black' | 'white' | null }
  | { success: false; message: string }
> {
  if (!ObjectId.isValid(roomId)) {
    return { success: false, message: 'Invalid Room / Match ID.' };
  }
  try {
    const validClientId = ClientIdSchema.parse(clientId);
    const gamesCollection = await getCollection<GameDocument>('games');
    const objectId = new ObjectId(roomId);
    const existing = await gamesCollection.findOne({ _id: objectId });
    if (!existing) {
      return { success: false, message: 'Match / room not found.' };
    }

    if (existing.gameMode !== 'onlinePvP') {
      return { success: true, game: serializeRoomGame(existing), assignedColor: existing.userPlayer ?? 'black' };
    }

    const rp = existing.roomPlayers ?? { blackJoined: false, whiteJoined: false };
    if (rp.blackClientId === validClientId) {
      return { success: true, game: serializeRoomGame(existing), assignedColor: 'black' };
    }
    if (rp.whiteClientId === validClientId) {
      return { success: true, game: serializeRoomGame(existing), assignedColor: 'white' };
    }

    if (!rp.whiteJoined) {
      const claimWhite = await gamesCollection.updateOne(
        { _id: objectId, 'roomPlayers.whiteJoined': { $ne: true } },
        {
          $set: {
            'roomPlayers.whiteJoined': true,
            'roomPlayers.whiteClientId': validClientId,
            updatedAt: new Date(),
          },
        }
      );
      if (claimWhite.modifiedCount > 0) {
        const updated = await gamesCollection.findOne({ _id: objectId });
        if (updated) return { success: true, game: serializeRoomGame(updated), assignedColor: 'white' };
      }
    }

    if (!rp.blackJoined) {
      const claimBlack = await gamesCollection.updateOne(
        { _id: objectId, 'roomPlayers.blackJoined': { $ne: true } },
        {
          $set: {
            'roomPlayers.blackJoined': true,
            'roomPlayers.blackClientId': validClientId,
            updatedAt: new Date(),
          },
        }
      );
      if (claimBlack.modifiedCount > 0) {
        const updated = await gamesCollection.findOne({ _id: objectId });
        if (updated) return { success: true, game: serializeRoomGame(updated), assignedColor: 'black' };
      }
    }

    const latest = await gamesCollection.findOne({ _id: objectId });
    return {
      success: true,
      game: serializeRoomGame(latest ?? existing),
      assignedColor: null,
    };
  } catch (error) {
    console.error('Failed to join online room:', error);
    return { success: false, message: 'Could not join online game room.' };
  }
}

export async function pollOnlineRoom(roomId: string): Promise<
  | { success: true; game: SerializedGameDocument }
  | { success: false; message: string }
> {
  if (!ObjectId.isValid(roomId)) {
    return { success: false, message: 'Invalid Room ID.' };
  }
  try {
    const gamesCollection = await getCollection<GameDocument>('games');
    const game = await gamesCollection.findOne({ _id: new ObjectId(roomId) });
    if (!game) {
      return { success: false, message: 'Room not found.' };
    }
    return { success: true, game: serializeRoomGame(game) };
  } catch (error) {
    console.error('Failed to poll room:', error);
    return { success: false, message: 'Could not sync room state.' };
  }
}

export async function submitOnlineMove(
  roomId: string,
  clientId: string,
  expectedMoveCount: number,
  moves: MoveHistoryItem[]
) {
  if (!ObjectId.isValid(roomId)) return { success: false as const, message: 'Invalid Room ID.' };
  try {
    const validClientId = ClientIdSchema.parse(clientId);
    const validatedMoves = MoveHistoryBatchSchema.parse(moves);
    const gamesCollection = await getCollection<GameDocument>('games');
    const objectId = new ObjectId(roomId);
    const current = await gamesCollection.findOne({ _id: objectId });
    if (!current) return { success: false as const, message: 'Room not found.' };

    const mover = validatedMoves[0].player;
    const expectedOwner =
      mover === 'black' ? current.roomPlayers?.blackClientId : current.roomPlayers?.whiteClientId;
    if (expectedOwner && expectedOwner !== validClientId) {
      return { success: false as const, message: 'Not your turn or seat.' };
    }

    const result = await gamesCollection.updateOne(
      { _id: objectId, moveHistory: { $size: expectedMoveCount } },
      {
        $push: { moveHistory: { $each: validatedMoves } },
        $set: { status: 'in_progress', updatedAt: new Date() },
      }
    );
    if (result.matchedCount === 0) {
      return { success: false as const, message: 'Board changed by opponent; syncing latest state.' };
    }
    return { success: true as const };
  } catch (error) {
    console.error('Failed to submit online move:', error);
    return { success: false as const, message: 'Could not submit move.' };
  }
}
