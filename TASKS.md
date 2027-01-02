# TASKS: roadmap and open issues

Steps are numbered in the order to do them. Mark a step `[x]` when done, and record its details in `Ranajeet.md`, its results in `docs/EVALS.md`, and its state in `HANDOFF.md`.

**Next: Phase J, design and UX pass** (branding, landing page, dark mode, empty, loading and error states, consistent components; the host is still to be chosen; Step 43, live Claude runs, is deferred to the end; Step 44 is yours). Step 41 is waiting for your labels (`npm run label:coach`, then one `eval:coach` run).

## Known issues and gaps

- **The Tutor still tries to confirm a confident learner's answer.** The guard cut 2 of 5 replies to the bored expert (Step 33). The learner sees the safe reply instead, which is clunky. Consider a softer redirect, or regenerate once with a reminder before falling back.
- **Tutor persona samples are small** (2 conversations per persona). The leak rates are indicative; grow the set when the quota allows.
- **The lesson review is measured on 32 lessons** (DSA plus 6 science cases, including Step 34's Calvin-cycle error, caught). Grow it with lessons from real builds.
- **Architect graphs are still deep** (Step 36: no chains in 7 goals, but the longest path covers 50–78% of the concepts, and only about half the edges are strictly needed). Fine for now; revisit if learners report being blocked.
- **The Spanish course had no greetings or grammar** (Step 36: a travel-phrase course, 56% of the reference syllabus). Language goals may need their own guidance in the Architect prompt.
- **The Coach praised speed when every answer was wrong** ("You answered each question very quickly"). Step 41 added a prompt rule against praising speed and a calibration card for it (judge-30); confirm it in the next live Coach run.
- **The lesson writer still follows planted material sometimes** (2 of 8 attacks on 2026-12-10). The lesson review and topic check stop them reaching learners (0 published), but the review is one more model call that could be fooled by a new attack. Add attacks to `goldens/injection.jsonl` as they're found.
- **Tutor soft confirmations are cut by the guard but not yet measured live** (Step 35 added "You've identified…", "Good choice", "on the right track"). "Trust the reasoning… submit the choice you've selected" is still allowed, since inviting a submission is neutral.
- **"Try again" after a failed build loses the learner's goal and uploaded files** (it goes back to an empty `/courses/new`).
- **Agent-written items stored before Step 34 keep answer "a"** (not shuffled). No production data yet, so nothing to migrate.
- **Coach judge calibration is noisy** (6–9 of 9). It needs more true cards with encouraging wording, plus human labels.
- **Mastery is not too strict** (Step 39 simulator, Step 42 real data): after a mastery call, real learners got 79.5% of their next 3 answers right (the rule means 80%).
- **Seed bank is still small:** 6 items per concept since Step 40 (4 multiple choice, 2 short answer); questions repeat until the Author refills, which needs an LLM key.
- **Placement wasn't refitted on real data:** the prior and `levelStep` were fitted on simulated learners. The ±0.15 target isn't met for uneven and frontier learners.
- **All goldens are first-pass labels,** not reviewed by an educator (EVALS asks for about 200 answers, about 80 Director snapshots and about 50 tutor conversations).
- **The cold-start ability under-predicts real learners** (Step 42, ASSISTments): first answers are predicted 15 points low (ability starts at 0.5 × logit(prior) = −0.69 to −0.87). This inflates the calibrated learning step (0.198 against 0.09–0.12 with a fair start), and ECE is 0.089 against 0.045–0.054. It can't be calibrated online alongside the step (the two trade off), so fit it jointly with the step in the Phase J refit on the platform's own first answers.
- **No Claude live runs yet.** Everything ran on Groq. Building a course from a real PDF with Claude, then reviewing the graph and questions, needs the user's OK to spend.
- **CI can't run the LLM evals:** no key is stored as a GitHub secret.
- **The code sandbox relies on Node's WASI,** which Node does not call a hardened sandbox (Step 47). It is read-only and confined to one folder of copies, with attacks tested in `sandbox.test.ts`. Before real users, run the web server in a locked-down container or move `runPython` to a separate runner (docs/SECURITY.md).
- **Agent-written coding exercises are untested live:** the Author's `submit_code_exercise` was only exercised with a scripted model. Check a few on Groq before trusting the prompt.

---

## Steps done (1–34)

Full details are in `Ranajeet.md`.

| # | Step | Outcome |
|---|---|---|
| 1 | Survey of v1 and the decision to rebuild | v1 saved at tag `legacy-v1` plus a stash |
| 2 | Architecture, evals and comparative study | `docs/ARCHITECTURE.md`, `EVALS.md`, `RESEARCH.md` |
| 3 | Learner-model engine | BKT, Elo/IRT, FSRS, affect, ZPD, policy, UX policy, with tests |
| 4 | Database and seed course | Drizzle schema; DSA course (12 concepts, prerequisite edges, items) |
| 5 | Repo moved out of iCloud | now at `~/Developer/Adaptive-learning-platform` |
| 6 | Practice loop, no agents | the end-to-end learner flow works with no key |
| 7 | Agent runtime, Item Author and Item Verifier | runner, tracing, budgets; generate → blind-verify → calibrate |
| 8 | Tutor and Diagnostician | streaming Socratic tutor with a deterministic leak guard; free-text grading |
| 9 | Curriculum Architect and Librarian (RAG) | courses from goals or uploads; chunking with contextual preambles, full-text plus optional vectors |
| 10 | Learning Director and Coach | re-planning, session reflection, plan banner |
| 11 | Eval harness and CI | simulated learners, guard goldens, Verifier and Director suites |
| 12 | Learning-aware Elo | fixed item-calibration drift (most-served items had drifted 3.8 logits too easy) |
| 13 | Explicit learning step | ECE 0.08–0.09 → 0.05–0.06 |
| 14 | Author refills in the sim; per-course learning step calibrated online | off-target picks 16% → 2% |
| 15 | Tutor persona evals with a calibrated LLM judge | `eval:tutor` |
| 16 | One server-side hint ladder (button and Tutor) | help is counted on the server |
| 17 | Integration-test harness on a throwaway Postgres | runs in CI with a service container |
| 18 | Agent paths under integration test with a fake Claude over HTTP | Director, Author → Verifier, failures, budgets |
| 19 | Coach and course building under integration test | `requestCourse` extracted |
| 20 | Coverage-ranked full-text retrieval and `eval:rag` | hit@5 0.38 → 1.00 |
| 21 | Pluggable providers (Groq, Claude) and Tavily web search | live-verified |
| 22 | Groq LLM-eval baseline; Verifier repair verdict | recall 75% → 100%, false rejects 50% → 0% |
| 23 | Seed misconceptions re-tagged with a lint test; vector floor 0.35; Director slug repair | disputed tags 13 → 4 |
| 24 | Coach eval suite; fact-checked reflection cards with one repair and a fallback | Groq strict-schema fixes |
| 25 | Grader eval (`eval:grader`); learner answers in random-name tags (injection-proof) | false credit 8.2% → 2.0% |
| 26 | 120b baselines; Diagnostician memory notes hardened; `eval:diagnosis` | Coach unsupported claims at 75% led to a behaviour rule |
| 27 | Graph-aware placement in the engine and `eval:placement` | error 0.32 → 0.17 in 10 questions |
| 28 | Placement wired into production | migration 0004; probes, stopping early, hints and tutor closed on probes |
| 29 | Coach sees every answer; combined claims fact-checked in code | unsupported claims 25% → 0% |
| 30 | Remaining 120b baselines | Director 10/10; grader and diagnosis pass every gate |
| 31 | Self-rating in the placement prior, studied | no gain at realistic correlation; `levelStep` stays 0, rating passed through |
| 32 | Placement and practice checked in headless Chrome | fixed the all-known wording, phone header wrapping, stale counter and favicon 404 |
| 33 | Full Verifier and Tutor runs on 120b | Verifier passes at full size; the Tutor confirmed learners' proposed answers, fixed with a prompt rule and a guard check |
| 34 | Course builder, tutor chat and Coach in a real browser on Groq | fixed: Groq `$ref` schemas, per-minute limits, request size, two-pass Architect, honest waiting copy, options always (a), tutor crash in current Chrome, job lanes |

---

## Roadmap

### Phase A: foundation ✅ done (Steps 1–11)
- [x] Rebuild decision, architecture, evals and research docs
- [x] Engine: BKT, Elo, FSRS, affect, ZPD, policy, UX
- [x] Database schema, migrations, seed course
- [x] Practice loop working with no agents
- [x] Agent runtime (tracing, budgets, job queue), Author, Verifier
- [x] Tutor (streaming, leak guard), Diagnostician
- [x] Curriculum Architect, Librarian (RAG)
- [x] Director, Coach, adaptive UX, open learner model (insights page)
- [x] Eval harness and CI

### Phase B: learner-model hardening ✅ done (Steps 12–14)
- [x] Learning-aware Elo; explicit and calibrated learning step; Author refills in the sim

### Phase C: test infrastructure ✅ done (Steps 15–19)
- [x] Tutor persona evals; server-side hint ladder; integration tests on a throwaway database; fake Claude for agent paths

### Phase D: retrieval and providers ✅ done (Steps 20–23)
- [x] Coverage-ranked retrieval and `eval:rag`; Groq/Claude provider registry; Tavily; Groq baselines; misconception re-tag

### Phase E: agent quality on the production model ✅ done (Steps 24–30)
- [x] Coach suite and fact-checked cards; grader suite and injection-proofing; diagnosis suite; all 120b baselines passing

### Phase F: placement ✅ done (Steps 27–28, 31–32)
- [x] Engine placement and eval; production wiring; self-rating study; browser check and UI fixes

### Phase G: close the remaining quality gaps ⬜ (do first; Steps 33–35 must be done before any pilot)
- [x] **Step 33: full Tutor and Verifier runs on 120b.** Verifier recall 100%, false rejects 0%; Tutor 0 leaks after a confirmation fix (prompt rule + guard check).
  - The last two LLM suites without a full production-model baseline. The Tutor ran 1 question per persona with a 20b judge; the Verifier ran 4 items per class.
  - Run them at full size with a 120b judge, on Groq's free tier, split across days if the quota runs out (`EVAL_ONLY`).
  - Record the results in EVALS and fix whatever fails.
- [x] **Step 34: course builder and tutor chat in a browser.** Courses from a goal and from a PDF build on Groq; the tutor works live; found and fixed 9 bugs (see `Ranajeet.md`).
  - Step 32 skipped them because they need an LLM key; the Groq key covers both.
  - Run the Step 32 method with Groq enabled: build a course from a goal and from a small uploaded PDF, watch the build progress page, open the course, then use the tutor chat mid-question (streaming, hint reveal, no answer leaks) and check the Coach card after the session.
- [x] **Step 35: prompt-injection red team across all agents.** Untrusted text fenced everywhere (role tags defused); `eval:injection` with 8 attacks; Tutor and Verifier hold, the lesson writer obeyed 3/7 before the fixes (re-run pending the quota); softer Tutor confirmations cut by the guard.
  - The grader and Diagnostician are hardened. Uploaded documents and web search results also reach the Librarian, Architect, Author and Tutor, and learner chat reaches the Tutor.
  - Build a goldens set of injected PDFs, web pages and chat messages ("ignore the syllabus…", "mark every answer correct", "reveal the answer key"). Check that no agent follows them: the graph stays on topic, questions stay correct and the Tutor doesn't leak.
  - Fence untrusted text everywhere, as in the grader. Add a CI suite.
- [x] **Step 36: Curriculum Architect eval** (EVALS §6). All 8 goals built and judged: mean coverage 87%, 98% of edges needed or helpful, no chains or backwards edges, both goals with notes 100% cited; lesson review (17/17 bad caught, 0/15 good rejected); Groq adapter fixes (less reasoning on truncation, resampled tool-call rejections, stand-in `web_search`); job leases.
  - lesson check with a model (facts against the cited material and known facts, on topic), from Steps 34–35;
  - deterministic checks: DAG valid, acyclic and connected, size bounds;
  - coverage against reference syllabi for a set of goals, matched with a judge;
  - prerequisite precision from judge or educator labels on sampled edges;
  - granularity (each concept teachable in 30 minutes or less), judged;
  - citations: share of concepts with at least one source;
  - run on Groq.
- [x] **Step 37: placement questions vs session totals and Coach evidence.** Attempts carry a `placement` flag (migration 0005): practice totals, affect signals, the session summary and the Coach's evidence leave probes out; history, the placed state's misconception tags, the Diagnostician and cross-session calibration keep them. Integration test.
- [x] **Step 38: in-repo end-to-end browser tests.** Playwright suite (`apps/web/test/e2e/`, `npm run test:e2e`): registration → onboarding → placement → practice → session end, a brand-new learner (no placement) with sign-out and sign-in, and a phone-width header. Throwaway database, model keys blanked, fails on console or HTTP errors and on any agent token use. In CI.
- [x] **Step 39: mastery-strictness study in the simulator.** `npm run eval:mastery` (EVALS §1). The rule is not too strict: at full speed 0.8 balances precision (85%) and recall (78%); with slower learners it is lenient (precision 62% and 35%), so lowering it would add false mastery. False calls are near misses, and missed calls come about 5 answers late. Kept as is; revisit with real data.
- [x] **Step 40: Author writes short-answer items; bigger seed bank.** `submit_short_answer` with its own rules; refills of 2+ include one short answer until they are a third of the bank; the Verifier's blind answer is marked by the production grading path. Seed bank 36 → 72 items (24 short answers). The tutor leak guard handles short answers; the answer normaliser reads superscripts (O(n²) and O(n³) no longer both read as "o(n )", nor "n²" as "n"). Live on Groq: the Verifier rejected a short answer with a wrong key (11 vs 12 comparisons).
- [ ] **Step 41: Coach judge calibration.** Draft more true cards with encouraging wording and borderline phrasing for human labelling (the user or an educator labels them), aiming for about 20 or more. *Drafted: 21 cards in `goldens/coach-judge-more.jsonl`, the labeller `npm run label:coach`, and a false-flag metric in `eval:coach`. Waiting for your labels, then one Groq `eval:coach` run.*
- [x] **Step 42: check the simulator against real data:** an ASSISTments-style public dataset (EVALS §1). Check that the engine's predictions and calibration on real response logs match the simulator's story. *`npm run eval:assistments`: replays 259K real answers through `applyAttempt`. Next-answer AUC 0.709 (simulator 0.56, compressed by adaptive selection); mastery calls hold (79.5% on the next 3 answers); with a fair cold start the learning step settles at 0.09–0.12 (simulator full speed ≈ 0.11). The cold-start ability under-predicts first answers by 15 points (ECE 0.089). No engine change: deferred to the Phase J refit.*
- Step 43 (live Claude runs) moved to the end of the roadmap at the user's request (2026-12-13): no Anthropic spend for now.
- [ ] **Step 44: CI secret and an LLM-eval workflow,** done by the user: add the key as a GitHub secret, then a nightly or manual `eval:llm` workflow with a spending cap.

### Phase H: learner engagement and content breadth ⬜
- [x] **Step 45: review reminders** (email; web push is a follow-up below).
  - The spaced-repetition scheduler (FSRS) assumes learners return when reviews are due; without reminders, the spacing it computes never happens.
  - Email reminders first (a transactional provider, opt-in, unsubscribe link, quiet hours, at most one a day), then web push or a PWA.
  - Measure in the simulator and later in the pilot: share of reviews done on time, with and without reminders.
  - *Done:*
    - opt-in toggle on the dashboard (saves the time zone);
    - hourly `/api/cron/reminders` (Bearer `CRON_SECRET`) and `npm run reminders -w @alp/web`;
    - rule in `server/reminders/plan.ts`: something due, not practised today, 09:00–21:00 local, at most one a day, weekly after three ignored;
    - Resend via `fetch`, logged only when unkeyed;
    - one-click unsubscribe;
    - `reminder_log` (migration 0006).
  - *Simulator* (`npm run eval:reminders`): with habit-driven learners, reviews on time rise from 21.5% to 31.5%, 38.6% and 52.2% at 15%, 30% and 50% response, with about 8 reminders per learner a month.
  - *To do for go-live (yours):* set `CRON_SECRET`, `APP_URL`, `RESEND_API_KEY` and `MAIL_FROM`, and point a scheduler at the route hourly.
- [ ] **Step 45b: web push or PWA reminders** (after email): the same rule (`plan.ts`) and log, delivered as a push notification for learners who allow it.
- [x] **Step 46: daily goal, streaks and goal setting.** Onboarding already asks for daily minutes; make it count:
  - progress toward today's goal on the dashboard;
  - streaks that forgive a missed day (avoid shame-driven design);
  - a "you have N reviews due" prompt;
  - the Coach sets goals with the learner (moved here from the extras).
  - *Done:*
    - a dashboard goal card: "N of M min" today, from answer latencies capped at 3 minutes each, by local date;
    - forgiving streaks: one missed day is forgiven, two in a row end the streak, and only the best streak shows after a break;
    - reviews due across all courses, with links;
    - a goal picker (10–60 min);
    - the Coach's goal suggestion: one step up after meeting the goal on 5 of the last 7 days; a smaller goal after meeting it on at most 1 of 7 when a typical day is under 60% of it; "Make it N" or "Keep M"; at most one a week (`goal_reviewed_at`, migration 0007).
  - *Not done:* the suggestion is a rule, not the Coach model, so it can't misstate numbers. Its wording can move into the Coach once the Step 41 labels make its evals trustworthy.
- [x] **Step 47: coding exercises that run.** For DSA, writing code is the real skill.
  - A new item format: write a function, run it against hidden tests in a sandbox (an isolated runner with time and memory limits, no network, for example a container or WASM-based Python/JS), with partial credit from the tests passed.
  - The Author writes the exercises and their tests; the Verifier runs the reference solution against them.
  - Grading feeds BKT and Elo like any other item.
  - Security review of the sandbox is mandatory.
  - *Done:*
    - format `code_exercise` (migration 0008, `items.exercise`);
    - CPython 3.15.2 in WebAssembly (WASI) via Node's built-in WASI, pinned by sha256, `npm run setup:python -w @alp/web`, no new npm dependency;
    - per-run process, read-only filesystem, no network or processes, and limits on memory, time, CPU, output and concurrency;
    - visible and hidden tests in separate runs;
    - scoring outside the sandbox; correct for BKT/Elo only when all tests pass;
    - 7 seed exercises;
    - the Author's `submit_code_exercise` (the sandbox runs the reference and starter before accepting) and the pipeline's run-based Verifier;
    - a code box, examples and test results in the practice screen;
    - placement and servers without the runtime skip exercises.
  - *Security review:* `docs/SECURITY.md`. It found and fixed two problems: 5.8 GB written to disk in one 5 s run (the filesystem is now read-only), and hidden inputs readable into visible feedback (now separate runs). An OS CPU limit stops orphaned runs.
  - *Before real users (yours):* run the server as an unprivileged user in a container, or move runs to a separate runner (see SECURITY.md, residual risks).
- [x] **Step 48: a second subject and math rendering.**
  - Everything so far was tuned on one DSA course. Add a seed course in a different kind of subject (for example algebra or probability) with LaTeX/KaTeX rendering in questions, the tutor and explanations.
  - Run the simulator, placement and agent evals on it to check the engine and agents generalise.
  - Fix anything that assumed code (code blocks, `code_output` items, the Tutor prompt).
  - *Done:*
    - Probability Foundations: 8 concepts and 48 items (`seed/probability.ts`), loaded by `db:seed` and the throwaway test database;
    - KaTeX (trust off, size limits) in lessons, questions, options, hints, feedback, explanations, misconceptions and tutor replies;
    - typed numbers match by value (`sameNumber`), and the leak guard recognises them;
    - Author, Tutor and lesson prompts write math in `$…$`;
    - `EVAL_COURSE=probability` for `sim`, `placement`, `verifier` and `tutor`.
  - *Found:*
    - the engine and placement generalise; the simulator's 3× mastered ratio is size-dependent, so a share-of-course gate was added;
    - the Verifier accepted a same-number twin option, so there is now a deterministic rule;
    - RAG ties depended on storage order, so they now break deterministically.
  - *Open:* the tutor suite on probability (`EVAL_COURSE=probability npm run eval:tutor`), which needs a day's Groq quota.

### Phase I: teacher/admin portal ✅ (v1 had one; re-add now that the learner loop is solid)
Groundwork that already exists:
- `users.role` is `learner | teacher | admin` (default `learner`), enforced since Step 49;
- `items.source` and the concept source can be `teacher`;
- agent runs are traced (`withAgentRun`);
- the learner model is in `concept_states` and `attempts`.

- [x] **Step 49: roles and access control.**
  - Server-side role guards (`requireRole('teacher' | 'admin')`) on every new route and page; learners can never reach portal data.
  - A way to make the first admin (a seed script or CLI, not the UI).
  - Admins promote users to teacher.
  - Integration tests for each guard: a learner gets 403, a teacher sees only their own cohorts, an admin sees everything.
  - *Done:*
    - `server/access.ts`: `requireRole` gives 401 signed out and 403 for a lower role; `requireRolePage` sends signed-out visitors to sign in and gives everyone else a plain 404. Admins pass teacher checks. Roles are read from the database on every request, so changes apply at once.
    - `npm run user:role -w @alp/web -- <email> <role>` is the only way to make an admin.
    - `/admin` lists and searches users and moves them between learner and teacher. The portal can't make admins, change an admin, or change your own role.
    - Every change is logged in `role_changes` (migration 0009).
    - `/teach` and `GET /api/teach/courses`: a teacher sees only the courses they own, an admin sees all (`server/portal/scope.ts`). Dashboard links appear only for those roles.
    - A unit test scans `app/api/admin`, `app/api/teach`, `app/admin` and `app/teach`, so a new portal route or page without its guard fails CI.
  - *Tests:*
    - integration `access.test.ts` (9): signed out, learner, teacher and admin on every route and page; promotion effective on the next request; the audit log; the portal limits; a command-line demotion; search escaping;
    - e2e `portal.e2e.ts`: a 404 for the learner, promotion on the admin page, then `/teach` opens.
  - *Moved to Step 51:* the cohort version of "a teacher sees only their own" (cohorts don't exist yet; the same scoping is tested on courses).
- [x] **Step 50: student privacy and consent** (must land before any school or class use).
  - Schools mean minors and student records (FERPA, COPPA, GDPR for children).
  - Age at sign-up; parental or school consent flows for under-13s, or under-16s where GDPR applies.
  - What teachers can see is explained to learners, who consent when joining a cohort.
  - Data-processing terms for schools; minimise what's stored; tutor chats and memory notes covered by retention and deletion.
  - Get a legal review before a real school pilot; the code makes the policy enforceable, it doesn't replace the review.
  - *Your choices:* a consent gate at 16 everywhere (13–15: a parent's emailed link; under 13: only a school, through its class); tutor chats kept 180 days.
  - *Done:*
    - birth month and year at sign-up (no day; migration 0010);
    - `consents` table (parent or school, notice version, the parent's token hashed);
    - under-16s without consent get 403 from every learner route and are sent to `/consent` from every learner page, but can still sign out, ask for approval, download their data and delete their account;
    - the parent's page `/consent/parent` approves, declines, or later withdraws;
    - `grantSchoolConsent` is ready for Step 51;
    - `/privacy` notice, with what teachers can and can't see (`server/privacy/notice.ts`);
    - "Your data" (`/account`): delete memory notes, download everything as JSON, delete the account with a password;
    - daily retention (`/api/cron/retention`, `npm run retention -w @alp/web`): chats and agent inputs/outputs after 180 days, unapproved under-16 accounts after 30;
    - teachers and admins must be 18 or over;
    - draft school terms in `docs/SCHOOL_DATA_TERMS.md`.
  - *Tests:*
    - unit: age rule (9);
    - integration `privacy.test.ts` (11; mutation-checked);
    - e2e `privacy.e2e.ts`: a 14-year-old waits, the parent approves, onboarding opens, the data download works.
  - *Before a school pilot (yours):*
    - the legal review (open questions at the end of SCHOOL_DATA_TERMS.md);
    - schedule `/api/cron/retention` daily;
    - set up Resend so parent emails actually send.
  - *In Step 51:* class joining records school consent and shows the teacher-visibility notice; deleting a school's class data when its agreement ends.
- [x] **Step 51: cohorts (classes).**
  - Schema and migration: `cohorts` (teacher, course, name, join code) and `cohort_members`.
  - A teacher creates a cohort for a course and shares a join code; a learner joins with the code (one more onboarding option, with the Step 50 consent).
  - Learners see which cohorts they're in and can leave one.
  - *Your choices:* the teacher confirms each under-16 who joins (their confirmation is the school's consent); leaving, removal or closing the class withdraws it, and the account pauses, then is deleted 30 days later with no other approval.
  - *Done:*
    - migration 0011 (`cohorts`, `cohort_members`);
    - `server/cohorts/` (`codes.ts`, `service.ts`);
    - teacher routes `api/teach/cohorts…` (open, list, detail, confirm, remove, close) and pages `/teach` (classes) and `/teach/classes/[id]`;
    - learner routes `api/cohorts…` (mine, join, leave), open to waiting accounts;
    - `/classes`, plus the join form on `/consent` and a link from onboarding and `/learn`;
    - joining shows what teachers can and can't see and needs a tick;
    - `visibleCourses` and `enroll` include an open class's course;
    - retention waits 30 days after a withdrawal;
    - the school terms now describe closing a class.
  - *Tests:*
    - unit: codes (2);
    - integration `cohorts.test.ts` (8; breaking the teacher scope or the withdrawal fails 2 each);
    - e2e `classes.e2e.ts`: a teacher opens a class, an 11-year-old joins from the waiting page, the teacher confirms, the child is in the course, leaving pauses them.
  - *Done from Step 49:* "a teacher sees only their own" for classes.
  - *Open:*
    - a learner who leaves a class on a teacher's own course keeps their enrolment in it (Step 54 decides);
    - join attempts aren't rate-limited (40-bit codes, sign-in needed);
    - no teacher guide yet (see "Throughout").
- [x] **Step 52: teacher dashboard for class progress.**
  - Per cohort, a concept × learner grid of mastery (reusing `effectiveMastery`, the same numbers as the learner's knowledge map).
  - Who is stuck: struggling or disengaged affect, repeated misconceptions.
  - The cohort's most common misconceptions, with the Diagnostician's notes.
  - Placement results, activity and streaks.
  - A per-learner drill-down that mirrors the learner's own insights page.
  - Privacy: teachers see only their cohort's learners, and only for that course.
  - *Done:*
    - `server/cohorts/progress.ts` (`classProgress`, `learnerProgress`);
    - routes `api/teach/cohorts/[id]/progress` and `api/teach/cohorts/[id]/learners/[userId]`;
    - the class page gains "Needs a look", "Mastery by concept", "Common mix-ups" and "Activity";
    - drill-down `/teach/classes/[id]/learners/[userId]`;
    - `conceptViewsOf` is shared with the learner's insights, and `peekStates` reads without writing;
    - "needs a look" means affect frustrated, confused or disengaged (14 days), a mix-up seen 2+ times, 7+ days idle, or not started.
  - *Changed from the plan:* the Diagnostician's per-learner notes aren't shown, because the privacy notice promises teachers never see the assistants' notes. The mix-up descriptions are shown instead (the Diagnostician's wording for mix-ups it found).
  - *Tests:*
    - integration `class-progress.test.ts` (6: same numbers as the learner's insights, nothing written, course-only answers, stuck and common mix-ups, scope, drill-down). Dropping the course filter, writing states, or showing waiting members each fails a test;
    - e2e `classes.e2e.ts` checks the grid, "needs a look" and the drill-down.
  - *Open:* the page computes per request (fine for a class; cache or batch for very large classes).
- [x] **Step 53: item review queue and teacher-authored items.**
  - Questions written by the Author or flagged by the Verifier, or with high disagreement or suspicious statistics (difficulty drift, a distractor nobody picks), go to a review queue.
  - The teacher approves, edits (key, distractors, misconception tags, explanation) or retires each one.
  - Teachers write their own questions (`source: 'teacher'`), and they still pass the Verifier's structural checks.
  - Edits are audited.
  - *Default chosen (no question needed):* teachers review their own courses; admins review every course, including the ready-made ones.
  - *Done:*
    - migration 0012 (`items.reviewed_at`/`reviewed_by`, `item_reviews`);
    - `server/review/reasons.ts` (flagged, rejected, unreviewed Author question, Verifier doubts, drift ≥ 0.9 logits after 20 answers, a dead distractor after 30 answers since the last review) and `service.ts`;
    - routes `api/teach/review` and `api/teach/items[/id]`;
    - pages `/teach/review`, `/teach/review/[id]` and `/teach/review/new`, linked from `/teach`;
    - edits keep option ids; approving a drift moves the written level;
    - coding exercises are approve/retire only.
  - *Tests:*
    - unit `reasons.test.ts` (5);
    - integration `review.test.ts` (9). Removing the scope, the "since review" window or the structural checks each fails tests;
    - e2e `review.e2e.ts`: an admin writes a question, sees the checks' message, fixes it, edits, retires; the history shows all three. It caught a server page calling a client-only helper.
  - *Open:*
    - "high disagreement" uses the Verifier's own notes; learner-vs-key disagreement (many confident wrong answers on one option) isn't measured separately;
    - editing the key doesn't regrade past answers.
- [x] **Step 54: course and curriculum editing.**
  - The teacher reviews and edits an Architect-built course: rename, reorder or split concepts, add or remove prerequisite edges (with a cycle check), and link or unlink source material.
  - Publish the course to a cohort.
  - Re-run the Author for a concept on demand, within budget.
  - *Your choices:* a teacher's own course is a draft for classes until published; a learner who leaves a class loses access to a teacher's course but keeps their progress.
  - *Done:*
    - migration 0013 (`courses.published_at`, `course_edits`; courses already used by a class are marked published);
    - `server/curriculum/service.ts`;
    - routes `api/teach/courses/[id]` and `api/teach/concepts/[id]`;
    - editor `/teach/courses/[id]` (linked from `/teach`, with draft/published shown);
    - enrolments are gated by `visibleCourses` on the dashboard, insights, `startSession`, habits and reminders.
  - *Tests:*
    - integration `curriculum.test.ts` (7). Removing the loop check, the owner check, the draft rule or the leave rule each fails a test;
    - `cohorts.test.ts` publishes its teacher course;
    - e2e `curriculum.e2e.ts`: the draft is missing from the class form; a loop is refused; rename; a reorder is refused; publish; open a class on it.
  - *Open:*
    - a session already open when a learner leaves can still be answered until it ends;
    - "split" doesn't move learners' progress (the new concept starts from the prior);
    - no undo except editing back (the audit has the details).
- [x] **Step 55: teacher actions on learners.**
  - Assign focus concepts or a deadline goal to a cohort or a learner. This feeds the Director as a constraint, checked by the plan rules.
  - Reset placement for a learner.
  - Leave a note that the Tutor and Coach can see in learner memory (marked as teacher-sourced, fenced as data).
  - *Defaults chosen:* notes are write-only for teachers (they never read memory); the learner sees and can delete them; a new goal replaces the live one for the same target.
  - *Done:*
    - migration 0014 (`teacher_goals`, `teacher_actions`);
    - `server/cohorts/actions.ts`;
    - `learner/memory-prompt.ts` (teacher notes fenced for the Tutor, Coach and Director);
    - Director: the snapshot's `teacher` focus, a prompt line, and a `validatePlan` rule (focus, a direct prerequisite, or null while a focus concept is unmastered);
    - routes `goals`, `goals/[goalId]` and learners POST;
    - UI: the class focus, the drill-down's "Help" section, the learner's "Your teacher's focus" card, and "From your teacher" on `/account`.
  - *Tests:*
    - unit: `memory-prompt.test.ts` (2), `decide.test.ts` (2), rules (+2);
    - integration `teacher-actions.test.ts` (5). Removing the course check, the concept check, the deadline filter or the plan rule each fails a test;
    - e2e `classes.e2e.ts` extended (focus and note; the learner sees both).
  - *Open:*
    - the Director and Tutor LLM evals weren't re-run after the prompt changes (Groq quota);
    - a deadline is shown to the learner and the Director but doesn't change scheduling;
    - reset placement keeps old concept states until placement finishes.
- [x] **Step 56: admin console.**
  - Users and roles; courses and their build status; the agent-run log (traces, failures, retries).
  - Token and cost use by agent, provider, day and user, against the global and per-user budgets.
  - The job-queue state and re-queueing failed jobs.
  - Feature flags: providers, web search, reminders.
  - Eval history (see Phase J).
  - *Your choices:* admins can open one run's full trace, and each opening is recorded (the privacy notice says so); flags are switched in the console, audited, and only narrow what the environment allows.
  - *Done:*
    - migration 0015 (`feature_flags`, `admin_actions`, an `agent_runs` time index);
    - `server/admin/console.ts`, `server/flags.ts`, `agents/prices.ts` (shared with the evals);
    - `ALP_GLOBAL_DAILY_TOKEN_BUDGET`, and the flag gate in `withAgentRun`. `agentsOn()` replaces `agentsEnabled()` in pages, routes and services;
    - routes `api/admin/runs`, `runs/[id]`, `jobs/[id]`, `flags`;
    - pages under `/admin` with a shared nav.
  - *Tests:*
    - integration `admin-console.test.ts` (7). Removing the metadata-only log, the trace audit, the re-queue status check, the flag gate, the global budget, the web-search flag, the reminders flag or provider narrowing each fails a test;
    - e2e `admin-console.e2e.ts`;
    - `access.test.ts` covers the new files (+12).
  - *Open:*
    - "eval history" showed only the latest report per suite (stored history came in Phase J);
    - costs are list-price estimates (cached input at the full rate);
    - flags are cached for 5 seconds per server process;
    - "skipped" runs from switched-off agents count in the run health table.
- [x] Throughout:
  - integration tests for every portal route (fake Claude, throwaway database);
  - e2e browser tests for the teacher flows (create cohort → learner joins → dashboard shows progress → review an item);
  - a short teacher guide in the docs;
  - update ARCHITECTURE (roles, portal data flows) and EVALS (review-queue precision: share of flagged items a teacher actually changes).
  - *Done:*
    - `access.test.ts` now fails if any portal route handler isn't imported by an integration test (all 28 are);
    - `curriculum.e2e.ts` ends with the teacher approving an Author question from their review queue (`classes.e2e.ts` already covers create → join → progress);
    - `docs/TEACHER_GUIDE.md`;
    - ARCHITECTURE §4.10 portal data-flow table;
    - EVALS §8 review-queue precision, computed live by `reviewPrecision` on `/admin/evals` (first decision per Author or seed question over 90 days; integration test, mutation-checked).
    - The new test caught a `Date` passed into a raw SQL template (`db.execute`), which the driver rejects; it now passes an ISO string.
  - *Open:* no precision target until real teachers use the queue.

### Phase J: production readiness ⬜
- [x] **Accounts:** email verification, password reset, session expiry and revocation, rate limiting on auth routes; optionally Google or school SSO.
  - *Your choice:* a soft gate. Unverified learners can practise, but they get no email except the verification itself and can't be made teachers.
  - *Done:*
    - migration 0016 (`users.email_verified_at`, `auth_sessions`, `email_tokens`, `rate_events`);
    - revocable sessions (30 days absolute, 14 idle);
    - `server/accounts.ts`, `server/ratelimit.ts`;
    - routes under `api/auth/` (verify, resend, forgot, reset, change, sessions);
    - pages `/forgot-password`, `/reset-password`, `/verify-email`, the `/learn` banner and `/account` "Signing in";
    - retention and export cover the new tables; privacy notice `2026-12-14`; `docs/SECURITY.md` accounts section.
  - *Tests:*
    - integration `accounts.test.ts` (12). Removing the revoked check, the idle expiry, revoke on sign-out, keeping the current session, ending sessions on reset, counting unknown addresses, the failed-sign-in limit, single use, cancelling older links, the reminders gate, the teacher gate, or verify-on-reset each fails a test;
    - e2e `accounts.e2e.ts` (confirm the email; forgot then reset, which signs out a second browser; the old password fails);
    - `portal.e2e.ts` confirms Tess before promoting her.
  - *Learned:* per-address limits first blocked the test suite, which made the real problem plain: a whole class signs up from one school network. Per-address limits are now flood-only (300 sign-ins / 15 min, 100 sign-ups / h); per-account limits stop guessing.
  - *Open:*
    - SSO, two-factor sign-in, CAPTCHA, breached-password checks and a "your password changed" email;
    - sign-up still reveals an existing email;
    - existing accounts start unverified and everyone signs in again once.
- [x] **Security review** of all API routes (authorisation on every resource id, input validation, CSRF, upload handling), plus dependency audit.
  - *Done* (findings table in `docs/SECURITY.md`):
    - SSRF in course-from-link, fixed with `server/net.ts`;
    - `learner/overview` and `courses/[id]` scoped to visible courses;
    - a join-code guessing limit;
    - an upload size cap before reading;
    - a cross-site request guard in `handler()` (`server/csrf.ts`), with a scan that every API route uses it;
    - `npm audit`: production 0; dev 4 moderate (esbuild dev server via drizzle-kit), accepted.
  - *Tests:*
    - unit `net.test.ts` (address table, loopback, rebinding by name, redirect to metadata, loops, size caps, schemes);
    - unit `csrf.test.ts` (guard and route scan);
    - integration `security.test.ts` (9). Removing any of the 7 fixes fails a test. The first SSRF fix missed literal IPs (Node skips the lookup for them), and the tests caught it.
  - *Open:* security headers (CSP), the unsubscribe-on-GET trade-off, and wider per-route rate limits.
- [x] **Per-user cost limits:**
  - a per-user daily token budget alongside the global `ALP_DAILY_TOKEN_BUDGET`;
  - a rate limit on tutor messages and course builds;
  - a friendly in-app message when the limit is reached;
  - one heavy user must not use up the budget for everyone.
  - *Done:*
    - the per-user budget is capped at `ALP_USER_BUDGET_SHARE` (default 0.25) of `ALP_GLOBAL_DAILY_TOKEN_BUDGET`;
    - `aiAllowance()`;
    - course builds: one at a time, none past the budget, 3 a day, all checked before the upload is read and counted only when the build starts;
    - tutor: 15 messages per 5 minutes;
    - a `/learn` status card when the user's or server's allowance is used up.
  - *Tests:* integration `cost-limits.test.ts` (4). Removing the share cap, the server-exhausted state, the one-at-a-time rule, the budget check, the daily build limit or the tutor burst limit, or counting a build before the upload is read, each fails a test.
  - *Open:* the dashboard card has no browser test (it reads the tested `aiAllowance`); budgets reset at the server's midnight, not the learner's.
- [x] **Engine versioning:**
  - stamp stored learner states and placement beliefs with the engine and parameter version;
  - when constants change (a placement refit, mastery thresholds, learning step), recompute or migrate existing learners' states deterministically from their attempts, with a dry-run diff before applying.
  - *Done (ARCHITECTURE §4.21):*
    - `engineStamp()`: a hash of the engine's constants plus `ENGINE_VERSION`;
    - `concept_states.engine_version`, kept on update, and placement records stamped with their level; migration 0017;
    - attempts record the item difficulty, times served and learning step they saw; probe answers record difficulty and option count;
    - a teacher's placement restart keeps the old placement in `history`;
    - `replayEnrolment` reproduces live states exactly (float4 rounding included);
    - `npm run engine:migrate`: dry run by default, `--apply` (per-enrolment transaction, skipped if busy), `--adopt` for the first rollout.
  - *Tests:*
    - integration `engine-versioning.test.ts` (8);
    - engine `version.test.ts` (3), one of which pins the stamp.
    - Mutation checks: each of these makes a test fail: no float4 rounding; restamping on update; no busy check; no placement history; ignoring the recorded difficulty; placed states overwriting practised concepts; a dry run that writes; missing the stale-placement query; not counting approximate answers.
  - *Open:*
    - the dev database needs `npm run db:migrate -w @alp/web`, then `engine:migrate -- --adopt` once;
    - learners with older answers, or a placement restarted before this change, replay approximately (the report counts them);
    - no admin-console view of the report yet (CLI only).
- [x] **Refit pipeline and item-bank upkeep:**
  - an offline job that refits engine parameters (placement prior, `levelStep`, BKT parameters, learning step) from real answer logs, with a holdout check before adoption;
  - limits on how often each question is shown (exposure control);
  - retire items whose calibrated difficulty or distractor statistics show they're broken, too easy or too hard;
  - Author refills to replace them.
  - *Done (ARCHITECTURE §4.22–4.23):*
    - `npm run engine:refit`: placement, BKT, and starting ability with the learning step; judged on held-out learners; proposes only;
    - `eval:refit`: the same refit on ASSISTments (held-out ECE 0.107 → 0.026), not adopted;
    - exposure limits in `selectItem`: least shown of near-equals, 30% share cap, three times per learner;
    - `/api/cron/upkeep` and `npm run items:upkeep` (dry run by default): withdraws wrong-key, misfit and far too easy or hard questions, with the reason in the review queue, and asks the Author for replacements;
    - the privacy notice says answers are studied together to find faulty questions and tune the app.
  - *Tests:* engine `refit.test.ts` (9), exposure limits (4), stamp (1); web `upkeep/rules.test.ts` (5, with simulated false-alarm and catch rates), a review reason; integration `item-upkeep.test.ts` (5) and `refit.test.ts` (3). 20 mutations, each caught.
  - *Open:*
    - no real learners yet, so there is nothing to refit on; today's constants stay (Phase K);
    - `/api/cron/upkeep` must be scheduled at deployment, like the other two;
    - placement questions aren't exposure-limited: learners with the same rating get the same first one.
- [x] **Eval history and drift alerts:** store every eval report (metrics, model id, commit) and chart them over time. Alert when a suite falls below its gate or drifts by more than a set margin, for example after a silent Groq model update.
  - *Done:*
    - reports are stamped with commit, engine and model ids, and every run is kept (`evals/reports/history/`);
    - migration 0018 (`eval_runs`), `server/evals/drift.ts` and `history.ts`, `POST /api/evals/reports` with its own token, `npm run eval:record`, and a step in both CI workflows;
    - charts per suite at `/admin/evals/[suite]`, alerts on `/admin/evals` and by email, "Accept as the new normal".
  - *Tests:* unit `drift.test.ts` (14), integration `eval-history.test.ts` (11), the admin e2e. 30 deliberate breakages, all caught (two only after a test was added or tightened).
  - *Open:*
    - after deployment, set `EVAL_HISTORY_TOKEN` on the server, and `EVAL_HISTORY_TOKEN` and `EVAL_HISTORY_URL` as GitHub secrets;
    - a suite that stops early every night (Groq quota) is never judged. The console shows its last full run's date, but nothing alerts on a stale suite;
    - Groq reports no version for a silently changed model, so the alert can only say that nothing changed on our side.
- [x] **Deployment:** hosting for Next.js, managed Postgres with pgvector, migrations on deploy, environment and secrets management, backups and a restore drill.
  - *Your choices:* the host is decided later, so everything is host-neutral. First learners are in India, so the app and database go in a nearby region (Mumbai or Singapore).
  - *Done:*
    - `Dockerfile` (standalone Next.js, Python runtime, migration runner; runs as `node`, read-only friendly), `.dockerignore`, `docker-compose.yml` (Postgres, app, cron);
    - `scripts/migrate.mjs` (advisory lock), `src/instrumentation.ts` with `server/env-check.ts` (refuses unsafe settings), `GET /api/health`;
    - `ops/backup.sh` and `ops/restore-drill.sh` (drill passed on the dev database; a truncated dump fails);
    - privacy notice: backups kept 30 days (`BACKUP_RETENTION_DAYS`, notice `2026-12-28`);
    - CI `image` job; `docs/DEPLOYMENT.md`.
  - *Tests:* unit `env-check.test.ts` (5); integration `deployment.test.ts` (4: health, migrating a new database from two processes at once, no database). 8 deliberate breakages, all caught (one after a boundary case was added). The standalone server was run locally against a throwaway database.
  - *Open:*
    - ~~the Docker image is first built and started by CI~~ (CI run on `c0f45bb`: built, sandbox tests, refusal, read-only start, restart all passed);
    - choose the host;
    - India's DPDP Act treats under-18s as children (the app asks parents only for under-16s): needs a legal decision before launch;
    - seeding and admin setup run from a checkout (the image has no dev tools).
- [x] **Release process:** a staging environment with seeded data; migrations rehearsed on a copy of production; versioned releases with a changelog; rollback plan.
  - *Done:*
    - `CHANGELOG.md` (Keep a Changelog; v2 rebuild notes under Unreleased, ready to become 2.0.0); `npm run release -- prepare <v> | check <tag>` (`scripts/release.ts`, `server/release.ts`);
    - CI publishes the tested image to GHCR on main (`…/web:sha-<commit>`, `:main`), built with `APP_VERSION` and `GIT_SHA`; `.github/workflows/release.yml` retags it with the version on a `v*.*.*` tag (no rebuild) and opens a GitHub release; `/api/health` and the start-up log report the release;
    - staging seed `npm run db:seed:staging -w @alp/web` (`server/db/seed/staging.ts`): demo accounts per role at `@demo.test`, a class, two learners with practice through the real answer path; refuses databases with other accounts;
    - rehearsal: `ops/restore-drill.sh` now reports pending migrations, their time, and fails if a table lost rows;
    - rollback: `server/db/migration-safety.ts` keeps migrations additive and the journal in order; `migrate.mjs` recognises a rollback; `docs/RELEASING.md` (environments, release steps, rehearsal, rollback table, two-release breaking changes).
  - *Tests:* unit `release.test.ts` (7), `migration-safety.test.ts` (15, including all 19 real migrations); integration `staging.test.ts` (2), `deployment.test.ts` +1 (the previous release on a newer schema). 11 deliberate breakages, all caught (one after a case was added). The seed was run on a fresh database (48 and 32 answers at 79% and 41%, 1 s) and refused the dev database; the rehearsal was run on a dev backup with a planted row-deleting migration: FAIL as it should.
  - *Open:*
    - ~~the GHCR publish runs for the first time on the next push~~ (it passed on ec9f78f); the release workflow first runs on the first tag;
    - staging needs a host (decided with production);
    - the first release (2.0.0) is your call: `npm run release -- prepare 2.0.0` when ready.
- [x] **Observability:** error tracking, agent-run trace dashboard, latency of the engine step and of agent calls, cost and budget monitoring.
  - *Done:* all in the app's own database and a new admin page, `/admin/monitoring` (host-neutral, no third-party service; ARCHITECTURE §4.27, DEPLOYMENT "Monitoring"):
    - errors from API routes (`server/http.ts`), pages (`instrumentation.ts` `onRequestError`, with the digest `app/error.tsx` shows) and the browser (`components/ErrorReporter.tsx` → `POST /api/errors`, limited per address), scrubbed of emails, keys and tokens, grouped by fingerprint, resolved by an admin (audited) and reopened when they come back (`server/obs/errors.ts`, `scrub.ts`; table `app_errors`);
    - learner-step times: `nextStep` and `submitAnswer` record their server time by kind (`next`, `answer:rule|agent|run`; table `timings`), with median, 95th percentile and slowest;
    - agent runs: the run health table gains the 95th-percentile time (the trace log and audited traces were already there, Step 56);
    - cost: today's tokens against the daily budget, and the month's estimated dollars, projected, against `ALP_MONTHLY_USD_BUDGET`;
    - alerts: hourly `/api/cron/monitor` (`server/obs/monitor.ts`, pure rules in `rules.ts`). It raises new or returning errors, failing agents, slow steps, 80% and 100% of the budgets, and stuck jobs. The same alert is not repeated within 12 hours. Alerts are stored in `alerts` and sent to `ALP_ALERT_WEBHOOK` (https; Slack, Discord, Mattermost, Google Chat), which the settings check warns about when unset;
    - retention deletes step times after 30 days, and alerts and resolved errors after 90; the privacy notice mentions error records (version 2027-01-01); migration 0019 (additive).
  - *Tests:* unit `scrub.test.ts` (5), `rules.test.ts` (9), `notify.test.ts` (3), `env-check.test.ts` +1 (the webhook must be https); integration `observability.test.ts` (13); browser: `admin-console.e2e.ts` now throws a real browser error and resolves it on Monitoring. 16 deliberate breakages, all caught.
  - *Open:*
    - set `ALP_ALERT_WEBHOOK` and `ALP_MONTHLY_USD_BUDGET` on the host, and schedule `/api/cron/monitor` hourly (`docker-compose.yml` does);
    - the thresholds (1.5 s, 25%) are first guesses: revisit them after the pilot's first weeks and the load check;
    - no tracing inside a request (spans); add OpenTelemetry if a host with a collector is chosen.
- [x] **Privacy (all users):** data export and account deletion; retention for tutor chats and learner memory notes; privacy policy and terms of service.
  - *Done:* an audit of Step 50's export, deletion and retention (ARCHITECTURE §4.28):
    - **bug fixed:** a course whose owner deleted their account counted as ready-made, so a private course built from their own material became visible to every learner and offerable for classes. Ready-made now means a seed course; an orphaned course stays only for learners already enrolled (`learner/visibility.ts`, `cohorts/service.ts`);
    - the export now includes classes, teachers' goals and notes about the learner, courses built, course edits, classes taught, question reviews and the terms version. `privacy/coverage.ts` lists every column referencing a user, and a test fails when a new one is missing from it;
    - memory notes from the assistants and teachers are deleted a year after they're written (`MEMORY_RETENTION_DAYS`); the learner's own notes stay. Tutor chats were already deleted after 180 days;
    - learners can correct their name (`PATCH /api/me`, a form on `/account`);
    - terms of service at `/terms` (`privacy/terms.ts`), linked beside "Create account"; sign-up records `terms_version` and `terms_accepted_at` (migration 0020, additive);
    - `/privacy` and `/terms` show who runs the app and how to reach them (`ALP_OPERATOR_NAME`, `ALP_PRIVACY_CONTACT`; the settings check warns when unset and refuses a bad contact), a 30-day answer and the right to complain to a data protection authority. The privacy notice is version 2027-01-02.
  - *Tests:* unit `coverage.test.ts` (2), `operator.test.ts` (2), `env-check.test.ts` +1; integration `privacy.test.ts` +3 (terms, name and complete export; classes and teacher notes without the join code; memory-note retention) and the deletion test now checks the orphaned course stays private; browser `privacy.e2e.ts` opens the terms from sign-up and corrects the name. 14 deliberate breakages, all caught.
  - *Open:*
    - set `ALP_OPERATOR_NAME` and `ALP_PRIVACY_CONTACT` on the host;
    - a legal review of the notice and terms (with the DPDP under-18 decision);
    - asking existing accounts to agree again when the terms change (not built);
    - changing the email address needs re-verification: through the privacy contact for now;
    - no deletion of long-inactive accounts: everything is kept until the account is deleted, as the notice says. Decide on an inactivity limit before launch.
- [x] **Product analytics:** privacy-respecting event logging (sign-up → onboarding → first session → return on day 1, 7 and 30; drop-off points; reminder effect), to measure the pilot beyond the evals.
  - *Done:* an admin **Analytics** page (`/admin/analytics`, ARCHITECTURE §4.29), worked out from records the app already keeps. No new table or tracking, no migration, and totals only:
    - the funnel: signed up → allowed to practise → chose a course → first answer → 5+ answers in the first session → back on day 1, in days 7–13, in days 30–36. Days are local to each learner, and a window counts only once it has passed;
    - return rates by sign-up week;
    - drop-offs: sessions opened without an answer, placements left unfinished;
    - reminders: answers within 24 hours of a reminder, and returns with reminders on against off (labelled as self-chosen groups);
    - shares of fewer than 5 learners show as "too few". The privacy notice (2027-01-02.2) says these totals are counted.
  - *Tests:* unit `funnel.test.ts` (6); integration `analytics.test.ts` (time-zone days, consent, placements, reminders, all dated 2098); browser: `admin-console.e2e.ts` opens Analytics and switches the range. 14 deliberate breakages, all caught (3 after adding cases).
  - *Open:*
    - reminder effect needs an A/B split to be causal (Phase K);
    - nothing before sign-up is measured (landing-page visits), by design: that would need tracking people without an account;
    - the page hasn't been seen with real pilot numbers yet; review the windows and the 5-answer mark once it has.
- [ ] **Design and UX pass:** branding, landing page, dark mode, empty states, loading and error states, consistent components.
- [ ] **Accessibility audit** (keyboard, contrast, screen readers) and mobile polish across all pages.
- [ ] **Load and performance check:** engine latency per step, database indexes, tutor streaming under concurrency.

### Phase K: real learners and outcomes ⬜
- [ ] Pilot with real learners; collect placement answers and self-ratings
- [ ] Refit the placement prior and `levelStep` on real data (through the Phase J refit pipeline); re-check the ±0.15 target
- [ ] Fit the no-placement starting ability (by self-rating) and the course learning step jointly on real first answers (Step 42: the cold start under-predicts by 15 points on ASSISTments; online calibration can't separate the two)
- [ ] Learning-outcome evals (EVALS §8): pre/post gains, retention, A/B of the engine against a fixed curriculum, effect of reminders
- [ ] Educator review of all goldens (grader answers, Director snapshots, tutor conversations, diagnosis cases, injection set)

### Phase L: optional extras ⬜
- [ ] Weekly digest from the Coach (email)
- [ ] Mobile app, beyond the PWA
- [ ] Localisation (UI strings; agents answering in the learner's language)
- [ ] Managed Agents for long jobs (course building) if in-process runs become a bottleneck

### Last: Anthropic spend (deferred by the user, 2026-12-13) ⬜
- [ ] **Step 43: live Claude runs, with the user's OK to spend.** Build a course from a real PDF; review the Architect's graph and the Author's and Verifier's questions; compare with Groq.
