import { ObjectId } from 'mongodb';
import type { GameDocument } from '@/lib/models';

type StoredGameDoc = GameDocument & { _id: ObjectId };

let store: StoredGameDoc[] = [];

export function resetMockDatabase(): void {
  store = [];
}

export function getMockGamesSnapshot(): StoredGameDoc[] {
  return store.map((doc) => ({
    ...doc,
    moveHistory: doc.moveHistory.map((m) => ({
      player: m.player,
      move: m.move ? { ...m.move } : null,
    })),
  }));
}

function getNestedValue(obj: Record<string, unknown>, dotPath: string): unknown {
  return dotPath.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj);
}

function setNestedValue(obj: Record<string, unknown>, dotPath: string, value: unknown): void {
  const parts = dotPath.split('.');
  let cursor: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (!cursor[key] || typeof cursor[key] !== 'object') {
      cursor[key] = {};
    } else {
      cursor[key] = { ...(cursor[key] as Record<string, unknown>) };
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]] = value;
}

function matchesClause(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or' && Array.isArray(expected)) {
      if (!expected.some((sub) => matchesClause(doc, sub as Record<string, unknown>))) {
        return false;
      }
      continue;
    }

    const actual = key.includes('.') ? getNestedValue(doc, key) : doc[key];

    if (expected instanceof ObjectId) {
      if (!(actual instanceof ObjectId) || !actual.equals(expected)) {
        return false;
      }
    } else if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      const ops = expected as Record<string, unknown>;
      if ('$ne' in ops && actual === ops.$ne) return false;
      if ('$size' in ops && (!Array.isArray(actual) || actual.length !== ops.$size)) return false;
      if ('$in' in ops && Array.isArray(ops.$in)) {
        const matched = ops.$in.some((item) =>
          item instanceof ObjectId && actual instanceof ObjectId ? item.equals(actual) : item === actual
        );
        if (!matched) return false;
      }
    } else if (expected === null) {
      if (actual !== null && actual !== undefined) {
        return false;
      }
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function matchesFilter(doc: StoredGameDoc, filter: Record<string, unknown>): boolean {
  return matchesClause(doc as unknown as Record<string, unknown>, filter);
}

function applyProjection<T extends Record<string, unknown>>(
  doc: StoredGameDoc,
  projection?: Record<string, 0 | 1>
): T {
  if (!projection) {
    return { ...doc } as unknown as T;
  }
  const out: Record<string, unknown> = { _id: doc._id };
  for (const [key, include] of Object.entries(projection)) {
    if (include === 1) {
      out[key] = doc[key as keyof StoredGameDoc];
    }
  }
  return out as T;
}

class InMemoryGamesCollection {
  async insertOne(doc: GameDocument): Promise<{ insertedId: ObjectId }> {
    const _id = new ObjectId();
    store.push({ ...doc, _id });
    return { insertedId: _id };
  }

  async findOne(
    filter: Record<string, unknown>,
    options?: { projection?: Record<string, 0 | 1> }
  ): Promise<Record<string, unknown> | null> {
    const found = store.find((doc) => matchesFilter(doc, filter));
    if (!found) return null;
    return applyProjection(found, options?.projection);
  }

  async updateOne(
    filter: Record<string, unknown>,
    update: {
      $push?: { moveHistory?: { $each?: GameDocument['moveHistory'] } | GameDocument['moveHistory'][number] };
      $set?: Partial<GameDocument>;
    }
  ): Promise<{ matchedCount: number; modifiedCount: number }> {
    const idx = store.findIndex((doc) => matchesFilter(doc, filter));
    if (idx === -1) {
      return { matchedCount: 0, modifiedCount: 0 };
    }

    const existing = { ...store[idx] };
    if (update.$push?.moveHistory) {
      const pushSpec = update.$push.moveHistory;
      const items =
        typeof pushSpec === 'object' && pushSpec !== null && '$each' in pushSpec && Array.isArray(pushSpec.$each)
          ? pushSpec.$each
          : [pushSpec as GameDocument['moveHistory'][number]];
      existing.moveHistory = [...existing.moveHistory, ...items];
    }

    if (update.$set) {
      for (const [key, val] of Object.entries(update.$set)) {
        if (key.includes('.')) {
          setNestedValue(existing as unknown as Record<string, unknown>, key, val);
        } else {
          (existing as unknown as Record<string, unknown>)[key] = val;
        }
      }
    }

    store[idx] = existing;
    return { matchedCount: 1, modifiedCount: 1 };
  }

  aggregate<T = Record<string, unknown>>(pipeline: Array<Record<string, unknown>>) {
    let rows: Array<Record<string, unknown>> = store.map((d) => ({ ...d }));

    for (const stage of pipeline) {
      if ('$match' in stage && stage.$match) {
        const filter = stage.$match as Record<string, unknown>;
        rows = rows.filter((row) => matchesClause(row, filter));
      } else if ('$sort' in stage && stage.$sort) {
        const sortSpec = stage.$sort as Record<string, 1 | -1>;
        const [[field, dir]] = Object.entries(sortSpec);
        rows.sort((a, b) => {
          const av = a[field] instanceof Date ? (a[field] as Date).getTime() : Number(a[field] ?? 0);
          const bv = b[field] instanceof Date ? (b[field] as Date).getTime() : Number(b[field] ?? 0);
          return dir === -1 ? bv - av : av - bv;
        });
      } else if ('$limit' in stage && typeof stage.$limit === 'number') {
        rows = rows.slice(0, stage.$limit);
      } else if ('$project' in stage && stage.$project) {
        const proj = stage.$project as Record<string, unknown>;
        rows = rows.map((row) => {
          const projected: Record<string, unknown> = { _id: row._id };
          for (const [key, rule] of Object.entries(proj)) {
            if (rule === 1) {
              projected[key] = row[key];
            } else if (key === 'moveCount') {
              const history = Array.isArray(row.moveHistory) ? row.moveHistory : [];
              projected.moveCount = history.length;
            }
          }
          return projected;
        });
      }
    }

    return {
      toArray: async () => rows as T[],
    };
  }
}

export async function getCollection<T = GameDocument>(_collectionName: string) {
  return new InMemoryGamesCollection() as unknown as import('mongodb').Collection<T & import('mongodb').Document>;
}
