// Full-text retrieval ranking (Step 20): any query word can match, chunks with
// every word rank first, partial matches are labelled, and the original
// all-words mode is still available. Quality numbers live in evals/src/rag.

import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, schema } from '../../src/server/db';
import { searchKnowledge } from '../../src/server/rag/retrieve';

let courseId = '';
const ids: Record<string, string> = {};

beforeAll(async () => {
  const [course] = await db.insert(schema.courses).values({ slug: `rag-${randomUUID()}`, title: 'Retrieval fixture', description: 'Fixture course for retrieval tests.', status: 'ready', source: 'seed' }).returning();
  courseId = course!.id;
  const [doc] = await db.insert(schema.documents).values({ courseId, title: 'Fixture notes', kind: 'upload' }).returning();
  const texts = {
    all: 'Heaps keep the smallest priority at the root, and a priority queue pops it in logarithmic time.',
    two: 'A heap is a tree stored in an array; parents sit before their children.',
    one: 'Priority is how urgent a task is.',
    none: 'Graphs connect vertices with edges.',
  };
  let ordinal = 0;
  for (const [key, content] of Object.entries(texts)) {
    const [c] = await db.insert(schema.chunks).values({ documentId: doc!.id, courseId, ordinal: ordinal++, context: 'Fixture notes', content }).returning();
    ids[key] = c!.id;
  }
});

describe('searchKnowledge full-text ranking', () => {
  it('ranks chunks with every query word first, then partial matches, and labels them', async () => {
    const hits = await searchKnowledge({ courseId, query: 'heap priority queue', k: 10 });
    expect(hits[0]!.id).toBe(ids.all);
    expect(hits[0]!.via).toEqual(['keyword']);
    expect(hits.map((h) => h.id).sort()).toEqual([ids.all, ids.two, ids.one].sort());
    expect(hits.slice(1).every((h) => h.via.includes('keyword (partial)'))).toBe(true);
    expect(hits.map((h) => h.id)).not.toContain(ids.none);
  });

  it('answers a broad query that no single chunk fully matches (the Step 19 case)', async () => {
    expect(await searchKnowledge({ courseId, query: 'heap graph tree', k: 5, textMatch: 'all' })).toEqual([]);
    const hits = await searchKnowledge({ courseId, query: 'heap graph tree', k: 5 });
    expect(hits[0]!.id).toBe(ids.two); // two of the three words beat one
    expect(hits.map((h) => h.id)).toContain(ids.none);
  });

  it('keeps the original all-words mode, and returns nothing for stop words only', async () => {
    expect((await searchKnowledge({ courseId, query: 'heap priority queue', textMatch: 'all' })).map((h) => h.id)).toEqual([ids.all]);
    expect(await searchKnowledge({ courseId, query: 'the of and is' })).toEqual([]);
  });

  it('can switch the keyword retriever off (vector-only runs in evals)', async () => {
    expect(await searchKnowledge({ courseId, query: 'heap priority queue', channels: { text: false } })).toEqual([]);
  });

  it('applies a coverage floor to partial matches only', async () => {
    // "two" and "one" each contain 1 of the 3 query words; "all" contains every word.
    expect((await searchKnowledge({ courseId, query: 'heap priority queue', minCoverage: 0.6 })).map((h) => h.id)).toEqual([ids.all]);
    expect(await searchKnowledge({ courseId, query: 'heap priority queue', minCoverage: 0.3 })).toHaveLength(3);
  });
});

describe('searchKnowledge vector similarity floor', () => {
  // Unit vectors with a chosen cosine similarity to the query (e0): no API calls.
  const DIMS = 1024;
  const at = (cos: number) => Array.from({ length: DIMS }, (_, i) => (i === 0 ? cos : i === 1 ? Math.sqrt(1 - cos * cos) : 0));
  const query = at(1);

  beforeAll(async () => {
    const { eq } = await import('drizzle-orm');
    await db.update(schema.chunks).set({ embedding: at(0.9) }).where(eq(schema.chunks.id, ids.all!));
    await db.update(schema.chunks).set({ embedding: at(0.4) }).where(eq(schema.chunks.id, ids.two!));
    await db.update(schema.chunks).set({ embedding: at(0.2) }).where(eq(schema.chunks.id, ids.one!));
  });

  const vectorOnly = (minSimilarity?: number) =>
    searchKnowledge({ courseId, query: 'unused', channels: { text: false }, queryVector: query, minSimilarity }).then((hs) => hs.map((h) => h.id));

  it('drops vector hits below the shipped floor (MIN_SIMILARITY = 0.35)', async () => {
    expect(await vectorOnly()).toEqual([ids.all, ids.two]);
  });

  it('returns every embedded chunk with no floor, and honours a stricter one', async () => {
    expect(await vectorOnly(0)).toEqual([ids.all, ids.two, ids.one]);
    expect(await vectorOnly(0.5)).toEqual([ids.all]);
    expect(await vectorOnly(0.95)).toEqual([]);
  });
});
