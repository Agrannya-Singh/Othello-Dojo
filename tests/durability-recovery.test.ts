import { describe, it, beforeEach } from './test-harness';
import assert from 'node:assert/strict';
import {
  createGame,
  getGameById,
  listActiveGames,
  listBrowserGames,
  addMovesToGame,
  concludeGame,
  abandonGame,
} from '@/app/actions/gameActions';
import {
  createOnlineRoom,
  joinOnlineRoom,
  pollOnlineRoom,
  submitOnlineMove,
} from '@/app/actions/roomActions';
import {
  advanceGameWithMove,
  createInitialHistory,
  reconstructGameFromMoveHistory,
} from '@/lib/game-history';
import {
  clearCachedGameSession,
  readCachedGameSession,
  reconcileCachedWithDb,
  toPersistedMoveHistory,
  updateCachedGameId,
  writeCachedGameSession,
} from '@/lib/session-cache';
import { getScore, getValidMoves } from '@/lib/othello';
import { resetMockDatabase } from './mock-database';

function createMemoryStorage(shouldThrow = false): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      if (shouldThrow) throw new Error('Storage blocked');
      map.clear();
    },
    getItem(key: string) {
      if (shouldThrow) throw new Error('Storage blocked');
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      if (shouldThrow) throw new Error('Storage blocked');
      map.delete(key);
    },
    setItem(key: string, value: string) {
      if (shouldThrow) throw new Error('Storage blocked');
      map.set(key, value);
    },
  };
}

describe('game durability & user-behavior recovery', () => {
  beforeEach(() => {
    resetMockDatabase();
  });

  it('recovers unsaved trailing moves when tab closes mid-save and marries cache to MongoDB', async () => {
    const created = await createGame({
      gameMode: 'playerVsAi',
      userPlayer: 'black',
      difficulty: 2,
    });
    assert.equal(created.success, true);
    if (!created.success) return;

    let history = createInitialHistory();
    let board = history[0].board;
    let player = history[0].nextPlayer;

    // Simulate 3 user/AI moves played locally
    for (let i = 0; i < 3; i++) {
      const move = getValidMoves(board, player)[0];
      const outcome = advanceGameWithMove(board, player, move);
      history = [...history, ...outcome.newEntries];
      board = outcome.newBoard;
      player = outcome.nextPlayer;
    }

    const allMoves = toPersistedMoveHistory(history);
    // Only the 1st move reached MongoDB before the tab abruptly closed
    await addMovesToGame(created.gameId, [allMoves[0]]);

    const dbRes = await getGameById(created.gameId);
    assert.equal(dbRes.success, true);
    if (!dbRes.success) return;

    const plan = reconcileCachedWithDb(
      {
        gameId: created.gameId,
        gameMode: 'playerVsAi',
        userPlayer: 'black',
        difficulty: 2,
        ai1Difficulty: 1,
        ai2Difficulty: 1,
        moveHistory: allMoves,
        status: 'in_progress',
        updatedAt: Date.now(),
      },
      dbRes.game
    );

    assert.equal(plan.action, 'resume');
    if (plan.action !== 'resume') return;
    assert.equal(plan.missingMovesToSync.length, allMoves.length - 1);

    // Sync recovered tail to MongoDB and verify board equivalence
    await addMovesToGame(created.gameId, plan.missingMovesToSync);
    const syncedDb = await getGameById(created.gameId);
    assert.equal(syncedDb.success, true);
    if (!syncedDb.success) return;

    const reconstructed = reconstructGameFromMoveHistory(
      syncedDb.game.moveHistory,
      syncedDb.game.status
    );
    assert.deepEqual(reconstructed.board, board);
    assert.deepEqual(reconstructed.score, getScore(board));
    assert.equal(reconstructed.currentPlayer, player);
  });

  it('clears hanging browser cache if MongoDB already marked the game completed or abandoned', async () => {
    const g1 = await createGame({ gameMode: 'playerVsAi', userPlayer: 'black', difficulty: 1 });
    const g2 = await createGame({ gameMode: 'playerVsAi', userPlayer: 'white', difficulty: 1 });
    assert.equal(g1.success && g2.success, true);
    if (!g1.success || !g2.success) return;

    await concludeGame(g1.gameId, { winner: 'black', finalScore: { black: 35, white: 29 } });
    await abandonGame(g2.gameId);

    const db1 = await getGameById(g1.gameId);
    const db2 = await getGameById(g2.gameId);
    assert.equal(db1.success && db2.success, true);
    if (!db1.success || !db2.success) return;

    const baseCache = {
      gameId: g1.gameId,
      gameMode: 'playerVsAi' as const,
      userPlayer: 'black' as const,
      difficulty: 1,
      ai1Difficulty: 1,
      ai2Difficulty: 1,
      moveHistory: [{ player: 'black' as const, move: { row: 2, col: 3 } }],
      status: 'in_progress' as const,
      updatedAt: Date.now(),
    };

    assert.deepEqual(reconcileCachedWithDb(baseCache, db1.game), {
      action: 'clear',
      reason: 'already_completed',
    });
    assert.deepEqual(reconcileCachedWithDb({ ...baseCache, gameId: g2.gameId }, db2.game), {
      action: 'clear',
      reason: 'already_abandoned',
    });
  });

  it('falls back to sessionStorage when localStorage is blocked or cleared', () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = {
      localStorage: createMemoryStorage(true),
      sessionStorage: createMemoryStorage(false),
    };

    try {
      writeCachedGameSession({
        gameId: null,
        gameMode: 'aiVsAi',
        userPlayer: null,
        difficulty: 1,
        ai1Difficulty: 2,
        ai2Difficulty: 4,
        moveHistory: [{ player: 'black', move: { row: 2, col: 3 } }],
      });

      updateCachedGameId('507f1f77bcf86cd799439011');
      const restored = readCachedGameSession();
      assert.ok(restored);
      assert.equal(restored.gameId, '507f1f77bcf86cd799439011');
      assert.equal(restored.moveHistory.length, 1);

      clearCachedGameSession();
      assert.equal(readCachedGameSession(), null);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
    }
  });

  it('listActiveGames returns only in_progress games and tolerates missing/empty moveHistory', async () => {
    const active = await createGame({ gameMode: 'playerVsAi', userPlayer: 'black', difficulty: 3 });
    const done = await createGame({ gameMode: 'playerVsAi', userPlayer: 'white', difficulty: 2 });
    const dropped = await createGame({ gameMode: 'aiVsAi', userPlayer: null, aiDifficulties: { ai1: 1, ai2: 2 } });
    assert.equal(active.success && done.success && dropped.success, true);
    if (!active.success || !done.success || !dropped.success) return;

    await addMovesToGame(active.gameId, [{ player: 'black', move: { row: 2, col: 3 } }]);
    await concludeGame(done.gameId, { winner: 'white', finalScore: { black: 20, white: 44 } });
    await abandonGame(dropped.gameId);

    const activeList = await listActiveGames(10);
    assert.equal(activeList.success, true);
    if (!activeList.success) return;

    assert.equal(activeList.games.length, 1);
    assert.equal(activeList.games[0]._id, active.gameId);
    assert.equal(activeList.games[0].moveCount, 1);

    // Ensure malformed/undefined moveHistory never crashes board reconstruction
    const safe = reconstructGameFromMoveHistory(
      undefined as unknown as [],
      'in_progress'
    );
    assert.deepEqual(safe.score, { black: 2, white: 2 });
    assert.equal(safe.currentPlayer, 'black');
  });

  it('online room supports 2-player joining, seat recovery on reconnect, and spectator overflow', async () => {
    const hostId = 'client-host-1';
    const guestId = 'client-guest-2';
    const watcherId = 'client-watcher-3';

    const created = await createOnlineRoom('black', hostId);
    assert.equal(created.success, true);
    if (!created.success) return;

    // Guest joins open white seat
    const guestJoin = await joinOnlineRoom(created.roomId, guestId);
    assert.equal(guestJoin.success, true);
    if (!guestJoin.success) return;
    assert.equal(guestJoin.assignedColor, 'white');
    assert.equal(guestJoin.game.roomPlayers?.blackJoined, true);
    assert.equal(guestJoin.game.roomPlayers?.whiteJoined, true);

    // Host closes tab and reconnects with same clientId -> gets black seat back
    const hostReconnect = await joinOnlineRoom(created.roomId, hostId);
    assert.equal(hostReconnect.success, true);
    if (hostReconnect.success) {
      assert.equal(hostReconnect.assignedColor, 'black');
    }

    // 3rd user becomes spectator
    const spectatorJoin = await joinOnlineRoom(created.roomId, watcherId);
    assert.equal(spectatorJoin.success, true);
    if (spectatorJoin.success) {
      assert.equal(spectatorJoin.assignedColor, null);
    }

    // Host (black) submits move 0; guest cannot hijack black's move or duplicate move count
    const hijack = await submitOnlineMove(created.roomId, guestId, 0, [
      { player: 'black', move: { row: 2, col: 3 } },
    ]);
    assert.equal(hijack.success, false);

    const validMove = await submitOnlineMove(created.roomId, hostId, 0, [
      { player: 'black', move: { row: 2, col: 3 } },
    ]);
    assert.equal(validMove.success, true);

    const staleCount = await submitOnlineMove(created.roomId, guestId, 0, [
      { player: 'white', move: { row: 2, col: 2 } },
    ]);
    assert.equal(staleCount.success, false);

    const polled = await pollOnlineRoom(created.roomId);
    assert.equal(polled.success, true);
    if (polled.success) {
      assert.equal(polled.game.moveHistory.length, 1);
    }
  });

  it('listBrowserGames scopes access strictly to clientId ownership and browser-cached IDs', async () => {
    const mine = await createGame({
      gameMode: 'playerVsAi',
      userPlayer: 'black',
      ownerClientId: 'browser-a',
      difficulty: 2,
    });
    const stranger = await createGame({
      gameMode: 'playerVsAi',
      userPlayer: 'white',
      ownerClientId: 'browser-b',
      difficulty: 3,
    });
    assert.equal(mine.success && stranger.success, true);
    if (!mine.success || !stranger.success) return;

    // Fresh browser with no clientId and no cached IDs sees nothing
    const emptyRes = await listBrowserGames('', [], 'active', 10);
    assert.equal(emptyRes.success, true);
    if (emptyRes.success) assert.equal(emptyRes.games.length, 0);

    // Browser A sees only its own game, never Browser B's game
    const browserARes = await listBrowserGames('browser-a', [], 'active', 10);
    assert.equal(browserARes.success, true);
    if (browserARes.success) {
      assert.equal(browserARes.games.length, 1);
      assert.equal(browserARes.games[0]._id, mine.gameId);
    }

    // Passing cached game ID grants access to that explicitly cached/shared match
    const withCachedId = await listBrowserGames('browser-a', [stranger.gameId], 'active', 10);
    assert.equal(withCachedId.success, true);
    if (withCachedId.success) {
      assert.equal(withCachedId.games.length, 2);
    }
  });
});
