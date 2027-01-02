# PROJECT_MAP: where things are

An index of the repo, so you can go straight to the right file. It doesn't explain the design: see `docs/ARCHITECTURE.md` for that, and `docs/EVALS.md` for how each part is measured.

npm workspaces monorepo: `packages/engine`, `apps/web`, `evals`.

## packages/engine: deterministic learner model (pure TypeScript, no I/O)
| File | What |
|---|---|
| `src/index.ts` | Public exports |
| `src/types.ts` | `ConceptState`, `ConceptNode`, `ItemSummary`, … |
| `src/update.ts` | `applyAttempt`, `newConceptState`: one answer → new state |
| `src/bkt.ts` | Graph-aware BKT, `guessFor` |
| `src/elo.ts` | Learning-aware Elo/IRT (velocity, residual gate), `authoredDifficultyToLogit` |
| `src/calibration.ts` | Per-course learning step, calibrated online |
| `src/memory.ts` | FSRS-6 recall and stability |
| `src/affect.ts` | Affect detection (flow, frustrated, bored, disengaged) |
| `src/zpd.ts` | Target difficulty control |
| `src/policy.ts` | Next action: practise, review, lesson, break; `effectiveMastery`, `MASTERY_THRESHOLD`; `selectItem` with `EXPOSURE` limits |
| `src/ux.ts` | Adaptive UX policy: mode, hints, timer, confidence prompt, density |
| `src/graph.ts` | `topoSort`, frontier, prerequisites |
| `src/placement.ts` | Graph-aware placement: `PLACEMENT`, `placementPrior`, `placementUpdate`, `nextProbe`, `placedStates` |
| `src/refit.ts` | Offline refit (Phase J): `refit`, `formatRefit`, `REFIT` (adoption rules), `isHeldOut` |
| `src/version.ts` | Engine versioning: `ENGINE_VERSION`, `engineParams`, `engineStamp` (hash of the constants states depend on), `stableJson` |
| `test/*.test.ts` | Unit tests (vitest) |

Build with `npm run build -w @alp/engine` before running evals, which read `dist/`.

## apps/web: Next.js 16 app (UI, API, agents)
Next 16 has breaking changes from older versions: see `apps/web/AGENTS.md` and `node_modules/next/dist/docs/`.

### UI (`src/app`, `src/components`)
| Route | Page / component |
|---|---|
| `/`, `/login`, `/register` | `app/page.tsx`, `components/AuthForm.tsx`. Every page: `app/layout.tsx` mounts `components/ErrorReporter.tsx` (browser errors), `app/error.tsx` is the error page (Phase J observability) |
| `/forgot-password`, `/reset-password`, `/verify-email` | Accounts (Phase J): `components/AccountForms.tsx` (also the `/learn` verify banner and `/account` "Signing in": change password, sessions, sign out elsewhere) |
| `/onboarding` | `components/Onboarding.tsx`: goal, interests, self-rated level, course pick or build |
| `/learn` | Dashboard; `components/DashboardActions.tsx` (start, sign out, review-reminder toggle, goal picker, goal-suggestion buttons), `components/GoalCard.tsx` (today's goal, streak, reviews due across courses) |
| `/learn/session/[id]` | `components/PracticeSession.tsx`: placement, questions (incl. the coding-exercise code box, examples and test results), hints, feedback, modes, plan banner, end card |
| `/learn/insights` | Knowledge map: `components/KnowledgeMap.tsx` |
| `/courses/new`, `/courses/[id]/building` | `components/CourseBuilder.tsx`, `components/BuildProgress.tsx` |
| Tutor and Coach UI | `components/TutorPanel.tsx`, `components/ReflectionCard.tsx` |
| `/privacy`, `/terms`, `/consent`, `/consent/parent`, `/account` | Privacy (Step 50): the notice; the terms of service (Phase J, both with `components/PolicyContact.tsx`); where an under-16 waits and asks a parent; the parent's approve/decline/withdraw page (token link, no sign-in); "Your data" (memory notes, download, delete account). Client parts in `components/PrivacyActions.tsx` |
| `/admin` (admins), `/teach` (teachers and admins), `/teach/classes/[id]` | Portal pages (Step 49): users and roles with `components/RoleButton.tsx`; Step 56 admin console under `app/admin/` (`layout.tsx` nav; `courses`, `runs`, `runs/[id]` audited trace, `usage`, `jobs`, `flags`, `evals`, `evals/[suite]` charts with `components/EvalChart.tsx`, Phase J `monitoring` (errors, step times, spend, alerts) and `analytics` (pilot funnel, returns by week, drop-offs, reminders); `components/AdminActions.tsx`, `lib/format.ts`); the teacher's classes (open one, Step 51) and courses; one class: join code, confirm waiting under-16s, remove, close, and its progress (Step 52: needs a look, mastery grid, common mix-ups, activity; `components/ClassProgress.tsx`); `/teach/classes/[id]/learners/[userId]` one learner's drill-down. Step 55: class focus on the class page; on the drill-down, "Help" (focus, note, restart placement, recent actions) via `components/TeacherActions.tsx`; the learner's `/learn` shows "Your teacher's focus". Guarded by `requireRolePage` |
| `/teach/review`, `/teach/review/[id]`, `/teach/review/new?concept=` | Question review (Step 53): the queue, one question (why it's queued, answers per option, Verifier notes, edit, approve, retire, history), writing a question. `components/QuestionEditor.tsx`, `components/ConceptPicker.tsx` |
| `/teach/courses/[id]` | Course editor (Step 54): publish a draft for classes; per concept rename, prerequisites, material, split, ask the Author; recent changes. `components/CurriculumEditor.tsx` |
| `/classes` | The learner's classes (Step 51): join with a code (the join form is also on `/consent`), leave. Client parts in `components/CohortActions.tsx` |
| Client helpers | `lib/api.ts` (fetch wrapper), `lib/md.tsx` (inline markdown and KaTeX math, `renderTex`; Step 48), `lib/placement-copy.ts` |

### API (`src/app/api/**/route.ts`)
| Area | Routes |
|---|---|
| auth | `auth/register`, `auth/login`, `auth/logout`; Phase J: `auth/verify` (POST token), `auth/verify/resend`, `auth/password/forgot`, `auth/password/reset`, `auth/password/change`, `auth/sessions` (GET list, POST sign out others) |
| courses | `courses`, `courses/[id]`, `courses/[id]/enroll`, `courses/build` |
| sessions | `sessions` (start), `sessions/[id]/next`, `/answer`, `/hint`, `/end`, `/placement` (stop), `/reflection`, `/tutor` (streaming) |
| other | `learner/overview`, `profile` (also reminder opt-in, time zone, daily goal, and `keepGoal` to decline a goal suggestion), `errors` (POST a browser error, no login, limited; Phase J) |
| reminders | `cron/reminders` (hourly, Bearer `CRON_SECRET`), `reminders/unsubscribe` (no login, one-click) |
| privacy (Step 50) | `consent/request` (POST parent email), `consent/parent` (POST token + decision, no login), `me` (DELETE account), `me/export` (GET JSON download), `me/memory` (DELETE a note), `cron/retention` (daily, Bearer `CRON_SECRET`); Phase J: `cron/upkeep` (daily, same guard), `cron/monitor` (hourly, same guard) |
| portal (Step 49) | `admin/users` (GET, `?q=`), `admin/users/[id]/role` (PUT learner/teacher), Step 56: `admin/runs` (GET log), `admin/runs/[id]` (GET trace, audited), `admin/jobs/[id]` (POST re-queue), `admin/flags` (GET, PUT), Phase J: `admin/errors/[fingerprint]` (PUT resolve or reopen, audited), `teach/courses` (GET, scoped), `teach/cohorts` (GET, POST open), `teach/cohorts/[id]` (GET, DELETE close), `teach/cohorts/[id]/members/[userId]` (POST confirm, DELETE remove), `teach/cohorts/[id]/progress` (GET), `teach/cohorts/[id]/learners/[userId]` (GET; POST reset_placement / note, Step 55), `teach/cohorts/[id]/goals` (GET, POST focus goal), `teach/cohorts/[id]/goals/[goalId]` (DELETE); each starts with `requireRole` |
| review (Step 53) | `teach/review` (GET queue), `teach/items` (POST write), `teach/items/[id]` (GET, PUT edit, POST approve/retire); each starts with `requireRole` |
| curriculum (Step 54) | `teach/courses/[id]` (GET view, POST reorder / add_prerequisite / remove_prerequisite / publish), `teach/concepts/[id]` (POST rename / split / link_material / rerun_author); each starts with `requireRole` |
| classes (Step 51) | `cohorts` (GET mine), `cohorts/join` (POST code + agreed), `cohorts/[id]` (DELETE leave); open to accounts waiting for approval |

Route helpers live in `src/server/http.ts` (`handler`, `body` with zod; `handler` refuses cross-site state changes via `src/server/csrf.ts`). User-supplied links are fetched only with `src/server/net.ts` `safeGet` (SSRF guard). Auth is in `src/server/auth.ts` (`requireUser`, `HttpError`; sessions backed by `auth_sessions`: `startUserSession`, `endUserSession`, `revokeSessions`, `currentSessionId`), accounts in `src/server/accounts.ts` (verification, reset, change, `liveSessions`), rate limits in `src/server/ratelimit.ts`; role guards in `src/server/access.ts` (`hasRole`, `requireRole`, `requireRolePage`; `access.test.ts` checks every portal file uses them).

### Server (`src/server`)
| Path | What |
|---|---|
| `db/schema.ts` | Drizzle schema: users (with `role`, birth month and year), consents, role_changes (audit), cohorts, cohort_members, learner_profiles (with reminder settings), reminder_log, courses (with `published_at`), course_edits (audit), teacher_goals, teacher_actions (audit), feature_flags, admin_actions (audit), auth_sessions, email_tokens, rate_events, concepts, concept_edges, items (with `reviewed_at`/`reviewed_by`), item_reviews (audit), enrollments (with `placement`), sessions, attempts, concept_states, tutor_messages, documents, chunks, agent_runs, jobs |
| `db/index.ts` | `db` client |
| `privacy/` | Step 50: `age.ts` (pure age and consent rules, retention constants), `state.ts` (`consentState`), `consent.ts` (parent email flow, `grantSchoolConsent`), `notice.ts` (privacy notice and teacher visibility), `data.ts` (export, name correction, memory-note and account deletion), `retention.ts` (daily job); Phase J: `terms.ts` (terms of service), `operator.ts` (who runs the app, contact), `coverage.ts` (every user column: exported or why not) |
| `env-check.ts` | Production settings check (Phase J deployment), run by `src/instrumentation.ts` at server start |
| `release.ts` | Versions, CHANGELOG sections and release-tag checks for `scripts/release.ts` (Phase J release process) |
| `build-info.ts` | The running release (`APP_VERSION`, `GIT_SHA`), for `/api/health` and the start-up log |
| `cron.ts` | Shared bearer guard: `cronRefusal` (scheduled routes), `bearerRefusal` (also the eval upload) |
| `curriculum/` | Step 54: `service.ts` (owner or admin; cycle-checked prerequisites, order respects prerequisites, split, material links, publish, Author re-run against the teacher's budget; audited in `course_edits`) |
| `upkeep/` | Phase J item upkeep: `rules.ts` (when a question is broken, too easy or too hard; pure), `service.ts` (`runItemUpkeep`: withdraw, audit, refill) |
| `refit/logs.ts` | Phase J: the platform's answers as the engine's refit reads them (read-only) |
| `review/` | `snapshot.ts` (what the audit keeps); Step 53: `reasons.ts` (why a question is queued, pure), `service.ts` (queue, approve, retire, edit, write; owner-scoped, admin all; audited in `item_reviews`) |
| `cohorts/` | Step 51: `codes.ts` (join codes, pure), `service.ts` (open, join, confirm with school consent, remove, close, leave; `cohortForTeacher` scope); Step 52: `progress.ts` (`classProgress`, `learnerProgress`; read-only, course-scoped); Step 55: `actions.ts` (focus goals, `teacherFocusFor`, reset placement, teacher notes; `teacher_actions` audit) |
| `admin/monitoring.ts` | Monitoring page data (Phase J observability): `errorGroups`, `resolveError` (audited), `stepTimesByDay`, `recentAlerts`, `spendView`, `monitoringView` |
| `admin/analytics.ts` | Analytics page data (Phase J product analytics): `analyticsView(range, now)` gathers per-learner facts in SQL (local days in each learner's time zone) and returns totals only |
| `analytics/` | `funnel.ts` (pure: `funnel`, `returned`, `byWeek`, `returnRates`, `RETURN_WINDOWS`, `MIN_GROUP`) |
| `obs/` | Observability (Phase J): `errors.ts` (`recordError`, `captureError`: grouped, scrubbed `app_errors`), `scrub.ts` (pure: scrubbing, fingerprints, routes), `timing.ts` (learner-step `timings`), `rules.ts` (pure alert rules), `monitor.ts` (`runMonitor`, `monthSpend`, `stepTimes`), `notify.ts` (alert webhook) |
| `admin/console.ts` | Admin console data (Step 56): `courseBuilds`, `runLog` (metadata only), `runHealth`, `runTrace` (audited), `usage`, `jobQueue`, `requeueJob`, `flagsView`, `setFlag`, `adminLog`, `reviewPrecision` (EVALS §8) |
| `evals/` | Phase J eval history: `drift.ts` (report schema, gate and drift rules; pure), `history.ts` (`recordEvalReports`, alert email, `latestEvalRuns`, `evalHistory`, `acceptEvalRun`). Fed by `/api/evals/reports` (CI token) or `scripts/eval-record.ts` |
| `flags.ts` | Runtime feature flags (Step 56): `currentFlags` (5 s cache), `agentFlags`, `FLAG_OPTIONS` |
| `agents/prices.ts` | Model prices, `estimateUsd`, `providerOfModel` (shared with the evals' spend caps) |
| `admin/roles.ts`, `portal/scope.ts` | Portal data (Step 49): `listUsers`, `setRole` (portal limits, `role_changes` audit); `portalCourses` (a teacher's own, or all for an admin). Imported only by portal routes and pages |
| `db/seed/` | Seed courses: DSA (`dsa.ts` data and item types, `dsa-more-items.ts` Step 40 items incl. short answers, `dsa-code-exercises.ts` Step 47 coding exercises), Probability (`probability.ts`, Step 48), `load.ts` (generic `seedCourse`, `seedDsaCourse`, `seedProbabilityCourse`), `dsa.test.ts` (lint for both banks), `staging.ts` (`seedStaging`: demo accounts, a class and practised learners for staging) |
| `db/migration-safety.ts` | Migrations must stay additive, and the journal must match the files in order (the rollback plan); its test runs over `drizzle/` |
| `learner/service.ts` | **Core learner flow:** `enroll`, `startSession`, `nextStep`, `submitAnswer`, `getHint`, `stopPlacement`, end session |
| `learner/placement.ts` | Placement in production (initial record, probe, save answer, finish) |
| `learner/repo.ts` | Load and save states (new rows stamped), graph, item summaries, `priorFor` |
| `learner/engine-version.ts`, `learner/replay.ts`, `learner/migrate.ts` | Engine versioning (Phase J): `ENGINE_STAMP` and the app constants in it; `replayEnrolment` (recompute one learner's states from their answers, read-only); `migrateEngine` (dry run, apply, adopt), `formatReport` |
| `learner/memory.ts` | Long-term learner memory notes |
| `learner/memory-prompt.ts` | `memoryLines`: memory as prompt lines for the Tutor, Coach and Director; teacher notes fenced as data |
| `learner/visibility.ts` | Which courses a learner may see (seed, their own agent-built ones, and their open classes' courses; used by `enroll`, `startSession`, the dashboard, insights, habits and reminders) |
| `conductor/index.ts` | Non-LLM orchestrator: events → deduplicated jobs → agent handlers |
| `agents/runtime.ts` | `withAgentRun`: tracing, budgets (per user, capped at a share of the server-wide one, and server-wide), the admin flag gate; `agentsOn()` (flag-aware check used by pages and routes); `aiAllowance()` (Phase J cost limits) |
| `agents/llm.ts` | `structured()` calls, agent resolution |
| `agents/providers/` | Provider registry: Groq (preferred) and Anthropic |
| `agents/register.ts` | Wires agents into the Conductor's job queue; registers nothing without an LLM key |
| `agents/architect/` | Curriculum Architect: `architect.ts` (course build), `design.ts` (graph pass, no DB), `lesson.ts`, `rules.ts` (validity), `shape.ts` (graph shape) |
| `agents/librarian.ts`, `agents/websearch.ts` | Source material, Tavily web search |
| `agents/fence.ts` | Fencing for untrusted text (random tags, defused role tags); used by every agent that reads uploads, web pages or chunks |
| `agents/items/` | Item Author, Verifier, refill `pipeline.ts`, `rules.ts` |
| `agents/tutor/` | Tutor: `respond.ts` (prompt and tools, no DB), `leak.ts` guard, `tutor.ts` (DB wrapper) |
| `agents/grader.ts`, `diagnose.ts`, `diagnostician.ts` | Free-text grading; misconception memory notes |
| `agents/answers.ts` | Exact-match answer rule (`normaliseAnswer`, `matchesByRule`, `containsAnswer`) and number matching (`numericValue`, `sameNumber`, `equalNumbers`, `numbersIn`; Step 48); no imports, so seed lint, item rules and evals share it |
| `agents/director/` | Learning Director: `decide.ts` (core), `rules.ts` (plan rules), `director.ts` |
| `agents/coach-reflect.ts`, `coach.ts` | Coach: core with fact checks and fallback; DB wrapper that builds the evidence |
| `rag/` | `parse`, `chunk`, `embed` (optional Voyage), `retrieve` (coverage-ranked full text, optional hybrid) |
| `courses/request.ts` | `requestCourse` (course build entry point) |
| `reminders/` | Review reminders (Step 45): `plan.ts` (pure rule: due, quiet hours, once a day, back-off), `email.ts` (render), `mail.ts` (Resend via fetch, or log), `send.ts` (DB run, claim, unsubscribe) |
| `code/` | Coding exercises (Step 47): `runtime.ts` (pinned CPython WASI build), `sandbox.ts` (`runPython`: per-run process, read-only WASI, limits), `harness.ts` (Python harness), `compare.ts` (scoring outside the sandbox), `exercise.ts` (`verifyExercise`, `gradeCode`: visible and hidden tests run apart). Security review: `docs/SECURITY.md` |
| `habits/` | Daily goal and streaks (Step 46): `plan.ts` (pure: practice minutes, forgiving streak, goal suggestion), `service.ts` (`habitOverview` for the dashboard) |

The agent pattern: the core takes plain data, has no DB access and is the part the evals run. A thin wrapper loads from the database and stores the result.

### Database and scripts
- Migrations: `apps/web/drizzle/` (latest `0016_accounts.sql`). Create one with `npm run db:generate -w @alp/web`.
- `apps/web/scripts/seed.ts` (`npm run db:seed`), `scripts/agent-author.ts`, `scripts/send-reminders.ts` (`npm run reminders -w @alp/web`), `scripts/setup-python.ts` (`npm run setup:python -w @alp/web`: the coding-exercise runtime, into git-ignored `apps/web/.runtime/python`), `scripts/set-role.ts` (`npm run user:role -w @alp/web -- <email> <role>`: the only way to make an admin; Step 49), `scripts/run-retention.ts` (`npm run retention -w @alp/web`; Step 50), `scripts/engine-refit.ts` (`npm run engine:refit -w @alp/web`, read-only), `scripts/item-upkeep.ts` (`npm run items:upkeep -w @alp/web [-- --apply]`), `scripts/engine-migrate.ts` (`npm run engine:migrate -w @alp/web [-- --apply | --adopt]`; Phase J engine versioning), `scripts/release.ts` (`npm run release -- prepare <version> | check <tag>`), `scripts/seed-staging.ts` (`npm run db:seed:staging -w @alp/web`, needs `STAGING_PASSWORD`).

### Tests
- Unit: `src/**/*.test.ts` (vitest, `npm test`).
- Integration: `apps/web/test/integration/` (`npm run test:integration`); `access.test.ts` signs in with real session cookies (only `next/headers` faked); `privacy.test.ts` does the same with a captured mailbox; `cohorts.test.ts` (classes and their consent); `class-progress.test.ts` (the teacher's view); `review.test.ts` (question review); `curriculum.test.ts` (course editing); `teacher-actions.test.ts` (focus goals, placement reset, notes); `admin-console.test.ts` (admin console, flags, global budget); `accounts.test.ts` (sessions, verification, reset, rate limits); `security.test.ts` (Phase J review: course scoping, join-code limit, upload cap, cross-site refusal, private links); `cost-limits.test.ts` (budget share, build and tutor limits); `engine-versioning.test.ts` (stamps, exact replay, dry run, apply, busy, adopt, restarted placement); `item-upkeep.test.ts` (withdrawals, refills, exposure limit in the learner flow); `refit.test.ts` (refit logs match what the engine saw); `observability.test.ts` (step times, error tracking, resolving, monitor and webhook, pruning); `analytics.test.ts` (funnel, returns by local day, drop-offs, reminders, all dated 2098).
- Browser (end to end): `apps/web/test/e2e/` (`*.e2e.ts`, `npm run test:e2e`); `run.ts` makes the throwaway database and blanks model keys; config in `apps/web/playwright.config.ts`.
  - Each run gets a throwaway database (`test/throwaway-db.ts`, `global-setup.ts`).
  - Agents run against a fake Claude over HTTP (`fake-claude.ts`, `agent-harness.ts`).
  - Learner and course fixtures are in `helpers.ts`.

## evals: measurement (see docs/EVALS.md)
| Path | Suite |
|---|---|
| `src/sim/learner.ts`, `src/sim/run.ts` | `eval:sim`: simulated-learner study (policies, calibration); `EVAL_COURSE=probability` runs it on the second course |
| `src/sim/placement.ts` | `eval:placement`: placement efficiency and the self-rating study |
| `src/sim/reminders.ts` | `eval:reminders`: review-reminder study (Step 45; not gated): habit-driven learners over 30 days, with and without the production reminder rule; uses `runPolicy`'s optional `SimSchedule` |
| `src/sim/mastery.ts` | `eval:mastery`: mastery-rule study against the simulator's truth (Step 39; not in CI); reuses `runPolicy` from `run.ts` through its observer |
| `src/coach-label.ts` | `label:coach`: interactive labeller for `goldens/coach-judge-more.jsonl` (Step 41); only human-labelled cards feed the Coach judge calibration |
| `src/real/refit.ts` | `eval:refit`: the engine refit on the same ASSISTments log (Phase J; not in CI) |
| `src/real/assistments.ts` | `eval:assistments`: replays the public ASSISTments 2009 log through `applyAttempt` (Step 42; needs `evals/data/assistments_2009_2010.csv`, git-ignored; not in CI) |
| `src/guards/run.ts` | `eval:guards`: leak guard and plan-rule goldens |
| `src/rag/run.ts` | `eval:rag`: retrieval on labelled queries (needs local Postgres) |
| `src/llm/{verifier,director,tutor,coach,grader,diagnosis,injection,architect}.ts` | LLM suites (`eval:llm`), quota- and budget-capped; `injection` is the red team (EVALS §10) |
| `src/lib/` | `budget.ts` (spend, provider, `evalRun`), `report.ts` (gates, targets and the run stamp → `reports/` and `reports/history/`), `stats.ts`, judges, `seed-draft.ts` (seed item → draft, wrong-key defect), `course.ts` (`EVAL_COURSE`: which seed course `sim`, `placement`, `verifier` and `tutor` use; reports get a `-probability` suffix) |
| `goldens/*.jsonl` | Labelled fixtures for every suite |
| `reports/` | Latest outputs (git-ignored) |

## CI and config
- `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `ops/backup.sh`, `ops/restore-drill.sh`, `apps/web/scripts/migrate.mjs` (migrations on deploy), `/api/health`: deployment (Phase J; `docs/DEPLOYMENT.md`).
- `.github/workflows/ci.yml`: typecheck, unit, integration and free evals; the `image` job builds and starts the Docker image, and on main publishes it to GHCR (`…/web:sha-<commit>`, `:main`). `release.yml`: on a `v*.*.*` tag, checks it and gives the tested image the version tags, plus a GitHub release. `evals-llm.yml`: LLM suites (needs a key secret).
- `CHANGELOG.md`: release notes (Keep a Changelog; write under Unreleased).
- Env: the repo-root `.env` (provider keys) and `apps/web/.env.local` (`DATABASE_URL`, `AUTH_SECRET`). Both git-ignored; `.env.example` lists the variables.

## Docs
- `docs/ARCHITECTURE.md`: design.
- `docs/EVALS.md`: measurement and all results.
- `docs/DEPLOYMENT.md`: running it in production: settings, migrations, scheduled jobs, backups, restore drill, rollback.
- `docs/RELEASING.md`: environments, staging and its demo data, versions, making a release, the migration rehearsal, the rollback plan.
- `docs/RESEARCH.md`: options and sources.
- `docs/SECURITY.md`: the code sandbox's security review (Step 47).
- `docs/TEACHER_GUIDE.md`: a short guide for teachers (Phase I).
- `TASKS.md`: roadmap.
- `CONVENTIONS.md`: rules.
- `HANDOFF.md` (git-ignored): current state.
- `Ranajeet.md` (git-ignored): full diary.
