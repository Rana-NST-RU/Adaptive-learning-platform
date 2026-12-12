// ─────────────────────────────────────────────────────────────────────────────
// Hybrid knowledge retrieval for agents (docs/ARCHITECTURE.md §5).
//   1. full-text search (Postgres tsvector) and vector search (pgvector),
//      full-text ranked by coverage: chunks with every query word first, then
//      chunks with some of them (a strict AND returned nothing for broad
//      queries like "python loops functions"; see evals/src/rag),
//   2. fused with reciprocal-rank fusion (RRF, k = 60),
//   3. graph expansion: boost chunks of the target concept and its
//      prerequisites (recursive CTE over concept_edges).
// Vector search is skipped when embeddings aren't configured, and its hits
// can be held to a cosine-similarity floor (MIN_SIMILARITY).
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { embedQuery } from './embed';

export interface RetrievedChunk {
  id: string;
  title: string;
  content: string;
  conceptId: string | null;
  score: number;
  via: string[];
}

const RRF_K = 60;
/**
 * Default coverage floor for partial full-text matches. evals/src/rag sweeps
 * it: any floor trades on-topic hits for fewer off-topic matches (0.34 → hit@5
 * 1.00 → 0.90, off-topic answered 0.50 → 0.25). Grounding matters more, and
 * agents judge relevance (the Tutor declines off-topic asks, the Verifier
 * rejects ungrounded items), so no floor; partial matches are labelled instead.
 */
export const MIN_COVERAGE = 0;
/**
 * Cosine-similarity floor for vector hits. Nearest-neighbour search always
 * returns k chunks, however unrelated the query, so without a floor every
 * off-topic question is "answered". Measured on voyage-3.5 (evals/src/rag,
 * EVAL_RAG_VECTORS=1): on-topic queries' best match scores 0.42–0.70, off-topic
 * 0.27–0.45 (median 0.34). At 0.35 on-topic hit@5 is unchanged and recall@5
 * drops 0.81 → 0.80, while off-topic queries answered by vector search fall
 * 100% → 38%; at 0.45, 19% of on-topic queries return nothing. The scale is
 * model-specific: re-run the sweep before changing VOYAGE_MODEL.
 */
export const MIN_SIMILARITY = 0.35;

export async function searchKnowledge(opts: {
  courseId: string;
  query: string;
  conceptId?: string;
  k?: number;
  /**
   * 'ranked' (default): any query word can match; chunks matching all of them
   * rank first. 'all': only chunks matching every word (the original
   * behaviour, kept for the retrieval eval's baseline).
   */
  textMatch?: 'ranked' | 'all';
  /**
   * Ranked mode only: a chunk matching some but not all query words must
   * contain at least this share of them (keeps off-topic queries from
   * matching on one incidental word). Chunks matching every word always pass.
   */
  minCoverage?: number;
  /** Vector channel only: drop chunks whose cosine similarity to the query is below this. */
  minSimilarity?: number;
  /** Which retrievers to use (both by default; vector only when embeddings are configured). */
  channels?: { text?: boolean; vector?: boolean };
  /** A precomputed query embedding (evals batch them); null = no vector search. */
  queryVector?: number[] | null;
}): Promise<RetrievedChunk[]> {
  const k = Math.min(10, opts.k ?? 5);
  const pool = k * 4;
  const conceptId = opts.conceptId ?? null;
  const useText = opts.channels?.text ?? true;
  const useVector = opts.channels?.vector ?? true;
  const qvec = !useVector ? null : opts.queryVector !== undefined ? opts.queryVector : await embedQuery(opts.query);
  const strictOnly = opts.textMatch === 'all';
  const minCoverage = opts.minCoverage ?? MIN_COVERAGE;
  const minSimilarity = opts.minSimilarity ?? MIN_SIMILARITY;
  const qvecLiteral = qvec ? `[${qvec.join(',')}]` : null;
  // Share of the query's lexemes present in the chunk.
  const coverage = sql`(cardinality(array(select unnest(tsvector_to_array(c.tsv)) intersect select unnest(q.lexemes)))::real / greatest(1, cardinality(q.lexemes)))`;
  const match = strictOnly
    ? sql`c.tsv @@ q.strict`
    : sql`c.tsv @@ coalesce(q.loose, q.strict) and (c.tsv @@ q.strict or ${coverage} >= ${minCoverage})`;
  const order = strictOnly
    ? sql`ts_rank(c.tsv, q.strict) desc, c.ordinal, c.content`
    : sql`(c.tsv @@ q.strict) desc, ts_rank(c.tsv, coalesce(q.loose, q.strict)) desc, c.ordinal, c.content`;

  const rows = await db.execute<{
    id: string;
    context: string | null;
    content: string;
    concept_id: string | null;
    ordinal: number;
    fts_rank: number | null;
    all_words: boolean | null;
    vec_rank: number | null;
    near: boolean;
    exact: boolean;
  }>(sql`
    with recursive near(id, depth) as (
      select ${conceptId}::uuid, 0
      union
      select e.from_concept, near.depth + 1
      from concept_edges e join near on e.to_concept = near.id
      where near.depth < 2 and e.kind = 'prerequisite'
    ),
    q as (
      select websearch_to_tsquery('english', ${opts.query}) as strict,
             -- the same words OR-ed: plainto_tsquery gives 'a' & 'b', which becomes 'a' | 'b'
             nullif(replace(plainto_tsquery('english', ${opts.query})::text, ' & ', ' | '), '')::tsquery as loose,
             tsvector_to_array(to_tsvector('english', ${opts.query})) as lexemes
    ),
    fts as (
      select c.id, row_number() over (order by ${order}) as r, (c.tsv @@ q.strict) as all_words
      from chunks c, q
      where ${useText} and c.course_id = ${opts.courseId}::uuid and ${match}
      order by ${order}
      limit ${pool}
    ),
    vec as (
      -- <=> is cosine distance, so similarity = 1 − distance
      select c.id, row_number() over (order by c.embedding <=> ${qvecLiteral}::vector, c.ordinal, c.content) as r
      from chunks c
      where ${qvec !== null} and c.course_id = ${opts.courseId}::uuid and c.embedding is not null
        and 1 - (c.embedding <=> ${qvecLiteral}::vector) >= ${minSimilarity}
      order by c.embedding <=> ${qvecLiteral}::vector, c.ordinal, c.content
      limit ${pool}
    ),
    own as (
      select c.id from chunks c where c.course_id = ${opts.courseId}::uuid and c.concept_id = ${conceptId}::uuid order by c.ordinal, c.content limit 3
    ),
    ids as (select id from fts union select id from vec union select id from own)
    select c.id, c.context, c.content, c.concept_id, c.ordinal,
           fts.r as fts_rank, fts.all_words, vec.r as vec_rank,
           (c.concept_id in (select id from near where depth > 0)) as near,
           (c.concept_id = ${conceptId}::uuid) as exact
    from ids
    join chunks c on c.id = ids.id
    left join fts on fts.id = c.id
    left join vec on vec.id = c.id`);

  return rows
    .map((r) => {
      const via: string[] = [];
      let score = 0;
      if (r.fts_rank != null) {
        score += 1 / (RRF_K + Number(r.fts_rank));
        via.push(r.all_words ? 'keyword' : 'keyword (partial)');
      }
      if (r.vec_rank != null) {
        score += 1 / (RRF_K + Number(r.vec_rank));
        via.push('semantic');
      }
      if (r.exact) {
        score += 1 / RRF_K; // as strong as a rank-1 hit
        via.push('concept');
      } else if (r.near) {
        score += 0.3 / RRF_K;
        via.push('prerequisite');
      }
      return { id: r.id, title: r.context ?? 'Untitled', content: r.content, conceptId: r.concept_id, score, via, ordinal: Number(r.ordinal) };
    })
    // Ties break on position, then text (not the random id), so the order doesn't depend on how rows happen to be stored (Step 48: a second seed course shifted it).
    .sort((a, b) => b.score - a.score || a.ordinal - b.ordinal || (a.content < b.content ? -1 : a.content > b.content ? 1 : 0))
    .slice(0, k)
    .map(({ ordinal: _, ...hit }) => hit);
}
