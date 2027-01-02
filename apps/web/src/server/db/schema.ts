// ─────────────────────────────────────────────────────────────────────────────
// Database schema (PostgreSQL + pgvector). See docs/ARCHITECTURE.md §8.
// The concept graph lives here too (concepts + concept_edges); traversal is
// done with recursive CTEs, replacing the v1 Neo4j instance.
// ─────────────────────────────────────────────────────────────────────────────

import { sql } from 'drizzle-orm';
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { MemoryCard, PlacementBelief, UxPolicy } from '@alp/engine';
import type { ExerciseSpec } from '../code/exercise';
import type { EvalAlert, EvalMetric } from '../evals/drift';

/**
 * Placement for one enrolment (engine/placement.ts). `active` while probes are
 * being asked (the belief is updated after each answer); `done` once the
 * placed states are written; `skipped` when there was no placement.
 */
export interface PlacementRecord {
  status: 'active' | 'done' | 'skipped';
  belief: PlacementBelief | null;
  reason?: 'new_to_topic' | 'small_course' | 'no_items' | 'stopped_by_learner';
  /** The self-rating the prior was built from, and the engine stamp it was computed under (§4.21). Absent on older records. */
  level?: number;
  engineVersion?: string;
  /** Earlier placements a teacher restarted (Step 55), oldest first, each without its own history; kept so replay sees them. */
  history?: PlacementRecord[];
  startedAt?: string;
  finishedAt?: string;
}

const vector = customType<{ data: number[]; driverData: string; config: { dimensions: number } }>({
  dataType(config) {
    return `vector(${config?.dimensions ?? 1024})`;
  },
  toDriver(value) {
    return `[${value.join(',')}]`;
  },
  fromDriver(value) {
    return value.slice(1, -1).split(',').map(Number);
  },
});

const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

// ── Identity & profile ─────────────────────────────────────────────────────

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['learner', 'teacher', 'admin'] }).notNull().default('learner'),
  /** Asked at sign-up since Step 50 (month and year only, no day): under-16s need consent. Null for older accounts. */
  birthYear: integer('birth_year'),
  birthMonth: integer('birth_month'),
  /** When the owner proved the address (Phase J). Unverified accounts get no emails except the verification itself and can't become teachers. */
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  /** The terms of service version agreed at sign-up (Phase J privacy), and when. Null for accounts from before the terms existed. */
  termsVersion: text('terms_version'),
  termsAcceptedAt: timestamp('terms_accepted_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/**
 * One signed-in browser (Phase J). The session cookie's JWT carries this id;
 * a session ends when it is revoked (sign out, password change or reset,
 * "sign out everywhere"), passes its absolute expiry, or sits idle too long.
 */
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    userAgent: text('user_agent'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('auth_sessions_user').on(t.userId)],
);

/** Single-use emailed links (Phase J): verify an address, reset a password. Only a hash of the token is stored. */
export const emailTokens = pgTable(
  'email_tokens',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['verify', 'reset'] }).notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('email_tokens_user').on(t.userId, t.kind)],
);

/** Attempts counted for rate limits on sign-in, sign-up and emailed links (Phase J); pruned daily. */
export const rateEvents = pgTable(
  'rate_events',
  {
    id: id(),
    bucket: text('bucket').notNull(),
    key: text('key').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('rate_events_lookup').on(t.bucket, t.key, t.at)],
);

/**
 * Consent for a learner under 16 (Step 50): from a parent by email (ages
 * 13–15) or from a school through a class (any age; the only route under 13).
 * The parent's link token is stored as a SHA-256 hash.
 */
export const consents = pgTable(
  'consents',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['parent', 'school'] }).notNull(),
    parentEmail: text('parent_email'),
    tokenHash: text('token_hash').unique(),
    status: text('status', { enum: ['pending', 'granted', 'declined', 'withdrawn'] }).notNull().default('pending'),
    /** A pending parent request can't be approved after this. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** The teacher who vouched, for school consent. */
    grantedBy: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
    /** The privacy notice version the consent was given against. */
    noticeVersion: text('notice_version').notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('consents_user').on(t.userId, t.createdAt)],
);

/**
 * Every role change (Step 49), from the admin page (changedBy is the admin) or
 * the CLI that makes the first admin (changedBy null, via 'cli').
 */
export const roleChanges = pgTable('role_changes', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  fromRole: text('from_role', { enum: ['learner', 'teacher', 'admin'] }).notNull(),
  toRole: text('to_role', { enum: ['learner', 'teacher', 'admin'] }).notNull(),
  changedBy: uuid('changed_by').references(() => users.id, { onDelete: 'set null' }),
  via: text('via', { enum: ['portal', 'cli'] }).notNull(),
  createdAt: createdAt(),
});

export interface LearnerMemoryNote {
  at: string;
  /** 'teacher' (Step 55): written by the learner's teacher; agents see it fenced as data. */
  source: 'coach' | 'tutor' | 'diagnostician' | 'learner' | 'teacher';
  note: string;
}

export const learnerProfiles = pgTable('learner_profiles', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  goal: text('goal'),
  interests: jsonb('interests').$type<string[]>().notNull().default([]),
  selfRatedLevel: integer('self_rated_level').notNull().default(2), // 1 new … 5 expert
  dailyGoalMinutes: integer('daily_goal_minutes').notNull().default(20),
  /** When the daily goal was last set or a goal suggestion declined (Step 46): one suggestion a week at most. */
  goalReviewedAt: timestamp('goal_reviewed_at', { withTimezone: true }),
  /** Long-term memory written by agents (Coach/Tutor/Diagnostician). */
  memory: jsonb('memory').$type<LearnerMemoryNote[]>().notNull().default([]),
  /** Review reminders (Step 45): opt-in email when FSRS reviews are due. */
  remindersEnabled: boolean('reminders_enabled').notNull().default(false),
  /** IANA time zone from the browser, for quiet hours and "once a day". */
  timezone: text('timezone').notNull().default('UTC'),
  lastReminderAt: timestamp('last_reminder_at', { withTimezone: true }),
  /** Reminders in a row the learner didn't come back after; three or more slow reminders to weekly. */
  remindersIgnored: integer('reminders_ignored').notNull().default(0),
  /** Secret for the no-login unsubscribe link. */
  unsubscribeToken: text('unsubscribe_token').unique(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── Curriculum graph ───────────────────────────────────────────────────────

export const courses = pgTable('courses', {
  id: id(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  goal: text('goal'),
  ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
  source: text('source', { enum: ['seed', 'agent', 'teacher'] }).notNull().default('seed'),
  status: text('status', { enum: ['building', 'ready', 'failed'] }).notNull().default('ready'),
  /** Learning step (logits per correct answer), calibrated online from this course's learners (engine/elo.ts). */
  learningStep: real('learning_step').notNull().default(0.07),
  /** A teacher's own course can be used for classes once published (Step 54); null while it's a draft. */
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/** Every change a teacher or admin makes to a course's curriculum (Step 54). */
export const courseEdits = pgTable(
  'course_edits',
  {
    id: id(),
    courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action', { enum: ['rename', 'reorder', 'split', 'add_edge', 'remove_edge', 'link_material', 'publish', 'rerun_author'] }).notNull(),
    detail: jsonb('detail').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('course_edits_course').on(t.courseId, t.createdAt)],
);

export interface Misconception {
  id: string;
  description: string;
}

export const concepts = pgTable(
  'concepts',
  {
    id: id(),
    courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    summary: text('summary').notNull(),
    objectives: jsonb('objectives').$type<string[]>().notNull().default([]),
    misconceptions: jsonb('misconceptions').$type<Misconception[]>().notNull().default([]),
    /** Short lesson shown before the first question (learn_new). */
    lesson: text('lesson'),
    orderIndex: integer('order_index').notNull().default(0),
  },
  (t) => [uniqueIndex('concepts_course_slug').on(t.courseId, t.slug)],
);

export const conceptEdges = pgTable(
  'concept_edges',
  {
    courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
    fromConcept: uuid('from_concept').notNull().references(() => concepts.id, { onDelete: 'cascade' }),
    toConcept: uuid('to_concept').notNull().references(() => concepts.id, { onDelete: 'cascade' }),
    /** prerequisite: `from` must be learned before `to`. */
    kind: text('kind', { enum: ['prerequisite', 'related'] }).notNull().default('prerequisite'),
  },
  (t) => [primaryKey({ columns: [t.fromConcept, t.toConcept, t.kind] })],
);

// ── Learner state ──────────────────────────────────────────────────────────

export const enrollments = pgTable(
  'enrollments',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
    /** Null for enrolments made before placement existed. */
    placement: jsonb('placement').$type<PlacementRecord | null>(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.courseId] })],
);

/**
 * Classes (Step 51). A teacher opens a cohort on one course and shares its
 * join code. Closing it (the school's agreement ends) removes every member.
 */
export const cohorts = pgTable(
  'cohorts',
  {
    id: id(),
    teacherId: uuid('teacher_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    joinCode: text('join_code').notNull().unique(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('cohorts_teacher').on(t.teacherId)],
);

/**
 * Who is in a class. An under-16 waits ('pending') until the teacher confirms
 * them, which records the school's consent (consentId); that consent is
 * withdrawn when the membership ends. agreedNotice is the privacy-notice
 * version the learner accepted when joining.
 */
export const cohortMembers = pgTable(
  'cohort_members',
  {
    cohortId: uuid('cohort_id').notNull().references(() => cohorts.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['pending', 'active'] }).notNull(),
    consentId: uuid('consent_id').references(() => consents.id, { onDelete: 'set null' }),
    agreedNotice: text('agreed_notice').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.cohortId, t.userId] }), index('cohort_members_user').on(t.userId)],
);

/**
 * A teacher's focus for a class or one learner in it (Step 55): concepts to
 * work on, optionally by a date. The Director's plan rules honour it.
 */
export const teacherGoals = pgTable(
  'teacher_goals',
  {
    id: id(),
    cohortId: uuid('cohort_id').notNull().references(() => cohorts.id, { onDelete: 'cascade' }),
    /** Null: the whole class. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    conceptIds: jsonb('concept_ids').$type<string[]>().notNull(),
    /** Last day of the goal (YYYY-MM-DD), or null for no deadline. */
    deadline: text('deadline'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('teacher_goals_cohort').on(t.cohortId)],
);

/** What teachers did to learners (Step 55): goals, placement resets and notes, with who and when. */
export const teacherActions = pgTable(
  'teacher_actions',
  {
    id: id(),
    cohortId: uuid('cohort_id').notNull().references(() => cohorts.id, { onDelete: 'cascade' }),
    /** The learner, or null for a class-wide action. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    teacherId: uuid('teacher_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action', { enum: ['set_goal', 'clear_goal', 'reset_placement', 'note'] }).notNull(),
    detail: jsonb('detail').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('teacher_actions_cohort').on(t.cohortId, t.createdAt)],
);

export const conceptStates = pgTable(
  'concept_states',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    conceptId: uuid('concept_id').notNull().references(() => concepts.id, { onDelete: 'cascade' }),
    pKnown: real('p_known').notNull(),
    ability: real('ability').notNull().default(0),
    /** Running mean of answer residuals; gates item calibration (engine/elo.ts). */
    trend: real('trend').notNull().default(0),
    /** Learning velocity, logits per answer. */
    velocity: real('velocity').notNull().default(0),
    attempts: integer('attempts').notNull().default(0),
    correct: integer('correct').notNull().default(0),
    streak: integer('streak').notNull().default(0),
    memory: jsonb('memory').$type<MemoryCard | null>(),
    misconceptions: jsonb('misconceptions').$type<Record<string, number>>().notNull().default({}),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    /**
     * Engine stamp (engineStamp, §4.21) the row was first computed under; kept
     * on later updates, so a row from an older engine stays marked until
     * engine:migrate recomputes it. Null: written before versioning.
     */
    engineVersion: text('engine_version'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.conceptId] })],
);

// ── Item bank ──────────────────────────────────────────────────────────────

export interface ItemOption {
  id: string; // 'a' | 'b' | …
  text: string;
  /** Misconception this distractor encodes (wrong options only). */
  misconceptionId?: string | null;
  /** Targeted feedback when this option is chosen. */
  feedback?: string | null;
}

export const items = pgTable(
  'items',
  {
    id: id(),
    conceptId: uuid('concept_id').notNull().references(() => concepts.id, { onDelete: 'cascade' }),
    format: text('format', { enum: ['mcq', 'true_false', 'short_answer', 'code_output', 'code_exercise'] }).notNull(),
    stem: text('stem').notNull(),
    code: text('code'),
    codeLanguage: text('code_language'),
    options: jsonb('options').$type<ItemOption[]>().notNull().default([]),
    /** Option id for mcq/true_false; canonical answer for open formats. */
    answer: text('answer').notNull(),
    /** code_exercise only (Step 47): the function name and its tests. Never sent to clients, except the visible tests. */
    exercise: jsonb('exercise').$type<ExerciseSpec | null>(),
    /** Accepted alternative answers / rubric for open formats. */
    acceptable: jsonb('acceptable').$type<string[]>().notNull().default([]),
    explanation: text('explanation').notNull(),
    hints: jsonb('hints').$type<string[]>().notNull().default([]),
    /** Elo difficulty (logit scale); calibrated online from real answers. */
    difficulty: real('difficulty').notNull().default(0),
    authoredLevel: integer('authored_level').notNull().default(3),
    bloom: text('bloom'),
    timesServed: integer('times_served').notNull().default(0),
    timesCorrect: integer('times_correct').notNull().default(0),
    source: text('source', { enum: ['seed', 'agent', 'teacher'] }).notNull().default('seed'),
    status: text('status', { enum: ['draft', 'active', 'flagged', 'retired', 'rejected'] }).notNull().default('active'),
    verifierNotes: text('verifier_notes'),
    citations: jsonb('citations').$type<string[]>().notNull().default([]),
    createdBy: text('created_by'), // agent run id or user id
    /** When a teacher or admin last approved or edited it (Step 53); its statistics are judged from then on. */
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('items_concept_status').on(t.conceptId, t.status)],
);

/** Every human action on a question (Step 53), and item upkeep's withdrawals (Phase J; no user): what it was before and after. */
export const itemReviews = pgTable(
  'item_reviews',
  {
    id: id(),
    itemId: uuid('item_id').notNull().references(() => items.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action', { enum: ['create', 'approve', 'edit', 'retire', 'flag'] }).notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    createdAt: createdAt(),
  },
  (t) => [index('item_reviews_item').on(t.itemId, t.createdAt)],
);

// ── Sessions & attempts ────────────────────────────────────────────────────

export interface SessionPlan {
  headline: string;
  steps: string[];
  /** Learner-facing reasons for the plan (open learner model). */
  reasons?: string[];
  focusConceptId?: string | null;
  targetDelta?: number;
  modeOverride?: UxPolicy['mode'] | null;
  expiresAt?: string;
  /** Event that caused the re-plan (session_started, struggling, …). */
  trigger?: string;
  by: 'engine' | 'director';
}

/** Coach's end-of-session reflection, stored in sessions.summary.reflection. */
export interface SessionReflection {
  headline: string;
  wentWell: string;
  toWorkOn: string;
  calibrationNote: string | null;
  nextStep: string;
  at: string;
}

export interface SessionSummary {
  /** Practice answers only; placement probes are counted in `placement`. */
  answered: number;
  correct: number;
  placement?: number;
  minutes: number;
  calibration?: unknown;
  reflection?: SessionReflection;
}

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    plan: jsonb('plan').$type<SessionPlan | null>(),
    lastUx: jsonb('last_ux').$type<UxPolicy | null>(),
    summary: jsonb('summary').$type<SessionSummary | null>(),
    /** Item currently shown to the learner (prevents answering stale items). */
    currentItemId: uuid('current_item_id'),
    currentWhy: jsonb('current_why').$type<string[]>(),
    /**
     * Help used on the current item, counted on the server and reset with
     * currentItemId. One hint ladder is shared by the hint button and the
     * Tutor's reveal_hint; tutor turns before answering also count as help.
     * submitAnswer derives the attempt's hintsUsed from these.
     */
    currentHints: integer('current_hints').notNull().default(0),
    currentTutorTurns: integer('current_tutor_turns').notNull().default(0),
    /** The current item is a placement probe: no hints or tutor until it is answered. */
    currentProbe: boolean('current_probe').notNull().default(false),
  },
  (t) => [index('sessions_user').on(t.userId, t.startedAt)],
);

export const attempts = pgTable(
  'attempts',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    itemId: uuid('item_id').notNull().references(() => items.id, { onDelete: 'cascade' }),
    conceptId: uuid('concept_id').notNull().references(() => concepts.id, { onDelete: 'cascade' }),
    response: text('response').notNull(),
    correct: boolean('correct').notNull(),
    confidence: integer('confidence'),
    latencyMs: integer('latency_ms').notNull(),
    hintsUsed: integer('hints_used').notNull().default(0),
    misconceptionId: text('misconception_id'),
    expected: real('expected'),
    pKnownBefore: real('p_known_before'),
    pKnownAfter: real('p_known_after'),
    gradedBy: text('graded_by', { enum: ['rule', 'agent', 'run'] }).notNull().default('rule'),
    /** The item and course as the engine saw them for this answer, so it can be replayed exactly (§4.21). Null on older rows. */
    itemDifficulty: real('item_difficulty'),
    itemServed: integer('item_served'),
    learningStep: real('learning_step'),
    /**
     * A placement probe, not practice. Kept in history (and its misconception
     * tag in the placed state), but left out of session totals, affect
     * signals and the Coach's evidence (Step 37).
     */
    placement: boolean('placement').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('attempts_user_time').on(t.userId, t.createdAt), index('attempts_item').on(t.itemId)],
);

// ── Tutor dialogue ─────────────────────────────────────────────────────────

export const tutorMessages = pgTable(
  'tutor_messages',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
    role: text('role', { enum: ['user', 'assistant'] }).notNull(),
    content: text('content').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('tutor_messages_session').on(t.sessionId, t.createdAt)],
);

// ── RAG ────────────────────────────────────────────────────────────────────

export const documents = pgTable('documents', {
  id: id(),
  courseId: uuid('course_id').references(() => courses.id, { onDelete: 'cascade' }),
  ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  sourceUrl: text('source_url'),
  kind: text('kind', { enum: ['curriculum', 'upload', 'web'] }).notNull(),
  createdAt: createdAt(),
});

export const chunks = pgTable(
  'chunks',
  {
    id: id(),
    documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
    courseId: uuid('course_id').references(() => courses.id, { onDelete: 'cascade' }),
    conceptId: uuid('concept_id').references(() => concepts.id, { onDelete: 'set null' }),
    ordinal: integer('ordinal').notNull(),
    /** One- or two-line situating context prepended at index time. */
    context: text('context'),
    content: text('content').notNull(),
    tsv: tsvector('tsv').generatedAlwaysAs(
      sql`to_tsvector('english', coalesce(context, '') || ' ' || content)`,
    ),
    embedding: vector('embedding', { dimensions: 1024 }),
  },
  (t) => [
    index('chunks_tsv').using('gin', t.tsv),
    index('chunks_embedding').using('hnsw', t.embedding.op('vector_cosine_ops')),
    index('chunks_concept').on(t.conceptId),
  ],
);

// ── Review reminders ───────────────────────────────────────────────────────

/** Every reminder sent (or attempted), for the once-a-day rule's audit and for measuring on-time reviews. */
export const reminderLog = pgTable(
  'reminder_log',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    dueCount: integer('due_count').notNull(),
    provider: text('provider').notNull(),
    status: text('status', { enum: ['sent', 'failed'] }).notNull(),
    error: text('error'),
  },
  (t) => [index('reminder_log_user_sent').on(t.userId, t.sentAt)],
);

// ── Agents: traces and job queue ───────────────────────────────────────────

export const agentRuns = pgTable(
  'agent_runs',
  {
    id: id(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull(),
    trigger: text('trigger').notNull(),
    status: text('status', { enum: ['running', 'succeeded', 'failed', 'skipped'] }).notNull(),
    model: text('model'),
    input: jsonb('input').$type<unknown>(),
    output: jsonb('output').$type<unknown>(),
    toolCalls: jsonb('tool_calls').$type<Array<{ name: string; input: unknown; ok: boolean }>>().notNull().default([]),
    /** Learner-facing one-liner for the activity feed. */
    summary: text('summary'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    latencyMs: integer('latency_ms'),
    error: text('error'),
    createdAt: createdAt(),
  },
  (t) => [index('agent_runs_user_time').on(t.userId, t.createdAt), index('agent_runs_time').on(t.createdAt)],
);

export const jobs = pgTable(
  'jobs',
  {
    id: id(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    /** Prevents duplicate jobs for the same slot (e.g. item refill per concept). */
    dedupeKey: text('dedupe_key'),
    status: text('status', { enum: ['queued', 'running', 'done', 'failed'] }).notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    runAfter: timestamp('run_after', { withTimezone: true }).notNull().defaultNow(),
    error: text('error'),
    createdAt: createdAt(),
  },
  (t) => [
    index('jobs_status_run_after').on(t.status, t.runAfter),
    uniqueIndex('jobs_dedupe_active').on(t.dedupeKey).where(sql`status in ('queued','running')`),
  ],
);

/**
 * Runtime switches an admin sets in the console (Step 56). They only narrow what
 * the server's environment allows: agents off, one provider only, web search
 * off, reminder emails off. Read through server/flags.ts.
 */
export const featureFlags = pgTable('feature_flags', {
  key: text('key', { enum: ['agents', 'provider', 'web_search', 'reminders'] }).primaryKey(),
  value: text('value').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** What admins did in the console (Step 56): opening a trace, re-queueing a job, changing a flag, accepting an eval's new level. */
export const adminActions = pgTable(
  'admin_actions',
  {
    id: id(),
    adminId: uuid('admin_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action', { enum: ['view_trace', 'requeue_job', 'set_flag', 'accept_eval', 'resolve_error'] }).notNull(),
    target: text('target').notNull(),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index('admin_actions_time').on(t.createdAt)],
);

/** Every recorded eval run (Phase J), with the alerts it raised against its own history. Written by server/evals/history.ts. */
export const evalRuns = pgTable(
  'eval_runs',
  {
    id: id(),
    suite: text('suite').notNull(),
    /** Canonical JSON of the settings that make runs comparable (cases, seeds, sizes; not the model). */
    setup: text('setup').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
    /** Null for reports written before runs were stamped. */
    commit: text('commit'),
    branch: text('branch'),
    dirty: boolean('dirty').notNull().default(false),
    engine: text('engine'),
    models: jsonb('models').$type<string[]>().notNull().default([]),
    /** Why it doesn't cover the whole suite (quota stop, EVAL_ONLY); such runs are never judged or compared with. */
    partial: text('partial'),
    ci: boolean('ci').notNull().default(false),
    config: jsonb('config').$type<Record<string, unknown>>().notNull(),
    metrics: jsonb('metrics').$type<EvalMetric[]>().notNull(),
    detail: jsonb('detail').$type<{ tables: unknown[]; failures: unknown[]; notes: string[] }>().notNull(),
    alerts: jsonb('alerts').$type<EvalAlert[]>().notNull().default([]),
    /** An admin accepted this run's level as the new normal; drift is judged from here on. */
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedBy: uuid('accepted_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('eval_runs_suite_started').on(t.suite, t.startedAt)],
);

/**
 * Server and browser errors, one row per kind of error (Phase J observability):
 * repeats raise `count` and `last_seen`; a resolved error that happens again is
 * reopened. Messages and stacks are scrubbed of emails, keys and tokens before
 * they are stored (server/obs/scrub.ts). Written by server/obs/errors.ts.
 */
export const appErrors = pgTable(
  'app_errors',
  {
    fingerprint: text('fingerprint').primaryKey(),
    source: text('source', { enum: ['server', 'client'] }).notNull(),
    name: text('name').notNull(),
    message: text('message').notNull(),
    stack: text('stack'),
    route: text('route'),
    /** Next's error digest, the code the learner sees on the error page. */
    digest: text('digest'),
    release: text('release'),
    count: integer('count').notNull().default(1),
    firstSeen: timestamp('first_seen', { withTimezone: true }).notNull().defaultNow(),
    lastSeen: timestamp('last_seen', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    reopenedAt: timestamp('reopened_at', { withTimezone: true }),
  },
  (t) => [index('app_errors_last_seen').on(t.lastSeen)],
);

/** Server time of learner steps (Phase J observability), one row per step; pruned after 30 days. */
export const timings = pgTable(
  'timings',
  {
    id: id(),
    op: text('op').notNull(),
    ms: integer('ms').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('timings_op_at').on(t.op, t.at)],
);

/** Alerts raised by the hourly monitor (server/obs/monitor.ts); `key` stops the same alert repeating. */
export const alerts = pgTable(
  'alerts',
  {
    id: id(),
    key: text('key').notNull(),
    severity: text('severity', { enum: ['warning', 'critical'] }).notNull(),
    message: text('message').notNull(),
    sent: boolean('sent').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('alerts_key_time').on(t.key, t.createdAt)],
);
