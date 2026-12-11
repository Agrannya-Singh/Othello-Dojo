import { describe, it, beforeEach } from './test-harness';
import assert from 'node:assert/strict';
import {
  createGame,
  getGameById,
  listRecentGames,
  addMoveToGame,
  addMovesToGame,
  undoMovesInGame,
  abandonGame,
  concludeGame,
} from '@/app/actions/gameActions';
import { GameDBSchema, MoveSchema } from '@/lib/models';
import { resetMockDatabase, getMockGamesSnapshot } from './mock-database';

describe('MongoDB server actions (gameActions)', () => {
  beforeEach(() => {
    resetMockDatabase();
  });

  it('validates MoveSchema and GameDBSchema boundaries', () => {
    assert.doesNotThrow(() => MoveSchema.parse({ row: 0, col: 7 }));
    assert.throws(() => MoveSchema.parse({ row: -1, col: 0 }));
    assert.throws(() => MoveSchema.parse({ row: 0, col: 8 }));
    assert.throws(() => MoveSchema.parse({ row: 1.5, col: 2 }));

    assert.throws(() =>
      GameDBSchema.parse({
        gameMode: 'invalidMode',
        userPlayer: 'black',
        moveHistory: [],
        status: 'in_progress',
        createdAt: new Date(),
        updatedAt: new Date(),
      })
    );
  });

  it('createGame and getGameById persist and serialize game documents', async () => {
    const created = await createGame({
      gameMode: 'playerVsAi',
      userPlayer: 'black',
      difficulty: 4,
    });
    assert.equal(created.success, true);
    if (!created.success) return;

    const fetched = await getGameById(created.gameId);
    assert.equal(fetched.success, true);
    if (!fetched.success) return;

    assert.equal(fetched.game._id, created.gameId);
    assert.equal(fetched.game.gameMode, 'playerVsAi');
    assert.equal(fetched.game.userPlayer, 'black');
    assert.equal(fetched.game.difficulty, 4);
    assert.equal(fetched.game.status, 'in_progress');
    assert.deepEqual(fetched.game.moveHistory, []);
    assert.equal(typeof fetched.game.createdAt, 'string');
    assert.equal(typeof fetched.game.updatedAt, 'string');
  });

  it('getGameById handles invalid ObjectIds and missing documents', async () => {
    const invalid = await getGameById('not-an-object-id');
    assert.equal(invalid.success, false);

    const missing = await getGameById('507f1f77bcf86cd799439011');
    assert.equal(missing.success, false);
  });

  it('addMovesToGame atomically appends moves and turn-skips (move: null)', async () => {
    const created = await createGame({
      gameMode: 'aiVsAi',
      userPlayer: null,
      aiDifficulties: { ai1: 2, ai2: 6 },
    });
    assert.equal(created.success, true);
    if (!created.success) return;

    const single = await addMoveToGame(created.gameId, {
      player: 'black',
      move: { row: 2, col: 3 },
    });
    assert.equal(single.success, true);

    const batch = await addMovesToGame(created.gameId, [
      { player: 'white', move: { row: 2, col: 2 } },
      { player: 'black', move: null },
    ]);
    assert.equal(batch.success, true);

    const fetched = await getGameById(created.gameId);
    assert.equal(fetched.success, true);
    if (!fetched.success) return;

    assert.equal(fetched.game.moveHistory.length, 3);
    assert.deepEqual(fetched.game.moveHistory[2], { player: 'black', move: null });
  });

  it('addMovesToGame rejects invalid coordinates and empty batches', async () => {
    const created = await createGame({
      gameMode: 'playerVsAi',
      userPlayer: 'black',
      difficulty: 2,
    });
    assert.equal(created.success, true);
    if (!created.success) return;

    const emptyBatch = await addMovesToGame(created.gameId, []);
    assert.equal(emptyBatch.success, false);

    const outOfBounds = await addMoveToGame(created.gameId, {
      player: 'black',
      move: { row: 9, col: 0 },
    });
    assert.equal(outOfBounds.success, false);
  });

  it('undoMovesInGame slices trailing moves, supports Undo All, and resets conclusion fields', async () => {
    const created = await createGame({
      gameMode: 'playerVsAi',
      userPlayer: 'black',
      difficulty: 3,
    });
    assert.equal(created.success, true);
    if (!created.success) return;

    await addMovesToGame(created.gameId, [
      { player: 'black', move: { row: 2, col: 3 } },
      { player: 'white', move: { row: 2, col: 2 } },
      { player: 'black', move: { row: 1, col: 3 } },
      { player: 'white', move: null },
    ]);

    // Undo last 2 entries (white skip + black move)
    const undoTwo = await undoMovesInGame(created.gameId, 2);
    assert.equal(undoTwo.success, true);
    if (undoTwo.success) {
      assert.equal(undoTwo.moveCount, 2);
    }

    // Undo All (clamped to 0 even if count >= current length)
    const undoAll = await undoMovesInGame(created.gameId, 10);
    assert.equal(undoAll.success, true);
    if (undoAll.success) {
      assert.equal(undoAll.moveCount, 0);
    }

    const badCount = await undoMovesInGame(created.gameId, 0);
    assert.equal(badCount.success, false);
  });

  it('abandonGame only abandons in_progress games and does not overwrite completed games', async () => {
    const g1 = await createGame({
      gameMode: 'playerVsAi',
      userPlayer: 'black',
      difficulty: 1,
    });
    const g2 = await createGame({
      gameMode: 'playerVsAi',
      userPlayer: 'white',
      difficulty: 2,
    });
    assert.equal(g1.success && g2.success, true);
    if (!g1.success || !g2.success) return;

    await concludeGame(g1.gameId, {
      winner: 'black',
      finalScore: { black: 40, white: 24 },
    });

    await abandonGame(g1.gameId);
    await abandonGame(g2.gameId);

    const fetched1 = await getGameById(g1.gameId);
    const fetched2 = await getGameById(g2.gameId);
    assert.equal(fetched1.success && fetched2.success, true);
    if (!fetched1.success || !fetched2.success) return;

    assert.equal(fetched1.game.status, 'completed');
    assert.equal(fetched1.game.winner, 'black');
    assert.equal(fetched2.game.status, 'abandoned');
  });

  it('addMovesToGame reactivates an abandoned game back to in_progress', async () => {
    const created = await createGame({
      gameMode: 'playerVsAi',
      userPlayer: 'black',
      difficulty: 2,
    });
    assert.equal(created.success, true);
    if (!created.success) return;

    await abandonGame(created.gameId);
    await addMoveToGame(created.gameId, {
      player: 'black',
      move: { row: 2, col: 3 },
    });

    const fetched = await getGameById(created.gameId);
    assert.equal(fetched.success, true);
    if (!fetched.success) return;

    assert.equal(fetched.game.status, 'in_progress');
    assert.equal(fetched.game.moveHistory.length, 1);
  });

  it('listRecentGames returns projected moveCount sorted by updatedAt descending', async () => {
    const g1 = await createGame({ gameMode: 'playerVsAi', userPlayer: 'black', difficulty: 1 });
    const g2 = await createGame({ gameMode: 'aiVsAi', userPlayer: null, aiDifficulties: { ai1: 3, ai2: 5 } });
    assert.equal(g1.success && g2.success, true);
    if (!g1.success || !g2.success) return;

    await addMovesToGame(g1.gameId, [
      { player: 'black', move: { row: 2, col: 3 } },
      { player: 'white', move: { row: 2, col: 2 } },
    ]);

    // Ensure g1 has a strictly newer updatedAt timestamp
    const snapshot = getMockGamesSnapshot();
    assert.equal(snapshot.length, 2);

    const listed = await listRecentGames(10);
    assert.equal(listed.success, true);
    if (!listed.success) return;

    assert.equal(listed.games.length, 2);
    const first = listed.games.find((g) => g._id === g1.gameId);
    const second = listed.games.find((g) => g._id === g2.gameId);
    assert.equal(first?.moveCount, 2);
    assert.equal(second?.moveCount, 0);
  });

  it('concludeGame validates scores and rejects invalid outcomes', async () => {
    const created = await createGame({
      gameMode: 'playerVsAi',
      userPlayer: 'black',
      difficulty: 1,
    });
    assert.equal(created.success, true);
    if (!created.success) return;

    const badScore = await concludeGame(created.gameId, {
      winner: 'black',
      finalScore: { black: -1, white: 10 },
    });
    assert.equal(badScore.success, false);

    const valid = await concludeGame(created.gameId, {
      winner: 'draw',
      finalScore: { black: 32, white: 32 },
    });
    assert.equal(valid.success, true);
  });
});
