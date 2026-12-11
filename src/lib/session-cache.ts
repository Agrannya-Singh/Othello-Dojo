import type { GameDocument, MoveHistoryItem, SerializedGameDocument } from './models';
import type { HistoryEntry } from './game-history';
import type { Player } from '../types/othello';

const STORAGE_KEY = 'othello_dojo_active_session_v1';
const CLIENT_ID_KEY = 'othello_dojo_client_id_v1';
const BROWSER_GAMES_KEY = 'othello_dojo_my_games_v1';
let memoryClientId: string | null = null;

function writeToStorages(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      storage.setItem(key, value);
    } catch {
      // Ignore storage quota or private-mode access errors
    }
  }
}

export function getBrowserGameIds(): string[] {
  if (typeof window === 'undefined') return [];
  const raw =
    readStorageKey(window.localStorage, BROWSER_GAMES_KEY) ??
    readStorageKey(window.sessionStorage, BROWSER_GAMES_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export function recordBrowserGameId(gameId: string): void {
  const trimmed = gameId.trim();
  if (!trimmed || typeof window === 'undefined') return;
  const next = [trimmed, ...getBrowserGameIds().filter((id) => id !== trimmed)].slice(0, 30);
  writeToStorages(BROWSER_GAMES_KEY, JSON.stringify(next));
}

export function removeBrowserGameId(gameId: string): void {
  if (typeof window === 'undefined') return;
  const next = getBrowserGameIds().filter((id) => id !== gameId);
  writeToStorages(BROWSER_GAMES_KEY, JSON.stringify(next));
}

export function getOrCreateClientId(): string {
  if (typeof window === 'undefined') {
    if (!memoryClientId) memoryClientId = `srv_${Math.random().toString(36).slice(2, 12)}`;
    return memoryClientId;
  }
  const existing =
    readStorageKey(window.localStorage, CLIENT_ID_KEY) ??
    readStorageKey(window.sessionStorage, CLIENT_ID_KEY);
  if (existing) return existing;

  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `cli_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      storage.setItem(CLIENT_ID_KEY, generated);
    } catch {
      // Ignore storage errors
    }
  }
  memoryClientId = generated;
  return generated;
}

export interface CachedGameSession {
  gameId: string | null;
  gameMode: GameDocument['gameMode'];
  userPlayer: Player | null;
  difficulty: number;
  ai1Difficulty: number;
  ai2Difficulty: number;
  moveHistory: MoveHistoryItem[];
  status: 'in_progress';
  updatedAt: number;
}

export type CacheReconciliationPlan =
  | {
      action: 'clear';
      reason: 'already_completed' | 'already_abandoned';
    }
  | {
      action: 'resume';
      game: SerializedGameDocument;
      moveHistory: MoveHistoryItem[];
      missingMovesToSync: MoveHistoryItem[];
    };

export function toPersistedMoveHistory(history: HistoryEntry[]): MoveHistoryItem[] {
  return history.slice(1).map((entry) => ({
    player: entry.player,
    move: entry.move,
  }));
}

function isValidMoveItem(item: unknown): item is MoveHistoryItem {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Record<string, unknown>;
  if (candidate.player !== 'black' && candidate.player !== 'white') return false;
  if (candidate.move === null) return true;
  if (!candidate.move || typeof candidate.move !== 'object') return false;
  const move = candidate.move as Record<string, unknown>;
  return (
    typeof move.row === 'number' &&
    Number.isInteger(move.row) &&
    move.row >= 0 &&
    move.row <= 7 &&
    typeof move.col === 'number' &&
    Number.isInteger(move.col) &&
    move.col >= 0 &&
    move.col <= 7
  );
}

function readStorageKey(storage: Storage | undefined, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function readCachedGameSession(): CachedGameSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      readStorageKey(window.localStorage, STORAGE_KEY) ??
      readStorageKey(window.sessionStorage, STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;

    if (
      parsed.status !== 'in_progress' ||
      (parsed.gameMode !== 'playerVsAi' &&
        parsed.gameMode !== 'aiVsAi' &&
        parsed.gameMode !== 'onlinePvP') ||
      !Array.isArray(parsed.moveHistory) ||
      !parsed.moveHistory.every(isValidMoveItem)
    ) {
      return null;
    }

    return {
      gameId: typeof parsed.gameId === 'string' && parsed.gameId.trim() ? parsed.gameId : null,
      gameMode: parsed.gameMode,
      userPlayer:
        parsed.userPlayer === 'black' || parsed.userPlayer === 'white'
          ? parsed.userPlayer
          : null,
      difficulty: typeof parsed.difficulty === 'number' ? parsed.difficulty : 1,
      ai1Difficulty: typeof parsed.ai1Difficulty === 'number' ? parsed.ai1Difficulty : 1,
      ai2Difficulty: typeof parsed.ai2Difficulty === 'number' ? parsed.ai2Difficulty : 1,
      moveHistory: parsed.moveHistory,
      status: 'in_progress',
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function writeCachedGameSession(session: Omit<CachedGameSession, 'status' | 'updatedAt'>): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify({
    ...session,
    status: 'in_progress',
    updatedAt: Date.now(),
  } satisfies CachedGameSession);

  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      storage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Ignore storage quota or private-mode access errors
    }
  }
}

export function updateCachedGameId(gameId: string): void {
  const existing = readCachedGameSession();
  if (!existing) return;
  writeCachedGameSession({
    ...existing,
    gameId,
  });
}

export function clearCachedGameSession(): void {
  if (typeof window === 'undefined') return;
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
  }
}

function isSameMoveItem(a: MoveHistoryItem, b: MoveHistoryItem): boolean {
  if (a.player !== b.player) return false;
  if (a.move === null && b.move === null) return true;
  if (!a.move || !b.move) return false;
  return a.move.row === b.move.row && a.move.col === b.move.col;
}

function isPrefixOf(prefix: MoveHistoryItem[], full: MoveHistoryItem[]): boolean {
  if (prefix.length > full.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (!isSameMoveItem(prefix[i], full[i])) {
      return false;
    }
  }
  return true;
}

/**
 * Reconciles a browser-cached in-progress session with its MongoDB document.
 * If the tab closed while trailing moves were still in flight, recovers those
 * unsaved moves from browser cache so MongoDB and the resumed board match.
 */
export function reconcileCachedWithDb(
  cached: CachedGameSession,
  dbGame: SerializedGameDocument
): CacheReconciliationPlan {
  if (dbGame.status === 'completed') {
    return { action: 'clear', reason: 'already_completed' };
  }
  if (dbGame.status === 'abandoned') {
    return { action: 'clear', reason: 'already_abandoned' };
  }

  const dbMoves = dbGame.moveHistory ?? [];
  if (cached.moveHistory.length > dbMoves.length && isPrefixOf(dbMoves, cached.moveHistory)) {
    return {
      action: 'resume',
      game: dbGame,
      moveHistory: cached.moveHistory,
      missingMovesToSync: cached.moveHistory.slice(dbMoves.length),
    };
  }

  return {
    action: 'resume',
    game: dbGame,
    moveHistory: dbMoves,
    missingMovesToSync: [],
  };
}
