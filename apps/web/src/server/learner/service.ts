// ─────────────────────────────────────────────────────────────────────────────
// Learner service: the hot path. Every step and every answer runs through the
// deterministic engine. No LLM call is on this path. Agents are woken
// asynchronously through the Conductor (docs/ARCHITECTURE.md §4.2).
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { and, count, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import {
  applyAttempt,
  eloPredict,
  guessFor,
  ELO_TUNING,
  calibration,
  chooseNextAction,
  deriveUxPolicy,
  detectAffect,
  effectiveMastery,
  retrievability,
  selectItem,
  statusOf,
  isDue,
  PLACEMENT,
  placementEstimates,
  placementUpdate,
  type AffectEstimate,
  type ConceptNode,
  type ConceptState,
  type NextAction,
  type UxPolicy,
} from '@alp/engine';
import { db, schema } from '../db';
import type { ItemOption, SessionPlan } from '../db/schema';
import { HttpError } from '../auth';
import { visibleCourses } from './visibility';
import { emit, type ConductorEvent } from '../conductor';
import { agentsOn } from '../agents/runtime';
import { gradeOpenResponse, gradeToCorrect } from '../agents/diagnostician';
import { matchesByRule } from '../agents/grader';
import { examplesOf, gradeCode, type CodeGrade } from '../code/exercise';
import type { Json, TestResult } from '../code/compare';
import { MIN_ANSWERS_FOR_REFLECTION } from '../agents/coach';
import {
  EXPECTED_LATENCY_MS,
  optionCountOf,
  loadGraph,
  loadItemSummaries,
  loadStates,
  answeredCounts,
  recentItemIds,
  recentSignals,
  saveState,
  sessionSignals,
} from './repo';
import { activePlacement, finishPlacement, initialPlacement, placementProbe, savePlacementAnswer } from './placement';
import { recordTiming, timed, type StepOp } from '../obs/timing';

// ── View models sent to the client (never include answers) ─────────────────

export interface ItemView {
  id: string;
  format: 'mcq' | 'true_false' | 'short_answer' | 'code_output' | 'code_exercise';
  stem: string;
  /** For code_exercise, the starter code the learner edits. */
  code: string | null;
  codeLanguage: string | null;
  options: Array<{ id: string; text: string }>;
  hintCount: number;
  /** code_exercise only: the visible tests, shown as examples. */
  examples?: Array<{ args: Json[]; expected: Json }>;
}

export interface StepView {
  sessionId: string;
  kind: NextAction['kind'] | 'placement';
  concept: { id: string; name: string; summary: string; lesson: string | null } | null;
  item: ItemView | null;
  ux: UxPolicy;
  affect: AffectEstimate;
  why: string[];
  plan: SessionPlan | null;
  progress: { answered: number; correct: number; minutes: number };
  /** Whether AI agents (tutor etc.) are available on this server. */
  agents: boolean;
  /** Set while the step is a placement probe. */
  placement: { asked: number; min: number; max: number } | null;
  /**
   * Set when there is no question to show yet: `writing` while the Author has
   * a job queued or running, `delayed` when its last attempt ended without
   * questions (quota, budget, error, all rejected), `unavailable` with no agents.
   */
  questions?: 'writing' | 'delayed' | 'unavailable';
}

/** Whether questions for a concept with an empty pool are on their way (see StepView.questions). */
async function questionStatus(conceptId: string): Promise<NonNullable<StepView['questions']>> {
  if (!(await agentsOn())) return 'unavailable';
  const [job] = await db
    .select({ status: schema.jobs.status })
    .from(schema.jobs)
    .where(eq(schema.jobs.dedupeKey, `author:${conceptId}`))
    .orderBy(desc(schema.jobs.createdAt))
    .limit(1);
  // No job yet: the pool_low just emitted is still being queued.
  return !job || job.status === 'queued' || job.status === 'running' ? 'writing' : 'delayed';
}

export interface FeedbackView {
  correct: boolean;
  correctOptionId: string | null;
  correctAnswer: string;
  explanation: string;
  optionFeedback: string | null;
  misconception: string | null;
  mastery: { conceptId: string; name: string; before: number; after: number };
  events: string[];
  /** code_exercise only: tests passed, and details for the visible tests. */
  code?: CodeFeedback;
  /** Set for a placement probe: the UI moves straight on, and shows a summary when `done`. */
  placement?: { asked: number; max: number; done: boolean; mastered: number | null; concepts: number };
}

export interface CodeFeedback {
  passed: number;
  total: number;
  /** Why the run stopped early, in words, if it did. */
  problem: string | null;
  results: TestResult[];
}

function codeFeedback(g: CodeGrade): CodeFeedback {
  const problem = g.loadError
    ? `Your code didn't run: ${g.loadError}`
    : g.status === 'timeout'
      ? 'Your code ran out of time (5 seconds). Look for a loop that never ends, or a slower approach than needed.'
      : g.status === 'output_limit'
        ? 'Your code wrote too much output and was stopped.'
        : g.status === 'crashed'
          ? 'Your code crashed the interpreter (often very deep recursion or too much memory).'
          : null;
  return { passed: g.score.passed, total: g.score.total, problem, results: g.score.results };
}

/** UI policy while placing: no hints, timer, confidence prompt or celebration. */
function placementUx(asked: number): UxPolicy {
  return {
    mode: 'focus',
    hintPolicy: 'after_attempt',
    explanationDepth: 'brief',
    tone: 'neutral',
    showTimer: false,
    askConfidence: false,
    celebration: 0,
    density: 'standard',
    suggestedQuestionsLeft: Math.max(0, PLACEMENT.maxQuestions - asked),
    suggestBreak: false,
    tutorNudge: null,
    reasons: ['Placement: a few questions across the course, so practice can skip what you already know.'],
  };
}

export function toItemView(row: typeof schema.items.$inferSelect): ItemView {
  return {
    id: row.id,
    format: row.format,
    stem: row.stem,
    code: row.code,
    codeLanguage: row.codeLanguage,
    options: row.options.map((o) => ({ id: o.id, text: o.text })),
    hintCount: row.hints.length,
    ...(row.format === 'code_exercise' && { examples: examplesOf(row.exercise) }),
  };
}

/** Clears the current item and its help counters (after an answer or at session end). */
const NO_CURRENT_ITEM = { currentItemId: null, currentHints: 0, currentTutorTurns: 0, currentProbe: false } as const;

async function getSession(userId: string, sessionId: string) {
  const s = await db.query.sessions.findFirst({ where: eq(schema.sessions.id, sessionId) });
  if (!s || s.userId !== userId) throw new HttpError(404, 'Session not found');
  return s;
}

// ── Enrolment & sessions ───────────────────────────────────────────────────

export async function enroll(userId: string, courseId: string) {
  const course = await db.query.courses.findFirst({ where: and(eq(schema.courses.id, courseId), visibleCourses(userId)) });
  if (!course) throw new HttpError(404, 'Course not available');
  const { nodes } = await loadGraph(courseId);
  const profile = await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, userId), columns: { selfRatedLevel: true } });
  // A new enrolment starts with placement; enrolling again changes nothing.
  await db
    .insert(schema.enrollments)
    .values({ userId, courseId, placement: initialPlacement(profile?.selfRatedLevel ?? 2, nodes) })
    .onConflictDoNothing();
  await loadStates(userId, nodes.map((n) => n.id)); // initialise priors (placement overwrites them when it finishes)
  return course;
}

export async function startSession(userId: string, courseId: string): Promise<StepView> {
  const enrolled = await db.query.enrollments.findFirst({
    where: and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, courseId)),
  });
  // Enrolled and still allowed: leaving a class closes a teacher's course, but keeps the progress (Step 54).
  const open = enrolled && (await db.query.courses.findFirst({ where: and(eq(schema.courses.id, courseId), visibleCourses(userId)), columns: { id: true } }));
  if (!open) throw new HttpError(403, 'Not enrolled in this course');

  // Close any session left open.
  await db
    .update(schema.sessions)
    .set({ endedAt: new Date() })
    .where(and(eq(schema.sessions.userId, userId), sql`${schema.sessions.endedAt} is null`));

  const [session] = await db.insert(schema.sessions).values({ userId, courseId }).returning();
  void emit({ type: 'session_started', userId, sessionId: session!.id });
  return nextStep(userId, session!.id);
}

export async function endSession(userId: string, sessionId: string) {
  const s = await getSession(userId, sessionId);
  if (!s.endedAt) {
    const [signals, probes] = await Promise.all([sessionSignals(sessionId), sessionSignals(sessionId, { placement: true })]);
    const summary = {
      answered: signals.length,
      correct: signals.filter((a) => a.correct).length,
      placement: probes.length,
      minutes: Math.round((Date.now() - s.startedAt.getTime()) / 60_000),
      calibration: calibration(signals),
    };
    await db.update(schema.sessions).set({ endedAt: new Date(), summary, ...NO_CURRENT_ITEM }).where(eq(schema.sessions.id, sessionId));
    void emit({ type: 'session_ended', userId, sessionId });
    return summary;
  }
  return s.summary;
}

// ── Next step ──────────────────────────────────────────────────────────────

/** Choose the next question (or placement probe, or break), timed for the admin console (Phase J observability). */
export function nextStep(userId: string, sessionId: string): Promise<StepView> {
  return timed(() => chooseNext(userId, sessionId), () => 'next');
}

async function chooseNext(userId: string, sessionId: string): Promise<StepView> {
  const session = await getSession(userId, sessionId);
  if (session.endedAt) throw new HttpError(409, 'Session has ended');

  const profile = await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, userId) });
  const { nodes, byId } = await loadGraph(session.courseId);
  const conceptIds = nodes.map((n) => n.id);

  const belief = await activePlacement(userId, session.courseId);
  if (belief) {
    const probe = await placementProbe(belief, nodes);
    if (probe) return placementStep(userId, session, probe, belief, byId);
    await finishPlacement(userId, session.courseId, belief); // finished, or no items to probe with
  }

  const [states, signals, allSignals] = await Promise.all([
    loadStates(userId, conceptIds),
    sessionSignals(sessionId),
    recentSignals(userId),
  ]);

  const now = new Date();
  const minutes = (now.getTime() - session.startedAt.getTime()) / 60_000;
  const affect = detectAffect(signals);
  const plan = session.plan && (!session.plan.expiresAt || new Date(session.plan.expiresAt) > now) ? session.plan : null;

  const action = chooseNextAction({
    nodes,
    states,
    recent: signals,
    affect: affect.state,
    now,
    sessionMinutes: minutes,
    questionsThisSession: signals.length,
    override: plan ? { focusConceptId: plan.focusConceptId ?? undefined, targetDelta: plan.targetDelta, expiresAt: plan.expiresAt } : null,
  });

  const ux = deriveUxPolicy({
    affect,
    action,
    calibration: calibration(allSignals),
    sessionMinutes: minutes,
    questionsThisSession: signals.length,
    dailyGoalMinutes: profile?.dailyGoalMinutes ?? 20,
    modeOverride: plan?.modeOverride ?? null,
  });

  // Affect transitions wake the Learning Director.
  const prevMode = session.lastUx?.mode;
  if (prevMode && prevMode !== ux.mode && signals.length >= 3) {
    void emit({ type: 'affect_changed', userId, sessionId, from: prevMode, to: ux.mode });
  }

  const progress = {
    answered: signals.length,
    correct: signals.filter((a) => a.correct).length,
    minutes: Math.round(minutes),
  };

  let itemRow: typeof schema.items.$inferSelect | null = null;
  const why = [...action.reasons];

  if (action.kind !== 'break' && action.conceptId) {
    const st = states[action.conceptId]!;
    const pool = await loadItemSummaries([action.conceptId]);
    const [recent, answered] = await Promise.all([recentItemIds(userId), answeredCounts(userId, action.conceptId)]);
    const recentSet = new Set(recent.map((r) => r.itemId));
    let choice = selectItem(pool, st, action.targetSuccess, recentSet, undefined, answered);

    if (choice.needsGeneration) {
      void emit({ type: 'pool_low', userId, conceptId: action.conceptId, idealDifficulty: choice.idealDifficulty });
    }
    // Everything seen recently: fall back to the least-recently seen item.
    if (!choice.item && pool.length) {
      const lastSeen = new Map<string, number>();
      recent.forEach((r, i) => {
        if (!lastSeen.has(r.itemId)) lastSeen.set(r.itemId, i);
      });
      const oldest = [...pool].sort((a, b) => (lastSeen.get(b.id) ?? 1e9) - (lastSeen.get(a.id) ?? 1e9))[0]!;
      choice = { ...selectItem([oldest], st, action.targetSuccess, new Set()), needsGeneration: true };
      why.push('Repeating an earlier question while fresh ones are being written for you.');
    }
    if (choice.item) {
      itemRow = (await db.query.items.findFirst({ where: eq(schema.items.id, choice.item.id) })) ?? null;
      why.push(choice.why);
    }
  }

  await db
    .update(schema.sessions)
    .set({ currentItemId: itemRow?.id ?? null, currentHints: 0, currentTutorTurns: 0, currentProbe: false, currentWhy: why, lastUx: ux })
    .where(eq(schema.sessions.id, sessionId));

  const c = action.conceptId ? byId.get(action.conceptId) : null;
  return {
    sessionId,
    kind: action.kind,
    concept: c ? { id: c.id, name: c.name, summary: c.summary, lesson: c.lesson } : null,
    item: itemRow ? toItemView(itemRow) : null,
    ux,
    affect,
    why,
    plan,
    progress,
    agents: (await agentsOn()),
    placement: null,
    ...(!itemRow && action.kind !== 'break' && action.conceptId ? { questions: await questionStatus(action.conceptId) } : {}),
  };
}

async function placementStep(
  userId: string,
  session: typeof schema.sessions.$inferSelect,
  probe: NonNullable<Awaited<ReturnType<typeof placementProbe>>>,
  belief: NonNullable<Awaited<ReturnType<typeof activePlacement>>>,
  byId: Awaited<ReturnType<typeof loadGraph>>['byId'],
): Promise<StepView> {
  const itemRow = (await db.query.items.findFirst({ where: eq(schema.items.id, probe.item.id) }))!;
  const asked = belief.answers.length;
  const why = [probe.why, `Placement question ${asked + 1} of at most ${PLACEMENT.maxQuestions}. It's fine not to know: a wrong answer here is useful information, not a mark against you.`];
  const ux = placementUx(asked);
  await db
    .update(schema.sessions)
    .set({ currentItemId: itemRow.id, currentHints: 0, currentTutorTurns: 0, currentProbe: true, currentWhy: why, lastUx: ux })
    .where(eq(schema.sessions.id, session.id));
  // Progress during placement counts the placement questions.
  const signals = await sessionSignals(session.id, { placement: true });
  const c = byId.get(probe.conceptId)!;
  return {
    sessionId: session.id,
    kind: 'placement',
    concept: { id: c.id, name: c.name, summary: c.summary, lesson: null },
    item: toItemView(itemRow),
    ux,
    affect: { state: 'unknown', confidence: 0, evidence: [] },
    why,
    plan: null,
    progress: {
      answered: signals.length,
      correct: signals.filter((a) => a.correct).length,
      minutes: Math.round((Date.now() - session.startedAt.getTime()) / 60_000),
    },
    agents: (await agentsOn()),
    placement: { asked, min: PLACEMENT.minQuestions, max: PLACEMENT.maxQuestions },
  };
}

/** Stop placement now ("skip the rest"): what was answered so far still places the learner. */
export async function stopPlacement(userId: string, sessionId: string) {
  const session = await getSession(userId, sessionId);
  const belief = await activePlacement(userId, session.courseId);
  if (!belief) return { mastered: null, concepts: null };
  const mastered = await finishPlacement(userId, session.courseId, belief, { stoppedByLearner: true });
  await db.update(schema.sessions).set(NO_CURRENT_ITEM).where(eq(schema.sessions.id, sessionId));
  return { mastered, concepts: belief.ids.length };
}

// ── Answer ─────────────────────────────────────────────────────────────────

function gradeByRule(item: typeof schema.items.$inferSelect, response: string) {
  if (item.format === 'mcq' || item.format === 'true_false' || (item.format === 'code_output' && item.options.length)) {
    const chosen: ItemOption | undefined = item.options.find((o) => o.id === response);
    if (!chosen) throw new HttpError(400, 'Unknown option');
    return { correct: response === item.answer, chosen };
  }
  return { correct: matchesByRule(item, response), chosen: undefined };
}

/** Rule grading, then the Grader for free text the rule can't accept. */
async function gradeResponse(userId: string, item: typeof schema.items.$inferSelect, response: string) {
  if (item.format === 'code_exercise') {
    if (!item.exercise) throw new HttpError(500, 'This exercise has no tests');
    const g = await gradeCode(item.exercise, response);
    if (g.status === 'unavailable') throw new HttpError(503, 'Code exercises are unavailable right now. Your answer was not recorded.');
    if (g.status === 'too_long') throw new HttpError(400, 'That code is too long (20 KB at most).');
    // All tests must pass to count as correct for knowledge tracing; the share passed is shown.
    return { correct: g.score.correct, chosen: undefined, misconceptionId: null, gradedBy: 'run' as const, agentFeedback: null, code: codeFeedback(g) };
  }
  const byRule = gradeByRule(item, response);
  let { correct } = byRule;
  const { chosen } = byRule;
  let misconceptionId = !correct ? (chosen?.misconceptionId ?? null) : null;
  let gradedBy: 'rule' | 'agent' | 'run' = 'rule';
  let agentFeedback: string | null = null;

  if (item.format === 'short_answer' && !correct && (await agentsOn())) {
    const concept = (await db.query.concepts.findFirst({ where: eq(schema.concepts.id, item.conceptId) }))!;
    try {
      const g = await gradeOpenResponse({ userId, item, concept, response });
      correct = gradeToCorrect(g);
      misconceptionId = correct ? null : g.misconceptionId;
      agentFeedback = g.feedback;
      gradedBy = 'agent';
    } catch (e) {
      console.warn('[grading] agent grading unavailable, keeping rule result', (e as Error).message);
    }
  }
  return { correct, chosen, misconceptionId, gradedBy, agentFeedback, code: undefined };
}

/**
 * A placement probe answer: updates the stored belief only. The attempt is
 * recorded (with the belief's prediction and mastery estimates) and marked as
 * placement, so history and the misconception tags stay complete while
 * practice totals, affect and the Coach leave it out (Step 37).
 */
async function submitProbeAnswer(
  userId: string,
  session: typeof schema.sessions.$inferSelect,
  item: typeof schema.items.$inferSelect,
  input: { response: string; confidence: number | null; latencyMs: number },
  grade: { correct: boolean; misconceptionId: string | null; gradedBy: 'rule' | 'agent' | 'run' },
  nodes: Awaited<ReturnType<typeof loadGraph>>['nodes'],
  byId: Awaited<ReturnType<typeof loadGraph>>['byId'],
): Promise<FeedbackView> {
  const belief = await activePlacement(userId, session.courseId);
  if (!belief) throw new HttpError(409, 'That question is no longer active');
  const summary = {
    id: item.id,
    conceptId: item.conceptId,
    difficulty: item.difficulty,
    optionCount: optionCountOf(item.format, item.options),
    timesServed: item.timesServed,
  };
  const after = placementUpdate(belief, summary, grade.correct);
  if (!(await savePlacementAnswer(userId, session.courseId, belief, after))) throw new HttpError(409, 'That question is no longer active');

  const was = placementEstimates(belief)[item.conceptId]!;
  const now = placementEstimates(after)[item.conceptId]!;
  await db.transaction(async (tx) => {
    await tx.insert(schema.attempts).values({
      userId,
      sessionId: session.id,
      itemId: item.id,
      conceptId: item.conceptId,
      response: input.response,
      correct: grade.correct,
      confidence: input.confidence,
      latencyMs: input.latencyMs,
      hintsUsed: 0,
      misconceptionId: grade.misconceptionId,
      expected: eloPredict(was.ability, item.difficulty, guessFor(summary.optionCount)),
      pKnownBefore: was.mastery,
      pKnownAfter: now.mastery,
      gradedBy: grade.gradedBy,
      placement: true,
      // On the app's clock, like the placement's finishedAt, so replay (§4.21) orders them as they happened.
      createdAt: new Date(),
    });
    await tx.update(schema.sessions).set(NO_CURRENT_ITEM).where(eq(schema.sessions.id, session.id));
  });

  const done = (await placementProbe(after, nodes)) === null;
  const mastered = done ? await finishPlacement(userId, session.courseId, after) : null;
  const concept = byId.get(item.conceptId)!;
  const correctOption = item.options.find((o) => o.id === item.answer);
  return {
    correct: grade.correct,
    correctOptionId: item.options.length ? item.answer : null,
    correctAnswer: correctOption?.text ?? item.answer,
    explanation: item.explanation,
    optionFeedback: null,
    misconception: null,
    mastery: { conceptId: concept.id, name: concept.name, before: was.mastery, after: now.mastery },
    events: [],
    placement: { asked: after.answers.length, max: PLACEMENT.maxQuestions, done, mastered, concepts: after.ids.length },
  };
}

type AnswerInput = { itemId: string; response: string; confidence: number | null; latencyMs: number };

/** Grade an answer and update the learner model, timed by how it was graded (Phase J observability). */
export async function submitAnswer(userId: string, sessionId: string, input: AnswerInput): Promise<FeedbackView> {
  const started = performance.now();
  let op: StepOp = 'answer:rule';
  const view = await takeAnswer(userId, sessionId, input, (by) => (op = `answer:${by}`));
  recordTiming(op, performance.now() - started);
  return view;
}

async function takeAnswer(
  userId: string,
  sessionId: string,
  input: AnswerInput,
  graded: (by: 'rule' | 'agent' | 'run') => void,
): Promise<FeedbackView> {
  const session = await getSession(userId, sessionId);
  if (session.endedAt) throw new HttpError(409, 'Session has ended');
  if (session.currentItemId !== input.itemId) throw new HttpError(409, 'That question is no longer active');

  const item = await db.query.items.findFirst({ where: eq(schema.items.id, input.itemId) });
  if (!item) throw new HttpError(404, 'Item not found');
  // Counted on the server (hint ladder + tutor turns), never taken from the client.
  const hintsUsed = helpUsed(session);

  const { nodes, byId } = await loadGraph(session.courseId);
  const { correct, chosen, misconceptionId, gradedBy, agentFeedback, code } = await gradeResponse(userId, item, input.response);
  graded(gradedBy);
  if (session.currentProbe) return submitProbeAnswer(userId, session, item, input, { correct, misconceptionId, gradedBy }, nodes, byId);

  const states = await loadStates(userId, nodes.map((n) => n.id));
  const before = states[item.conceptId]!;
  const now = new Date();
  const course = await db.query.courses.findFirst({ where: eq(schema.courses.id, session.courseId), columns: { learningStep: true } });

  const result = applyAttempt(
    before,
    {
      id: item.id,
      conceptId: item.conceptId,
      difficulty: item.difficulty,
      optionCount: optionCountOf(item.format, item.options),
      timesServed: item.timesServed,
    },
    {
      correct,
      confidence: input.confidence,
      latencyMs: input.latencyMs,
      hintsUsed,
      misconceptionId,
      expectedLatencyMs: EXPECTED_LATENCY_MS[item.format],
    },
    { nodes, states },
    now,
    course?.learningStep,
  );

  await db.transaction(async (tx) => {
    await tx.insert(schema.attempts).values({
      userId,
      sessionId,
      itemId: item.id,
      conceptId: item.conceptId,
      response: input.response,
      correct,
      confidence: input.confidence,
      latencyMs: input.latencyMs,
      hintsUsed,
      misconceptionId,
      expected: result.expected,
      pKnownBefore: before.pKnown,
      pKnownAfter: result.state.pKnown,
      gradedBy,
      // What the engine saw, so learner-state replay (§4.21) reproduces this answer exactly.
      itemDifficulty: item.difficulty,
      itemServed: item.timesServed,
      learningStep: course?.learningStep ?? null,
      createdAt: now,
    });
    await tx
      .update(schema.items)
      .set({
        difficulty: result.itemDifficulty,
        timesServed: sql`${schema.items.timesServed} + 1`,
        timesCorrect: sql`${schema.items.timesCorrect} + ${correct ? 1 : 0}`,
      })
      .where(eq(schema.items.id, item.id));
    await tx.update(schema.sessions).set(NO_CURRENT_ITEM).where(eq(schema.sessions.id, sessionId));
    // Calibrate the course's learning step in place (same rule as calibrateLearningStep; atomic under concurrency).
    await tx
      .update(schema.courses)
      .set({
        learningStep: sql`least(${ELO_TUNING.learningStepMax}, greatest(0, ${schema.courses.learningStep} + ${ELO_TUNING.stepCalibrationRate * (result.state.velocity ?? 0)}))`,
      })
      .where(eq(schema.courses.id, session.courseId));
  });
  await saveState(userId, result.state);
  for (const [cid, p] of Object.entries(result.propagated)) {
    const s = states[cid];
    if (s) await saveState(userId, { ...s, pKnown: p });
  }

  // Engine events → Conductor → agents (async, never blocks this response).
  const events: ConductorEvent[] = result.events.map((e) => {
    switch (e.type) {
      case 'mastered':
        return { type: 'mastered', userId, sessionId, conceptId: e.conceptId };
      case 'misconception_repeat':
        return { type: 'misconception_repeat', userId, conceptId: e.conceptId, misconceptionId: e.misconceptionId, count: e.count };
      case 'struggling':
      case 'lapse':
        return { type: 'struggling', userId, sessionId, conceptId: e.conceptId };
    }
  });
  if (events.length) void emit(...events);

  const concept = byId.get(item.conceptId)!;
  const misconception = misconceptionId ? concept.misconceptions.find((m) => m.id === misconceptionId)?.description ?? null : null;
  const correctOption = item.options.find((o) => o.id === item.answer);

  return {
    correct,
    correctOptionId: item.options.length ? item.answer : null,
    correctAnswer: correctOption?.text ?? item.answer,
    explanation: item.explanation,
    optionFeedback: agentFeedback ?? (!correct ? (chosen?.feedback ?? null) : null),
    misconception,
    ...(code && { code }),
    mastery: {
      conceptId: concept.id,
      name: concept.name,
      before: effectiveMastery(before, now),
      after: effectiveMastery(result.state, now),
    },
    events: result.events.map((e) =>
      e.type === 'mastered'
        ? `🎉 You mastered ${concept.name}!`
        : e.type === 'misconception_repeat'
          ? 'A recurring mix-up was spotted. Targeted practice is on the way.'
          : e.type === 'lapse'
            ? `${concept.name} slipped a little. It will come back for review.`
            : 'This one is tough right now. The next step will be gentler.',
    ),
  };
}

/** Help used on the current item: hints revealed plus tutor turns before answering (attempts.hints_used is capped at 10). */
export function helpUsed(s: { currentHints: number; currentTutorTurns: number }): number {
  return Math.min(10, s.currentHints + s.currentTutorTurns);
}

/**
 * Advance the item's hint ladder by one step. The hint button and the Tutor's
 * reveal_hint share it, so neither repeats a hint the other already gave.
 * Atomic: concurrent calls can't skip or double-count a step. Returns how many
 * hints are now revealed, or null if the ladder is exhausted or the item is no
 * longer current.
 */
export async function revealNextHint(sessionId: string, itemId: string, hintCount: number): Promise<number | null> {
  const [row] = await db
    .update(schema.sessions)
    .set({ currentHints: sql`${schema.sessions.currentHints} + 1` })
    .where(and(eq(schema.sessions.id, sessionId), eq(schema.sessions.currentItemId, itemId), lt(schema.sessions.currentHints, hintCount)))
    .returning({ revealed: schema.sessions.currentHints });
  return row?.revealed ?? null;
}

/** Count one tutor turn as help, if the item is still unanswered. */
export async function countTutorTurn(sessionId: string, itemId: string): Promise<void> {
  await db
    .update(schema.sessions)
    .set({ currentTutorTurns: sql`${schema.sessions.currentTutorTurns} + 1` })
    .where(and(eq(schema.sessions.id, sessionId), eq(schema.sessions.currentItemId, itemId)));
}

/** Reveal the next hint for the current item. Returns every hint revealed so far (button and Tutor). */
export async function getHint(userId: string, sessionId: string, itemId: string) {
  const session = await getSession(userId, sessionId);
  if (session.currentItemId !== itemId) throw new HttpError(409, 'That question is no longer active');
  if (session.currentProbe) throw new HttpError(409, 'Hints open once placement is done.');
  const item = await db.query.items.findFirst({ where: eq(schema.items.id, itemId) });
  if (!item) throw new HttpError(404, 'Item not found');
  // null here means the ladder is used up (the Tutor may have revealed the rest).
  const revealed = (await revealNextHint(sessionId, itemId, item.hints.length)) ?? item.hints.length;
  return { hints: item.hints.slice(0, revealed), remaining: item.hints.length - revealed };
}

// ── Overview (open learner model) ──────────────────────────────────────────

/**
 * The per-concept numbers on the learner's insights page. The teacher's
 * drill-down (Step 52) uses the same function, so both see the same numbers.
 */
export function conceptViewsOf(
  concepts: Awaited<ReturnType<typeof loadGraph>>['concepts'],
  nodes: ConceptNode[],
  states: Record<string, ConceptState>,
  now: Date,
) {
  return nodes.map((n) => {
    const s = states[n.id]!;
    const c = concepts.find((x) => x.id === n.id)!;
    return {
      id: n.id,
      name: n.name,
      summary: c.summary,
      prerequisites: n.prerequisites,
      order: n.order,
      status: statusOf(n, states, (x) => effectiveMastery(x, now)),
      mastery: effectiveMastery(s, now),
      pKnown: s.pKnown,
      recall: retrievability(s.memory, now),
      due: isDue(s.memory, now),
      attempts: s.attempts,
      accuracy: s.attempts ? s.correct / s.attempts : null,
      misconceptions: Object.entries(s.misconceptions)
        .filter(([, v]) => v > 0)
        .map(([id]) => c.misconceptions.find((m) => m.id === id)?.description ?? id),
    };
  });
}

export async function learnerOverview(userId: string, courseId: string) {
  // Phase J review: only a course this learner may see (it reads the concept map and mix-ups).
  if (!(await db.query.courses.findFirst({ where: and(eq(schema.courses.id, courseId), visibleCourses(userId)), columns: { id: true } })))
    throw new HttpError(404, 'Course not available');
  const { concepts, nodes } = await loadGraph(courseId);
  const states = await loadStates(userId, nodes.map((n) => n.id));
  const signals = await recentSignals(userId);
  const now = new Date();

  const conceptViews = conceptViewsOf(concepts, nodes, states, now);

  const [{ total }] = await db.select({ total: count() }).from(schema.attempts).where(eq(schema.attempts.userId, userId));
  const activity = await db
    .select({
      agent: schema.agentRuns.agent,
      summary: schema.agentRuns.summary,
      status: schema.agentRuns.status,
      createdAt: schema.agentRuns.createdAt,
    })
    .from(schema.agentRuns)
    .where(and(eq(schema.agentRuns.userId, userId), inArray(schema.agentRuns.status, ['succeeded', 'failed'])))
    .orderBy(desc(schema.agentRuns.createdAt))
    .limit(12);

  return {
    concepts: conceptViews,
    totals: {
      answered: total ?? 0,
      mastered: conceptViews.filter((c) => c.status === 'mastered').length,
      due: conceptViews.filter((c) => c.due).length,
      concepts: conceptViews.length,
    },
    calibration: calibration(signals),
    activity,
  };
}

// ── Coach reflection ───────────────────────────────────────────────────────

/**
 * The Coach writes asynchronously after a session ends. `pending` while its
 * job is queued or running, `none` when no reflection will come (agents off,
 * too short, budget reached or failed).
 */
export async function sessionReflection(userId: string, sessionId: string) {
  const s = await getSession(userId, sessionId);
  const reflection = s.summary?.reflection ?? null;
  if (reflection) return { status: 'ready' as const, reflection };
  if (!s.endedAt || !(await agentsOn()) || (s.summary?.answered ?? 0) < MIN_ANSWERS_FOR_REFLECTION) return { status: 'none' as const, reflection: null };
  const job = await db.query.jobs.findFirst({
    where: eq(schema.jobs.dedupeKey, `coach:${sessionId}`),
    orderBy: desc(schema.jobs.createdAt),
  });
  const pending = !job || job.status === 'queued' || job.status === 'running';
  return { status: pending ? ('pending' as const) : ('none' as const), reflection: null };
}

/** Latest Coach reflection for this learner on a course (dashboard card). */
export async function latestReflection(userId: string, courseId: string) {
  const [row] = await db
    .select({ summary: schema.sessions.summary, endedAt: schema.sessions.endedAt })
    .from(schema.sessions)
    .where(and(eq(schema.sessions.userId, userId), eq(schema.sessions.courseId, courseId), sql`${schema.sessions.summary} ? 'reflection'`))
    .orderBy(desc(schema.sessions.endedAt))
    .limit(1);
  return row?.summary?.reflection ?? null;
}
