import type { Db } from 'mongodb';

let indexesEnsurePromise: Promise<void> | null = null;

/**
 * Ensures indexes exist over active (`status: 'in_progress'`) and recent games.
 * Runs at most once per server process lifecycle.
 */
export async function ensureGameIndexes(database: Db): Promise<void> {
  if (!indexesEnsurePromise) {
    indexesEnsurePromise = (async () => {
      try {
        const games = database.collection('games');
        await Promise.all([
          games.createIndex(
            { updatedAt: -1 },
            {
              name: 'idx_active_games_updated_at',
              partialFilterExpression: { status: 'in_progress' },
            }
          ),
          games.createIndex(
            { status: 1, updatedAt: -1 },
            { name: 'idx_games_status_updated_at' }
          ),
          games.createIndex(
            { ownerClientId: 1, status: 1, updatedAt: -1 },
            { name: 'idx_games_owner_status_updated_at' }
          ),
          games.createIndex(
            { updatedAt: -1 },
            { name: 'idx_games_updated_at_desc' }
          ),
        ]);
      } catch (error) {
        console.warn('Could not ensure MongoDB indexes on games collection:', error);
      }
    })();
  }
  return indexesEnsurePromise;
}
