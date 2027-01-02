# Architecture — Agentic Adaptive Learning Platform (v2)

> Status: design baseline for the v2 rebuild. The v1 codebase (NestJS + Neo4j + Groq) is preserved at git tag `legacy-v1`.
> Companion docs: [EVALS.md](EVALS.md) (how we measure it) · [RESEARCH.md](RESEARCH.md) (comparative study and sources).

## 1. Design principles

1. **The learner model is deterministic; agents are advisors and authors.** Knowledge tracing models beat LLMs at predicting what a learner knows. They are also sub-second and orders of magnitude cheaper ([RESEARCH.md §2](RESEARCH.md#2-learner-modelling)). So a pure TypeScript engine (`packages/engine`) owns the state. LLM agents read it through tools and change it only through narrow, validated actions.
2. **One centralized, versioned learner state.** Every agent reads the same snapshot, so agents cannot drift or contradict each other (the IntelliCode pattern).
3. **Agents are event-driven, not always-on.** A code-level *Conductor* routes events to agents. Most learner interactions never call an LLM, because the engine picks the next question in milliseconds. Agents run when judgement or language is needed: building curricula, writing items, diagnosing misconceptions, tutoring, re-planning, reflecting.
4. **Nothing an LLM generates reaches a learner unverified.** Items go Author → Verifier → bank. Real answers then calibrate their difficulty online (Elo), and items that don't fit get retired.
5. **Open learner model.** Every adaptive decision carries plain-language reasons ("why this question?", "why recovery mode?") that the UI shows to the learner.
6. **Grounded by default.** Content is generated against retrieved sources (RAG over the curriculum, uploaded material and the web), and carries citations the Verifier checks.

## 2. System overview

```mermaid
flowchart LR
  subgraph Client["Next.js UI (apps/web)"]
    UI[Adaptive UI<br/>renders UxPolicy]
    TutorPanel[Tutor panel<br/>streaming]
    OLM[Open learner model<br/>map · insights · why]
  end

  subgraph Server["Next.js route handlers (apps/web/src/server)"]
    API[API layer<br/>auth · validation]
    Conductor[Conductor<br/>event router · budgets · triggers]
    Engine[(packages/engine<br/>BKT · Elo · FSRS · affect · ZPD · policy)]
    Agents[Agent team<br/>tool-using agents on Groq or Claude]
    RAG[Librarian<br/>ingest · hybrid retrieval]
  end

  subgraph Data["PostgreSQL (+ pgvector)"]
    G[(concept graph)]
    S[(learner state)]
    B[(item bank)]
    K[(knowledge chunks)]
    L[(agent_runs · traces)]
  end

  UI --> API --> Conductor
  TutorPanel --> API
  Conductor --> Engine
  Conductor --> Agents
  Agents -- tools --> Engine
  Agents -- tools --> RAG
  Engine <--> S
  Agents --> B
  Agents --> G
  RAG <--> K
  Agents --> L
```

**One deployable app.** Next.js route handlers host the API and the agents, and the engine is a workspace package. Postgres holds everything: graph, state, items, vectors and traces. That replaces the four stores in v1 (Postgres, Neo4j, Redis and a Python service). Background work (item pool refill, nightly digests) runs as an async job queue, a Postgres `jobs` table with a worker loop, so it can later move to a separate worker process or to Claude Managed Agents without code changes in callers.

## 3. The agent team

| # | Agent | Responsibility | Trigger | Reads (tools) | Writes (validated actions) | Output |
|---|-------|---------------|---------|---------------|-----------------------------|--------|
| 1 | **Learning Director** (orchestrator) | Plans the session and re-plans when the learner's state shifts | session start · affect change · 3 wrong in a row · mastery milestone | `get_learner_snapshot`, `get_frontier`, `get_due_reviews`, `get_learner_memory` | `set_session_plan`, `set_ux_override` (bounded, expires), `request_items` | Session plan + coach message + reasons |
| 2 | **Curriculum Architect** | Turns a goal ("crack system-design interviews in 6 weeks") into a concept DAG with objectives and known misconceptions | new goal / course creation · uploaded material | `search_knowledge` (RAG), `web_search` (server tool) | `create_course_graph` (DAG validated: acyclic, bounded size) | Course graph with citations |
| 3 | **Diagnostician** | Placement testing, misconception diagnosis, grading open responses | enrolment · wrong answer on open response · repeated misconception | `get_item_with_key`, `get_concept_misconceptions`, `get_attempt_history` | `record_misconception`, `grade_response` | Diagnosis + feedback |
| 4 | **Item Author** | Writes items for a (concept, target difficulty, format, misconception) slot. Each distractor encodes a known misconception. Contexts are personalised to the learner's interests | pool for a slot falls below threshold | `search_knowledge`, `get_concept`, `get_existing_items` (dedup) | `submit_item_draft` | Draft items with source citations |
| 5 | **Item Verifier** | Blind-solves each draft *without the key*, then audits it for correctness, ambiguity, single best answer, grounding in the cited source, explanation, misconception tags, difficulty estimate and bias. A correct item with a weak explanation or mis-tagged distractors is repaired (rewritten explanation, tags corrected or cleared), not rejected | every draft | `get_draft` (key hidden on first pass), `get_sources` | `accept_item` / `reject_item` / `repair_item` | Verified item + verifier notes |
| 6 | **Tutor** | Socratic help on the current item. Holds the answer key but never volunteers it; climbs the item's hint ladder, shared with the hint button and kept on the server; adapts tone to the UX policy | learner opens the tutor · proactive nudge from policy | `get_current_item` (with key), `get_learner_snapshot`, `search_knowledge` | `log_hint_level`, `record_misconception` | Streamed dialogue |
| 7 | **Coach** | Metacognition and motivation: session reflection, confidence-calibration feedback, goal setting, weekly digest; maintains long-term learner memory. It sees every answer in order (concept, right or wrong, hints, speed, confidence) beside the per-concept totals. Every card is fact-checked against that evidence (counts, including combined ones like "right without a hint"; percentages; "N in a row"; calibration; repeated memory notes); a failing card gets one repair, then a plain evidence-only card | session end · nightly | `get_session_summary`, `get_calibration`, `get_learner_memory` | `write_learner_memory`, `set_goal` | Reflection card / digest |
| 8 | **Librarian** (RAG) | Ingests sources (uploads, URLs, curriculum text): chunk → add context to each chunk → embed → index; serves hybrid retrieval to other agents | upload · course creation | — | `index_document` | Chunks + embeddings |

The **Conductor** is plain TypeScript, not an LLM. It owns routing, per-learner token budgets, concurrency limits, retries and timeouts, and the guard that no agent may block a learner's next question.

### 3.1 Why these boundaries

- **Author and Verifier are separate agents with different context.** A generator grading its own work shares its blind spots. Blind solving is the cheapest strong check: if the Verifier's answer disagrees with the key, the item is wrong or ambiguous.
- **Short-answer items (Step 40).** Each refill of 2+ items asks for one short answer (a value, a term, an output or a Big-O; at most 6 words) while short answers are under a third of the concept's bank (`shortAnswersFor`). The Author submits it with `submit_short_answer` (`DraftShortAnswer`, checked by `validateShortAnswer`: no redundant spellings, answer not in the stem or a hint). The Verifier's blind solver writes its own answer, which is marked by the production grading path (the exact rule in `agents/answers.ts`, then the Grader), so an item goes live only if a correct answer gets credit the way a learner's would. The audit sees the reference and its accepted spellings. With no key, seed short answers are graded by the exact rule alone, which reads superscripts and math signs as ASCII (O(n²) = O(n^2), 2ⁿ = 2^n).
- **Director is the only agent that changes the plan, and its overrides are bounded.** It can, for example, push the success target ±0.1 for 10 minutes. The engine's guardrails still apply, so a bad LLM decision degrades gracefully instead of derailing the learner.
- **Tutor holds the answer key but is instructed not to leak it.** The Harvard physics AI-tutor RCT gave the tutor full solutions to prevent hallucinated physics, then constrained it pedagogically. We do the same and measure leakage ([EVALS.md §4](EVALS.md#4-tutor)): a deterministic guard cuts a leaking reply off mid-stream (one that quotes the key or names its letter, or one that opens by agreeing when the learner's message has just proposed the key: "Exactly right" to "it's (b)" confirms the answer as surely as stating it; softer praise of the proposed choice anywhere in the reply, such as "You've identified the right one" or "Good choice", counts too, while a neutral invitation to submit does not; for a short answer, which has no options, it cuts "the answer is …" followed by the answer and agreement with a learner who proposed it), and a persona suite runs the same Tutor core (`tutor/respond.ts`, no database) against scripted students, graded by a judge that is calibrated on human-labelled conversations.

## 4. Agent flow

### 4.1 Onboarding: goal to first question

```mermaid
sequenceDiagram
  autonumber
  actor L as Learner
  participant C as Conductor
  participant LB as Librarian
  participant CA as Curriculum Architect
  participant D as Diagnostician
  participant IA as Item Author
  participant IV as Item Verifier
  participant E as Engine

  L->>C: goal, interests, self-rated level, optional uploads
  opt uploads / URLs
    C->>LB: ingest
    LB-->>C: indexed chunks
  end
  C->>CA: build course for goal
  CA->>LB: search_knowledge / web_search
  CA-->>C: concept DAG + objectives + misconceptions (validated)
  C->>E: init concept states (priors from self-rating)
  C->>E: placement prior over the DAG
  par warm the item pool
    C->>IA: items for probe concepts
    IA->>IV: drafts
    IV-->>C: verified items
  end
  loop until nextProbe returns none (6–10 questions)
    E-->>L: most informative probe
    L-->>E: answer → graph-coupled posterior
  end
  E-->>L: first adaptive question + UxPolicy + reasons
```

**Graph-aware placement** (`packages/engine/src/placement.ts`, measured by `npm run eval:placement`). Placement is deterministic engine code, not an agent call, like the rest of the learner model.
- **Belief:** one Gaussian over every concept's ability, with a prior built from the DAG. A concept starts from the mean of its prerequisites, one depth step lower, around a general level shared by the whole course. So a correct answer on a deep concept raises its prerequisites, and a wrong answer on a basic one lowers its dependents.
- **Update:** each answer updates the probed concept exactly (quadrature on the logistic-with-guessing likelihood), and the covariance carries the update to the rest of the graph.
- **Next probe:** the concept and unseen item whose answer is expected to remove the most uncertainty across the graph, on the probability scale. Each probe comes with a reason ("an answer on Recursion also tells us about 5 related concepts").
- **Stopping:** at least 6 and at most 10 questions; after 6, placement stops once no question is worth asking.
- **Self-rating:** the prior can shift by the onboarding self-rating (`PLACEMENT.levelStep` per level), but the step is 0. In simulation, ratings as loose as people's self-assessments didn't improve placement, and letting a rating narrow the prior made it worse (EVALS §3).
- **Output:** `placedStates` gives the starting learner states: posterior mean ability, expected mastery as P(known), and answer counts on probed concepts.
- **Measured on simulated newcomers:** mean error falls from 0.32 (today's default start) to about 0.17 after 10 questions. The coupling is what does it: independent per-concept estimates reach only 0.23. Ten answers cannot pin down every concept, so practice refines the start.
- **In production** (`apps/web/src/server/learner/placement.ts`):
  - **Enrolment** records placement on the enrolment (`enrollments.placement`). It is `active` with the graph prior, or `skipped` for learners who rate themselves completely new (the default start already fits them, and ten unanswerable questions make a poor first session) and for courses under 3 concepts.
  - **While active,** `nextStep` serves the engine's probe as a `placement` step: no hints, tutor, timer or confidence prompt (`sessions.current_probe` enforces this on the server).
  - **Each probe answer** is graded as usual (the Grader for free text), recorded as an attempt, and folded into the stored belief with a compare-and-set on the answer count. It does not touch the learner model, and items keep their difficulty because the learner's ability is still unknown. The attempt is marked `placement` (Step 37): it stays in history and its misconception tag reaches the placed state, but session totals, affect signals and the Coach's evidence count practice only, and the session summary reports placement answers separately.
  - **When `nextProbe` returns none, or the learner stops early,** placement is claimed once. `placedStates` are then written for every concept not yet practised, with the misconception tags the wrong probe answers carried, and practice takes over.
  - The Diagnostician's only part is grading free-text probes.

### 4.2 The practice loop (hot path: no LLM on the critical path)

```mermaid
sequenceDiagram
  autonumber
  actor L as Learner
  participant API
  participant E as Engine
  participant C as Conductor
  participant Ag as Agents (async)

  L->>API: answer + confidence + latency (hints counted on the server)
  API->>E: grade (deterministic for MCQ)
  E->>E: BKT update · Elo (learner & item) · FSRS review · affect · calibration
  E->>E: next action (learn_new / practice / review / remediate / break / reflect)
  E->>E: select item closest to target P(correct) · UxPolicy
  E-->>L: feedback + next item + UxPolicy + "why"
  E->>C: events (affect_changed, misconception_seen, pool_low, milestone)
  C-)Ag: Director re-plan · Diagnostician · Author refill (fire-and-forget)
  Ag--)L: plan / nudge pushed with the next response
```

Open-response items are the one exception: grading them needs the Diagnostician, a single low-effort call. While it runs the UI shows "checking your reasoning…".

The exact-match rule runs first (reference answer or an accepted alternative, after normalising); only free text it rejects reaches the model. The grading core (`agents/grader.ts`) has no database access, so `npm run eval:grader` runs the same prompt and rule. Two guards sit around the call: the learner's answer is wrapped in tags with a random name per call, so it can't close the block and append "grader instructions", and a misconception id outside the concept's catalogue is dropped. Partial credit counts as wrong for knowledge tracing.

The recurring-misconception note goes into learner memory, which the Tutor (who holds the answer key), the Author and the Director read, so it is guarded the same way (`agents/diagnose.ts`, no database access, run by `npm run eval:diagnosis`):
- **Learner text is fenced.** Text the learner typed sits between random-name tags.
- **The catalogue bounds the id.** The prompt shows the whole catalogue, not just the flagged entry, and an id outside it is dropped.
- **Code caps confidence.** The model rates nearly everything about 0.9, so confidence is capped at 0.5 below 3 wrong answers, and at 0.4 when at least half the rated answers were self-rated guesses (1 of 4).
- **The stored note is built in code.** It reads `Concept [id] (tentative): diagnosis Next time: remediation`, and "tentative" marks every capped note.

### 4.3 Item lifecycle

```mermaid
stateDiagram-v2
  [*] --> Draft: Author
  Draft --> Rejected: Verifier disagrees / ambiguous / ungrounded
  Draft --> Repaired: Verifier fixes minor issue
  Repaired --> Active
  Draft --> Active: Verifier accepts (blind answer = key)
  Active --> Active: Elo calibrates difficulty per answer
  Active --> Flagged: learner report · misfit (expected vs observed) · P(correct) anomalies
  Flagged --> Retired: confirmed bad
  Flagged --> Active: cleared
  Rejected --> [*]
  Retired --> [*]
```

### 4.4 Adaptive UX

The engine emits a `UxPolicy` with every response, and the UI is a pure function of it:

| Learner state (engine) | Mode | What changes in the UI |
|---|---|---|
| frustrated (streak of errors, low accuracy, hint spiral) | `recovery` | easier target (≈0.85), hints offered proactively, minimal layout, encouraging tone, tutor nudge, break suggested after more errors |
| bored (fast, certain, correct) | `challenge` | harder target (≈0.6), timer shown, hints only after an attempt, terse feedback, harder formats |
| confused (slow and unsure) | `focus` | detailed explanations, worked example offered, confidence prompt kept |
| due reviews dominate | `review` | retrieval-first cards, interleaved concepts, brief feedback |
| new concept unlocked | `explore` | micro-lesson first, then scaffolded items |
| disengaged (rapid guessing) | `recovery` | slow-down prompt, confidence required, Coach check-in |

The Director may override the mode (bounded and time-limited) and must record a reason, which the UI shows.

### 4.5 The agentic loop: events, re-planning and reflection

Every agent is woken by an event; none runs on a timer or on the learner's critical path. This table is the complete routing in `server/conductor/index.ts`:

| Event (emitted by) | Job → agent | Dedupe slot · cooldown | What changes for the learner |
|---|---|---|---|
| `course_requested` (course builder) | `build_course` → Librarian → Curriculum Architect → Item Author/Verifier | per course | A new course opens with lessons and first questions |
| `pool_low` (item selection) | `author_items` → Item Author → Item Verifier | per concept · 15 min | Fresh verified questions near the learner's level |
| `misconception_repeat` (engine) | `author_items` (targeted) + `remember` → Diagnostician | per concept+misconception · 15/60 min | Questions aimed at the mix-up; a diagnosis in learner memory |
| `session_started` (start session) | `director_replan` → Learning Director | per session+trigger · 2 min | An opening plan, if one helps |
| `struggling` (engine: error streak, lapse) | `director_replan` → Learning Director | per session+trigger · 2 min | An easier, re-focused plan |
| `affect_changed` (UX mode shift) | `director_replan` → Learning Director | per session+trigger · 2 min | Plan adjusted to the new state |
| `mastered` (engine) | `director_replan` → Learning Director | per session+trigger · 2 min | Brief celebration and what it unlocks |
| `session_ended` (end session) | `coach_reflect` → Coach | per session | Reflection card; a memory note for other agents |
| learner opens the tutor | Tutor (streamed, synchronous) | n/a | Socratic help on the current item |
| short-answer submitted | Diagnostician grading (synchronous, low effort) | n/a | Free-text answer graded |

Jobs run in two lanes, one job at a time in each: **interactive** (`coach_reflect`, `director_replan`, which a learner is waiting on) and **background** (question writing, course builds, memory notes). In one shared queue, a session's Coach card waited over 30 minutes behind question writing slowed by Groq's per-minute limit (Step 34). The Verifier checks an Author's drafts one at a time, and each agent asks for a realistic output allowance, because Groq counts the allowance against the per-minute limit.

A claimed job holds a 20-minute lease (its `run_after` moves ahead). A job still `running` after its lease ran out was abandoned by a restart or crash: the next drain claims it again and notes it in `error`, and one already on its last attempt is marked failed. Before the lease such jobs stayed `running` for ever, and the slot's unique index blocked every new job for it (Step 36).

Agent-written items are stored with their options shuffled (`shuffledOptions`, seeded by the stem; true/false and "all/none of the above" keep their places): models put the key first, and every Groq-written question had answer "a". The draft rules reject explanations or feedback that refer to options by letter or position.

When a concept has no question to show (a new agent-built course, or a dry pool), the step reports `questions`: `writing` while an Author job for the concept is queued or running, `delayed` when its last job ended without questions (quota, budget, error, all rejected), and `unavailable` with no agents. The session says so honestly and polls more slowly after a failure, instead of promising questions "in under a minute" indefinitely.

```mermaid
sequenceDiagram
  autonumber
  actor L as Learner
  participant API
  participant E as Engine
  participant C as Conductor
  participant D as Learning Director
  participant V as Plan rules
  participant Co as Coach
  participant M as Learner memory

  L->>API: answer (3rd wrong in a row)
  API->>E: applyAttempt → event "struggling"
  E-->>L: feedback + next item (no waiting on agents)
  API-)C: emit(struggling)
  C->>D: director_replan (snapshot: concepts, affect, engine's own pick, memory)
  D->>V: set_session_plan(draft)
  V-->>D: "Not accepted: learner is frustrated; no harder questions"
  D->>V: set_session_plan(fixed draft)
  V-->>D: accepted → sessions.plan (focus · ±0.1 target · mode · expiry)
  L->>API: next
  API->>E: chooseNextAction + deriveUxPolicy with the plan as a bounded override
  E-->>L: item + UxPolicy + plan headline and reason
  L->>API: end session
  API-)C: emit(session_ended)
  C->>Co: coach_reflect (answers in order, per-concept change, mistakes, hints, calibration)
  Co->>M: memory note (only for durable patterns)
  Co-->>L: reflection card (session end screen + dashboard)
  M--)D: read at the next re-plan (and by Tutor, Author)
```

**Three layers of guardrails on the Director.** A Director plan is advice. It is checked three times before it reaches the learner:

1. **Plan rules** (`agents/director/rules.ts`, unit-tested) reject a draft that is out of bounds: a target shift beyond ±0.1, a duration outside 3–20 minutes, an unknown or locked focus concept, ids in learner-facing text, or harder work (negative shift, `challenge`) for a frustrated or disengaged learner. Errors go back to the agent to fix.
2. **The engine re-clamps on every step**, so a plan that was safe when written can't hurt the learner later. `targetSuccess` clamps the override and ignores a negative shift while the learner is struggling; `deriveUxPolicy` ignores a `challenge` override in the same state; `chooseNextAction` only boosts a focus concept that is already a valid candidate; and every plan expires.
3. **The Conductor keys cooldowns per session and trigger.** An opening plan can't suppress a later `struggling` re-plan. This was found in an end-to-end run where a stale "challenge" plan outlived a run of 8 wrong answers.

The Director can also call `keep_current_plan` (no churn when the engine is already right) and `request_items` (at most 2 per run; routed back through the Conductor to the Author).

### 4.6 Review reminders (Step 45)

FSRS schedules each review on the assumption that the learner comes back when it is due. Reminders close that loop by email. No LLM is involved.

- **Opt-in.** The dashboard has a toggle that saves the learner's browser time zone and mints an unsubscribe token. Reminders are off by default.
- **Hourly run.** `GET/POST /api/cron/reminders` is called by any scheduler with `Authorization: Bearer $CRON_SECRET`, and returns 503 when that is unset. `npm run reminders -w @alp/web` does the same run once.
- **Who gets one.** The pure rule `server/reminders/plan.ts` decides: the learner opted in, at least one concept is due by the engine's `isDue` (the dashboard's own count), and they haven't practised today in their time zone. It also enforces:
  - quiet hours: nothing outside 09:00–21:00 local time;
  - at most one a local day, with a 20-hour minimum gap;
  - after three ignored reminders in a row, at most one a week.
- **No double sends.** A conditional update claims each send, so overlapping runs can't both email. A failed send releases the claim for the next run.
- **The email** (`email.ts`) lists up to 5 due concepts, links to `/learn`, and has an unsubscribe link plus RFC 8058 one-click headers. `GET/POST /api/reminders/unsubscribe?token=` works without a login and answers the same whether or not the token exists.
- **Delivery** (`mail.ts`) goes through Resend's HTTP API when `RESEND_API_KEY` and `MAIL_FROM` are set. Otherwise the send is only logged, which is what local runs and tests use.
- **Audit.** Every send is recorded in `reminder_log`, so the pilot can measure whether reminders bring reviews back on time.

### 4.7 Daily goal and streaks (Step 46)

The daily goal from onboarding now counts. The rules are pure (`server/habits/plan.ts`) and `habits/service.ts` reads the learner's answers. No LLM is involved.

- **Practice time** is the sum of answer latencies, each capped at 3 minutes so a tab left open doesn't count, grouped by the learner's local date. Onboarding and the goal picker save the browser time zone.
- **Today's goal** shows on the dashboard as "N of M min" with a progress bar. The learner can change the goal there (10, 20, 30, 45 or 60 minutes).
- **Streaks forgive.** A streak counts practised days, one missed day doesn't end it, and two missed days in a row do. Today never counts as a miss while it is still open. A broken streak isn't announced; the dashboard just shows the best streak. When yesterday was the forgiven miss, it says "practise today to keep it going".
- **Reviews due** are counted across every enrolled course with the engine's `isDue`, with links to the other courses that have reviews due.
- **The Coach's goal suggestion** is a rule rather than a model call, so it can't invent numbers. It looks at the last 7 finished days:
  - it suggests one step up after the goal was met on 5 of them;
  - it suggests a smaller goal when the goal was met on at most 1 of them and the learner's typical practice day is under 60% of the goal;
  - the learner picks "Make it N min" or "Keep M min".
  - Setting the goal (including at onboarding) or keeping it stamps `goal_reviewed_at`, so the next suggestion waits at least a week.

### 4.8 Coding exercises (Step 47)

For DSA, writing code is the real skill, so the item bank has a fifth format, `code_exercise`: the learner writes a Python function and it runs against tests.

- **The item.**
  - `stem`: the task.
  - `code`: the starter code.
  - `answer`: the reference solution, shown after answering.
  - `exercise` (`{ entry, tests }`): the function name and 4–15 tests. Visible tests are shown as examples and explained when they fail; hidden ones only count.
  - The client gets the stem, the starter and the visible tests, never the hidden tests or the solution.
- **Grading** (`server/code/`):
  - the sandbox (`sandbox.ts`, below) runs the function on each test's inputs and reports what it returned;
  - the server compares with the expected values (`compare.ts`: deep JSON equality, exact for whole numbers, 1e-9 tolerance for decimals);
  - credit is the share of tests passed, but the answer counts as **correct for BKT and Elo only when every test passes** (the same conservative rule as the Grader's partial credit);
  - an exercise has no guessing floor (`optionCountOf` = 0);
  - attempts are `graded_by = 'run'`.
- **The sandbox:**
  - CPython 3.15.2 compiled to WebAssembly, run with Node's built-in WASI in a separate process per run;
  - an empty environment, a read-only filesystem limited to one throwaway folder, no network and no processes;
  - limits: 128 MiB of memory, 5 s, 256 KiB of output and an OS CPU limit;
  - two runs at once;
  - visible and hidden tests run in separate sandboxes so hidden inputs never reach feedback.
  - See `docs/SECURITY.md` for the review and its tests.
  - The runtime is pinned by sha256 and installed by `npm run setup:python -w @alp/web`. Without it, exercises are not served, and a submission returns 503 without recording anything.
- **Authoring:**
  - the seed course has 7 hand-written exercises (hashing, two pointers, sliding window, stacks, binary search, recursion, dynamic programming);
  - the pipeline asks the Item Author for one exercise for a concept whose bank has Python code and no exercise yet (`exercisesFor`);
  - the Author's `submit_code_exercise` tool runs the reference solution and the starter code in the sandbox before accepting, and returns the failures so the Author can fix them;
  - the pipeline runs the same check again (`verifyExercise`) as the Verifier step, with no model call;
  - an exercise is accepted only when the reference passes every test and the starter code fails at least one.
- **Serving:** placement never probes with exercises (they take minutes), and practice time counts up to 15 minutes per exercise (3 for other answers).

### 4.9 A second subject and math (Step 48)

- **Two seed courses:** DSA Foundations (12 concepts, with code) and Probability Foundations (8 concepts, no code; `seed/probability.ts`). Both are loaded by one generic loader (`seedCourse` in `seed/load.ts`). Onboarding lists seed courses first, then by title.
- **Math rendering:** learner-facing text is rendered by `Inline` (`lib/md.tsx`):
  - it handles `**bold**`, `` `code` ``, `$…$` and `$$…$$`;
  - math goes through KaTeX with `trust: false`, so `\href`, `\url` and HTML commands are refused;
  - `maxSize` and `maxExpand` are capped, and formulas over 1000 characters are shown as text;
  - it covers lessons, stems, options, hints, option feedback, explanations, misconceptions and tutor replies;
  - a `$` needs a non-space after the opening delimiter and before the closing one, and no digit right after the closing one (pandoc's rule), so "$5 and $10" stays text.
- **Numbers as answers:** `matchesByRule` also accepts the same number in another form (`numericValue`, `sameNumber` in `agents/answers.ts`):
  - forms: fractions, decimals, percentages and `\frac{a}{b}`;
  - a decimal counts when the key rounds to it and it has at least 2 significant digits;
  - whole-number keys need the exact number.
  - The Tutor's leak guard uses the same parsing, so "the answer is 0.375" leaks a key of 3/8.
- **Prompts:** the Item Author, Tutor and lesson writer write math in LaTeX between `$…$`, and never use `$` for money. The Author and Verifier reject a wrong option that gives exactly the key's number (`sameNumberAsKey`) unless it compares or negates it.

### 4.10 Roles and the portal (Step 49)

- **Roles:** `users.role` is learner, teacher or admin; admins can do everything teachers can (`hasRole`). The session cookie holds only the user id, and the role is read from the database on every request, so a promotion or demotion applies to the next request.
- **Guards (`server/access.ts`):**
  - Portal API routes start with `requireRole('teacher' | 'admin')`: 401 when signed out, 403 for a lower role. Request bodies are parsed only after the check.
  - Portal pages call `requireRolePage`: signed-out visitors go to sign in, and anyone else without the role gets a plain 404, so learners don't learn the portal exists.
  - `server/access.test.ts` scans `app/api/admin`, `app/api/teach`, `app/admin` and `app/teach`: every handler's first statement must call `requireRole`, every page must call `requireRolePage`, and no other route or page may import the portal data helpers (`server/admin`, `server/portal`).
- **Scoping (`server/portal/scope.ts`):** a teacher sees only what they own (courses now, cohorts from Step 51); an admin sees everything.
- **Making admins:** only from the server's shell (`npm run user:role -w @alp/web -- <email> <role>`), so a stolen admin session can't create more admins.
  - The admin page (`/admin`) only moves people between learner and teacher. It can't change an admin or the admin's own role, so nobody can lock out the last admin from a browser.
  - Every change, from the page or the shell, is written to `role_changes` (from, to, who, via) in the same transaction.

**Portal data flows (Steps 49–56).** Who reads and writes what, and where it is recorded:

| Actor | Reads | Writes | Audit |
|---|---|---|---|
| Teacher, own classes (`cohortForTeacher`) | class progress and one learner's drill-down for the class's course (`peekStates`, read-only; no chats, memory, email or birth date) | confirm or remove members (school consent), close the class; focus goals, placement restart, notes into learner memory (write-only) | `consents`, `teacher_actions` |
| Teacher, own courses (`curriculum`, `review`) | the course map, material, questions and the review queue | concept edits, publishing, Author re-runs (teacher's budget); approve, edit, retire and write questions (the Author's checks apply) | `course_edits`, `item_reviews` |
| Admin | everything a teacher sees, in all courses and classes; the agent-run log (metadata); usage; job queue; flags; eval reports | roles (learner and teacher only), job re-queue, flags | `role_changes`, `admin_actions` (including every trace opened) |
| Learner | their own data ("Your data"), the teacher's focus card, teacher notes | joining and leaving classes, deleting memory notes and the account | `consents`, `cohort_members` |

A teacher's or admin's writes reach the agents only through checked paths: focus goals go through the Director's plan rules (§4.16), notes are fenced as data, and questions pass the Author's validators.

### 4.11 Privacy, consent and retention (Step 50)

- **Age:** sign-up asks for the birth month and year only. The age rule (`server/privacy/age.ts`, pure) takes the youngest age those allow.
  - One threshold everywhere: under 16 needs consent.
  - Ages 13–15: a parent's emailed link is enough.
  - Under 13: only a school can consent, because the learner's answers and chats go to third-party AI providers, where COPPA asks for more than an email.
  - Accounts from before Step 50 have no birth date and are treated as adults.
- **The gate:**
  - `getUser` adds `consent: 'ok' | 'parent' | 'school'` (`privacy/state.ts`, which reads granted `consents`).
  - `requireUser()` refuses pending accounts with 403. Only routes that pass `pendingOk` let them through: asking for consent, downloading, deleting the account and deleting memory notes.
  - Learner pages use `requireActivePage()`, which redirects pending accounts to `/consent`.
  - A parent's approval never covers an under-13; a school's covers anyone.
- **Parent flow (`privacy/consent.ts`):**
  - the learner enters a parent's email, which must differ from theirs, at most 3 a day;
  - a 32-byte token is emailed and stored only as its SHA-256 hash;
  - the link approves within 14 days, and later withdraws, which pauses the account again;
  - with no mail provider, development logs the link instead.
- **School flow:** `grantSchoolConsent(learner, teacher)` records a school consent with the teacher's id. Step 51 calls it when a learner joins a class.
- **Notice:** `privacy/notice.ts` is the single source for `/privacy`, the parent's page and (Step 51) the class-joining consent, including what teachers can and can't see. Each consent stores `NOTICE_VERSION`.
- **Learner rights (`privacy/data.ts`, `/account`):**
  - export everything as JSON, without password hashes or tokens;
  - delete one memory note;
  - delete the account with a password. The foreign keys cascade, and jobs naming the user are removed. Courses they built stay, without an owner. Admins can't delete themselves.
- **Retention (`privacy/retention.ts`):** daily via `/api/cron/retention` (the shared `server/cron.ts` guard):
  - tutor messages older than 180 days are deleted;
  - agent runs that old keep counts and summaries but lose their input, output and tool calls;
  - under-16 accounts unapproved after 30 days are deleted.
- **Staff:** `setRole` refuses teacher or admin for anyone under 18.
- **Draft school terms:** `docs/SCHOOL_DATA_TERMS.md`, with open questions for the legal review.

### 4.12 Classes (Step 51)

- **Tables:** `cohorts` (teacher, course, name, unique `join_code`, `closed_at`) and `cohort_members` (`pending` or `active`, the `consent_id` it created, `agreed_notice`). Migration 0011.
- **Codes** (`cohorts/codes.ts`): 8 characters from 32 letters and digits without look-alikes (40 bits), shown as `ABCD-EFGH`; typing ignores case, spaces and dashes.
- **Opening:** a teacher opens a class on a ready course that is ready-made or theirs. An admin can open one on any ready course.
- **Joining** (`cohorts/service.ts` `joinCohort`, open to waiting accounts):
  - the learner must tick that they've read what the teacher will see (`TEACHER_CAN_SEE`);
  - 16 and over: active at once, and enrolled in the course;
  - under 16: `pending` until the teacher confirms them (your choice). Confirming calls `grantSchoolConsent` in the same transaction and enrols them. This applies even to a 13–15-year-old a parent already approved: the teacher still confirms the child is in the class.
- **Ending:** leaving, removal and closing all go through `endMembership`, which withdraws the consent that membership created.
  - Retention deletes a paused under-16 only 30 days after the latest withdrawal (or sign-up), so leaving by mistake can be undone by rejoining.
  - Enrolments and progress stay with the learner. Since Step 54 (your choice), a learner who leaves a class on a teacher's own course loses access to it: the dashboard, insights, `startSession`, habits and reminders all join on `visibleCourses`. Rejoining restores everything.
- **Course access:** `visibleCourses` also covers the course of any open class the learner is an active member of. `enroll` uses the same rule, so a teacher's own course opens to their class and closes when the class does.
- **Teacher scope:** `cohortForTeacher` gives a 404 for a class the teacher doesn't run (admins see all). The class page shows learners' names only, with no emails or birth dates. Progress per learner comes in Step 52.

### 4.13 Class progress (Step 52)

- **`cohorts/progress.ts`:**
  - `classProgress(teacher, cohortId)`: the concept × learner grid, who needs a look, the class's common mix-ups, placement, activity and streak;
  - `learnerProgress(teacher, cohortId, userId)`: one learner's drill-down.
  - Both start with `cohortForTeacher` (404 outside the teacher's classes).
- **Same numbers:**
  - Grid cells are `effectiveMastery` and `statusOf`, as on the learner's map.
  - The drill-down's table comes from `conceptViewsOf`, which was extracted from `learnerOverview`, so it is literally the learner's insights code.
  - Integration tests compare the two.
- **Read-only:** `repo.ts` `peekStates` returns missing states from the prior without inserting them (`loadStates` now wraps it and inserts). A teacher looking at a learner who hasn't started writes nothing.
- **Scope** (the privacy notice):
  - active members only; waiting under-16s aren't shown;
  - answers on the class's course concepts only, so activity, streak and affect ignore other courses;
  - names only. No emails, birth dates, tutor chats or memory notes. So the Diagnostician's per-learner notes are left out: the class view shows each mix-up's description (the Diagnostician's wording for mix-ups it found).
- **Needs a look:** the engine's `detectAffect` on this course's practice answers from the last 14 days, when it reads frustrated, confused or disengaged, plus:
  - the same mix-up seen 2+ times on a concept (the learner's own "watch out for" counts);
  - no practice for 7+ days;
  - never started.
- **Activity:** minutes per local day (`habits/plan.ts` `minutesByDay`, the learner's time zone), the last 7 days, and the current streak counted on this course only.

### 4.14 Question review and teacher-written questions (Step 53)

- **Scope:** a teacher reviews and writes questions only in courses they own. An admin does it in every course, including the ready-made ones, where an edit reaches every learner. Anything else gets a 404.
- **The queue** (`review/reasons.ts`, pure). Retired questions never appear. A question is queued when it is:
  - `flagged`;
  - `rejected` by the Verifier, which a person can overrule by approving or editing it;
  - written by the Author and never reviewed;
  - accepted by the Verifier with doubts (`issue:`/`ambiguity:` lines, or "after repair") and never reviewed;
  - drifting: the calibrated difficulty is a level or more (0.9 logits) from the written level, after 20+ answers;
  - carrying a dead distractor: a wrong option nobody picked in 30+ answers since the last review.
- **Actions** (`review/service.ts`):
  - **approve** makes it active and sets `reviewed_at`/`reviewed_by`. Statistics then count only answers after that, and an accepted drift moves `authored_level` to how it plays;
  - **retire** stops learners getting it;
  - **edit** (choice and short answer) runs the Author's `DraftItem`/`DraftShortAnswer` and `validateDraft`/`validateShortAnswer`, including the duplicate check against the concept's other questions. It keeps option ids and their number, so past answers still point to the same options, then saves as reviewed and active;
  - **write** a new question: the same checks, options shuffled like the Author's, `source: 'teacher'`, live at once.
  - Coding exercises can be approved or retired, not edited (their tests need the sandbox).
- **Audit:** every action writes `item_reviews`: who, what, and a snapshot of the question before and after. The question page shows the history.

### 4.15 Course and curriculum editing (Step 54)

- **Scope:** `curriculum/service.ts` lets the course owner edit, or an admin edit any course. Others get a 404, learners a 403. The course must be `ready`.
- **Draft until published** (your choice): a teacher's own course can't be picked for a class (`cohortCourseChoices`) until `published_at` is set. Migration 0013 marks courses already used by a class as published. Edits after publishing apply live.
- **Concept map edits:**
  - **Rename:** name and summary.
  - **Reorder:** must list every concept once and keep each prerequisite before what needs it, otherwise a 400 naming the pair.
  - **Add a prerequisite:** checked with the engine's `topoSort` (a loop gives a 400). If the new prerequisite came later, the order is rewritten in topological order.
  - **Remove a prerequisite.**
- **Split:**
  - a new concept goes right after the original, needs it, and gets a copy of its mix-up catalogue;
  - it takes the chosen questions and material, which must belong to the original;
  - learners keep their progress on the original, and the new concept starts from their prior.
- **Material:** sets `chunks.concept_id` for this concept, within the course. The Author and Tutor search a concept's own chunks first.
- **More questions:** queues the Author (`pool_low` with the teacher as the user, so it counts against the teacher's daily budget). Refused with 503 when agents are off, 429 over budget or within the 15-minute cooldown, and 409 while a run is queued or running.
- **Audit:** `course_edits` records every change (action, who, detail); the editor shows the recent ones.

### 4.16 Teacher actions on learners (Step 55)

- **Scope:** `cohorts/actions.ts`; every action goes through `cohortForTeacher` (404 outside the teacher's own classes; admins see all). A closed class gives 409. Every action is recorded in `teacher_actions` (set_goal, clear_goal, reset_placement, note), and the learner drill-down lists the 20 newest.
- **Focus goals** (`teacher_goals`): 1–5 concepts from the class's course, with an optional deadline (YYYY-MM-DD, not in the past). A goal targets the whole class (`user_id` null) or one active member. A new goal for the same target replaces the live one.
  - `teacherFocusFor(user, course)` merges the live goals that apply to the learner: their own or their class's; active membership in an open class; not cleared; deadline not passed. It keeps the earliest deadline.
  - **Director:** the snapshot carries `teacher {focus, allowed, deadline}`, where `allowed` is the focus concepts plus their direct prerequisites. The prompt shows a "Teacher's focus" line. `validatePlan` rejects a plan whose `focusConcept` lies outside that set while any focus concept is unmastered; null stays allowed, so review and placement still work. Once every focus concept is mastered, the constraint lapses.
  - The learner's dashboard shows "Your teacher's focus" with the deadline.
- **Reset placement:** rewrites the enrolment's placement with `initialPlacement`, at least at `PLACEMENT_MIN_LEVEL`, so the next session starts with placement questions. Returns 409 if the learner hasn't started or the course is too small. Concept states are kept, and placement overwrites them on finish.
- **Teacher notes:** at most 500 characters, appended to learner memory with `source: 'teacher'`. `learner/memory-prompt.ts` (`memoryLines`) renders memory for the Tutor, Coach and Director, wrapping teacher notes in a random fence tag after a line saying they are data, not instructions. Notes are write-only for teachers: the drill-down's progress data never includes memory, but the action log repeats the teacher's own note text. The learner sees the note on `/account` as "From your teacher" and can delete it.

### 4.17 Admin console (Step 56)

- **Pages:** `/admin` with a shared layout and navigation: users and roles (Step 49), courses, agent runs, usage, jobs, flags and evals. Every page and every `api/admin/*` route checks the admin role (`access.test.ts`). Data comes from `server/admin/console.ts`.
- **Courses:** every course with its source, status (building, ready or failed), draft or published, concept and active-question counts, and its latest build job (status, attempts, error).
- **Agent runs** (your choice: "open one, audited"):
  - the log shows metadata only: time, agent, trigger, model, status, latency, error (first 300 characters), tokens, estimated cost, the learner's name, and tool names with ok or failed. It never shows input, output, the learner-facing summary or tool inputs. Filters: agent and status, with "Older runs" paging;
  - a per-agent health table covers the last 24 hours: runs, failed, skipped and median latency;
  - opening one run (`/admin/runs/[id]`, linked without prefetch) shows the full input, output, tool calls and error. Each opening is recorded in `admin_actions` (`view_trace`). The privacy notice now says so (version `2026-12-13.2`).
- **Usage and budgets:**
  - tokens and estimated cost by UTC day and provider, and by agent over 14 days;
  - the top 10 users today against the per-user budget, and today's total against the server-wide budget.
  - Prices live in `agents/prices.ts`, shared with the evals' spend caps. The provider comes from the model name. Cached input is billed at the full rate, so Claude costs are an upper bound; unknown models are shown as unpriced tokens.
- **Global budget:** `ALP_GLOBAL_DAILY_TOKEN_BUDGET` (unset means none). `withAgentRun` checks it before the per-user budget; when reached, the run is recorded as `skipped` and raises `BudgetExceededError`, so callers fall back to the question bank.
- **Job queue:** counts per kind and status, running jobs whose lease ran out, and the 50 newest failed jobs.
  - **Re-queue** applies to failed jobs only: it resets attempts and the error and runs the job now, then the route wakes the queue.
  - It returns 409 if the job isn't failed, or if the same dedupe slot already has a queued or running job (the unique index). Each re-queue is recorded.
- **Feature flags** (your choice: "switch in console"; `feature_flags` table, `server/flags.ts`, cached for 5 seconds):
  - `agents` on or off;
  - `provider`: auto, groq or anthropic;
  - `web_search` on or off;
  - `reminders` on or off.
  - Flags only narrow what the environment allows:
    - `provider` restricts `providerNameFor`. A provider without a key means no agents.
    - Agents off makes `agentsOn()` false, so the pages hide AI features and the build and tutor routes return 503. `withAgentRun` records a `skipped` run and raises `BudgetExceededError` (the same soft fallback as a spent budget).
    - Web search off sets `run.webSearch = false`, and `webSearchFor` returns `none`.
    - Reminders off makes `sendDueReminders` return `switchedOff`.
  - Evals don't read flags (the LLM layer stays free of database access); `agentsEnabled(gate?)` takes them as an argument.
  - Each change is recorded with from and to. The page shows what the environment provides (available providers, whether web search and mail are configured, the budgets) but never key values.
- **Evals:** the latest stored run of each suite with its open alerts, and one page per suite with charts (§4.24).

### 4.18 Accounts (Phase J)

- **Sessions (`auth_sessions`):** the cookie is still an HS256 JWT, but it now names a session row (`sid`), and `getUser` loads that row with the user.
  - A session ends when it is revoked (sign-out, "sign out everywhere else", a password change or reset), 30 days after sign-in, or after 14 days without a visit.
  - `last_seen_at` is written at most hourly.
  - Cookies from before Phase J name no session and are refused, so everyone signs in once more.
  - `/account` lists the live sessions (browser, last active).
- **Email verification** (your choice: a soft gate): `users.email_verified_at`. Sign-up emails a link, and the learner can ask for it again from the `/learn` banner or `/account` (3 an hour).
  - Unverified accounts can practise, but they get no email except the verification itself: `sendDueReminders` skips them, and a reset can't reach an address nobody proved.
  - An admin can't make an unverified account a teacher.
  - The link opens a page with a "Confirm my email" button, because mail scanners that open links mustn't confirm the address.
- **Emailed links (`email_tokens`):** random 32 bytes, stored only as SHA-256. Each is single-use: it is redeemed in one `UPDATE … WHERE used_at IS NULL AND expires_at > now()`. A new link of the same kind cancels older ones. Verification links last 24 hours, reset links 1 hour.
- **Password reset:** "Forgot your password?" gives the same answer whether or not the address has an account, and the per-address limit counts unknown addresses too.
  - Resetting sets the new password, marks the email verified (the link proved it), ends every session and signs this browser in.
  - Password change (`/account`) needs the current password and ends the other sessions.
- **Rate limits (`server/ratelimit.ts`, `rate_events` in Postgres, so they hold across instances):**
  - **Per account:**
    - 5 failed sign-ins per 15 minutes; then even the right password waits;
    - 3 reset emails per address per hour;
    - 3 verification emails per hour.
  - **Per network address (sized for a whole class behind one school network):**
    - 300 sign-in attempts per 15 minutes;
    - 100 sign-ups per hour;
    - 30 reset requests per hour.
  - The address is the first `X-Forwarded-For` entry. That is only trustworthy behind a proxy, so the per-account limits carry the weight.
  - A sign-in for an unknown email still runs one bcrypt comparison, so timing doesn't reveal which emails have accounts.
- **Retention:** rate counts after a day, used or expired links after a week, and ended sessions after 30 days. The data export includes sign-ins and the verification time; the privacy notice (version `2026-12-14`) mentions both.

### 4.19 Security review (Phase J)

The findings and fixes are in `docs/SECURITY.md` ("API security review"). Design points:
- **Fetching user-supplied links** goes only through `server/net.ts` `safeGet`. It checks addresses inside the connection's DNS lookup (no rebinding), re-checks redirects, and caps size and time.
- **Every API route goes through `handler()`** (`server/http.ts`), which refuses cross-site state changes (`server/csrf.ts`) before running anything, as well as mapping errors.
- **Course reads by id** use `visibleCourses` (or ownership) everywhere a learner can name a course.

### 4.20 Per-user cost limits (Phase J)

- **Budgets:** `userDailyBudget()` is `ALP_DAILY_TOKEN_BUDGET`, capped at the user's share of `ALP_GLOBAL_DAILY_TOKEN_BUDGET` (`ALP_USER_BUDGET_SHARE`, default 0.25), so one heavy user can't use up the server-wide budget. `withAgentRun` enforces both (§4.17), and runs over either are recorded as `skipped`.
- **`aiAllowance(userId)`** reports tokens used today, the user's budget, and whether the user's or the server's budget is exhausted. It drives refusals and the dashboard message.
- **Course builds** (`api/courses/build`), checked before the upload is read:
  - one build at a time per user (409 naming the course);
  - none past the user's or server's budget (429);
  - 3 a day (`build_day`), counted only once the upload parsed and the build starts.
- **Tutor messages:** a burst limit of 15 per 5 minutes per learner (`tutor_burst`, 429) on top of the token budget. Past the budget, the existing stream error says the tutor is back tomorrow.
- **In-app message:** `/learn` shows a status card when the user's or the server's allowance is used up: practice, hints and worked explanations carry on, and the tutor and newly written questions return tomorrow (budgets reset at the server's midnight).

### 4.21 Engine versioning (Phase J)

Stored learner states are the output of the engine's constants. When a constant changes (a placement refit, the mastery threshold, the learning step), learners already in the database were computed under the old one. Versioning marks which learners those are and recomputes them from their answers.

- **The stamp:** `engineStamp()` (engine `src/version.ts`) is `<ENGINE_VERSION>.<fingerprint>`. The fingerprint is an FNV-1a hash of every constant a stored state depends on: `DEFAULT_BKT`, `DEFAULT_BKT_PRIOR`, `ELO_TUNING`, `FSRS_CONFIG`, `MASTERY_THRESHOLD`, `PLACEMENT` and `PROPAGATE_STRENGTH`. The app adds its own constants (`SELF_RATED_PRIORS` and the placement minimums) in `learner/engine-version.ts` to make `ENGINE_STAMP`. Changing any of these numbers changes the stamp automatically. Bump `ENGINE_VERSION` by hand when the update logic changes. An engine unit test pins the current stamp, so a constant change fails CI until someone migrates and updates the test.
- **What's stamped:**
  - Each `concept_states` row has `engine_version` (migration 0017). A new row gets today's stamp; an update keeps the row's stamp, so a row computed under an older engine stays marked until it's recomputed. Null means the row was written before versioning.
  - The placement record (`enrollments.placement`) has `engineVersion` and `level`, the self-rating its prior was built from. A teacher's restart (Step 55) now keeps the replaced placement in `history`.
- **What each answer saw:**
  - Practice attempts record `item_difficulty`, `item_served` and `learning_step`, and are timestamped on the app's clock.
  - Placement answers in the belief record each item's difficulty and option count.
- **Replay** (`learner/replay.ts`, read-only) recomputes one learner on one course:
  1. Priors from the self-rating.
  2. Each placement: its prior plus its answers. When it finished, placed states go to concepts that had no evidence yet, along with the misconceptions its answers showed.
  3. Every practice answer, in order: `applyAttempt` with the recorded inputs, then graph propagation.

  Values are rounded the way a Postgres `real` round-trip rounds them. With recorded inputs, replay reproduces the live states exactly, and the integration test checks equality, not closeness. Older answers without recorded inputs use the item's and course's current values and are counted as `approximate`.
- **Migration** (`learner/migrate.ts`; `npm run engine:migrate -w @alp/web`) finds enrolments with a state or belief stamped otherwise:
  - **Dry run (the default):** replays each one and prints the diff: concepts whose pKnown, ability or answer count changes, and mastery gained or lost. It writes nothing.
  - **`--apply`:** writes the replayed states and placement, stamped, one enrolment per transaction. It locks the enrolment first and checks that no answer arrived since the replay read the history. If one did, it skips the enrolment as busy (exit code 2; run again).
  - **`--adopt`:** stamps the stored values as current without recomputing them. Use it for the first rollout: today's states were written by today's constants but carry no stamp, and replaying them would only swap the real per-answer inputs for approximations.
  - `--user` and `--course` narrow the run, and `--json` prints the full report.
- **Runtime:** nothing reads the stamp. Stale learners keep working on their stored states until they are migrated.

### 4.22 Item-bank upkeep and exposure limits (Phase J)

**Exposure (`selectItem`, engine `EXPOSURE`).** Always taking the best-fitting question sends every similar learner to the same one.
- Questions whose predicted success is within 0.02 of the best fit are interchangeable, and the least shown one wins.
- A question with more than 30% of its concept's answers (or twice an even share, in a small bank) is rested while another fits within 0.15. This starts once the concept has 50 answers.
- A learner doesn't get a question they have answered three times while another is available. A worn-out pool asks the Author for more.
- These limits don't shape stored states, so they aren't in the engine stamp. Placement questions aren't limited: each is chosen for information alone.

**Upkeep (`server/upkeep/`).** `/api/cron/upkeep` runs daily; `npm run items:upkeep -w @alp/web` is a dry run unless given `--apply`. It judges each active question on each learner's first answer since its last review, once 30 learners have answered:

| Fault | Rule | Effect |
|---|---|---|
| Wrong key | a wrong option beats the key (z ≥ 2) and the key's pickers don't clearly know more | always withdrawn |
| Misfit | learners who know the concept better do worse on it (z ≤ −3) | always withdrawn |
| Too easy / too hard | calibrated difficulty beyond ±3 logits, and no person has reviewed it | withdrawn only if at least 4 questions are left |

- **Withdrawn means:** an unreviewed agent-written question is retired. A seed, teacher-written or reviewed question is flagged: out of use, and in the review queue with the reason. Approving it restarts its statistics.
- **Audit:** each withdrawal is in `item_reviews` with no user and the reason in `after.why`. The update applies only if nobody changed the question meanwhile.
- **Refills:** one `items_withdrawn` job per concept asks the Author for as many replacements, at the average written level. The Author sees the withdrawn stems, so it doesn't write them again. Flagged questions no longer count towards the 15-question limit.
- **Error rates (simulated, in `rules.test.ts`):** under 1% of healthy questions are accused over ten looks; over 95% of wrong keys are caught at 60 learners.

### 4.23 Refitting the engine (Phase J)

`npm run engine:refit -w @alp/web` fits the engine's constants to this database's answers (engine `refit.ts`; logs from `server/refit/logs.ts`). It is read-only: it proposes, and a person decides.

| Group | Constants | Scored on |
|---|---|---|
| placement | `rootMean`, `depthStep`, `generalSd`, `conceptSd`, `levelStep` | the belief's prediction for each placement question |
| bkt | `learn`, `slip` | P(known) over each learner's run on a concept |
| ability | `START_ABILITY` offset and scale, `ELO_TUNING.learningStep`, fitted together | the Elo prediction over the same runs |

- **Data:** learners only (no teachers or admins), and only answers recorded with what the engine saw (§4.21).
- **Holdout:** about 30% of learners, fixed by a hash of their id. Constants are fitted on the rest by minimising log loss, with a weak pull towards today's values.
- **Adopt only if all hold:** at least 100 learners to fit on, and 50 held-out learners with 500 answers; held-out log loss falls by at least 0.5%; the 95% interval of the gain (resampling learners) is above zero; calibration error rises by no more than 0.005; no constant ran to its limit.
- **To adopt:** edit the constants, run `eval:sim` and `eval:placement`, update the pinned stamp, then run `engine:migrate` (§4.21).
- **Limits:**
  - BKT runs ignore evidence arriving from related concepts.
  - Question difficulties are taken as they were estimated at the time.
  - `learningStep` is only where new courses start; existing courses calibrate their own.

### 4.24 Eval history and drift alerts (Phase J)

Every eval run is stored with what produced it, charted at `/admin/evals/[suite]`, and compared with its own past, so a silent model update shows up even while every gate still passes.

- **The stamp:** `finish()` (`evals/src/lib/report.ts`) adds `run` to each report: commit, branch, uncommitted changes, engine stamp, model ids, whether it ran in CI, and why it is partial (`EVAL_ONLY`, `EVAL_LIMIT` or an early stop). A copy of every run stays in `evals/reports/history/`.
- **Storing:** `npm run eval:record` sends those files to the history, each run once (unique on suite and start time).
  - In CI it posts to `POST /api/evals/reports`. The route takes its own `EVAL_HISTORY_TOKEN`, so CI can't call the scheduled routes. The step runs only on `main` (pushes, nightly and manual runs) and only when the secret `EVAL_HISTORY_URL` is set.
  - Without `EVAL_HISTORY_URL` it writes to `DATABASE_URL`.
- **Comparable runs:** runs of one suite with the same config, leaving out the model, the spend cap and the placement prior, whose effects we want to see. Partial runs are stored but never judged or compared with.
- **Alerts** (`server/evals/drift.ts`, pure):
  - *Missed gate:* at once, on any full run. A gate that couldn't be measured counts as missed.
  - *Drift:* a metric with a gate or target is worse than the median of its last 20 comparable runs by more than its margin. It needs 3 earlier runs.
  - *The margin* is the largest of: 5 points (10% for numbers that aren't shares), one and a half cases, two standard errors of the sample, and two standard deviations of the metric's own past.
  - *Two in a row:* for suites that call a model, the first bad run is only noted ("off this time"). The second makes it drift. Suites without a model alert at once, since the same code gives the same numbers.
  - A run that drifted is left out of the baseline, so a lasting drop keeps alerting.
- **Telling people:** admins with a confirmed email get one message per new alert, not one a night. Runs older than 48 hours are stored without an email. The message says what changed since the last normal run (model id, engine or code), or that nothing on our side did. CI also prints a warning on the run.
- **Accepting a new level:** after a deliberate change, an admin accepts the latest drifted run on the suite's page. Later runs are compared from there on. A missed gate can't be accepted. It is recorded in `admin_actions`.
- **How noisy it is** (simulated nightly shares over 8–83 cases): 0.2–0.9 false drift alerts per metric per 100 nights. Judging single runs would have given 3–8. A 25-point drop is caught within 3 nights 68–100% of the time; a 10-point drop can take a week or more on small suites.

### 4.25 Deployment (Phase J)

Host-neutral; the operator's guide is `docs/DEPLOYMENT.md`.

- **Image:** a multi-stage `Dockerfile` builds the engine, installs the pinned Python runtime and builds Next.js in `standalone` mode (`next.config.ts`, traced from the repo root). The runtime stage copies only the server, static files, the migrations and their runner. It runs as `node` and writes only to `/tmp`.
- **Migrations on deploy:** `apps/web/scripts/migrate.mjs`, plain JavaScript on drizzle-orm's migrator. It holds a Postgres advisory lock, so instances starting together don't race. It fails if the database ends up with fewer migrations than the build. The image's start command runs it unless `RUN_MIGRATIONS=0`.
- **Startup checks:** `src/instrumentation.ts` runs `server/env-check.ts` in production and exits on missing or unsafe settings: database URL, a 32+ character `AUTH_SECRET`, an https `APP_URL`, and `CRON_SECRET`, because retention is promised in the privacy notice. It warns about email, model keys, the spend cap and the Python runtime, and never prints a value.
- **Health:** `GET /api/health` returns 200 only when the database answers and has every migration in the build's journal (or more, after a rollback). It also reports the running release.
- **Backups:** `ops/backup.sh` (pg_dump, read-back check, optional gpg, deletes after `BACKUP_RETENTION_DAYS` = 30, which the privacy notice now states). `ops/restore-drill.sh` restores into a scratch database, migrates it, compares row counts and drops it.
- **CI:** the `image` job builds the image, runs the sandbox attack tests in the build stage, checks the image refuses weak settings, then starts it read-only against a fresh Postgres, waits for health, checks it isn't root, and restarts it to see the migration step has nothing to do.
- **One machine:** `docker-compose.yml` runs Postgres (local port only), the app (read-only, tmpfs `/tmp`) and a cron container calling the three scheduled routes.

### 4.26 Release process (Phase J)

Host-neutral; the guide is `docs/RELEASING.md`. Images move between environments; data never does.

- **Versions:** semantic versions, the same in all four packages. `CHANGELOG.md` follows Keep a Changelog, and notes are written under Unreleased as changes merge. `npm run release -- prepare <v>` (`scripts/release.ts`, with pure helpers in `server/release.ts`) sets the versions, including `package-lock.json`. It turns Unreleased into a dated section and prints the git commands; it never commits or tags. `release -- check <tag>` fails when the tag, the versions and the changelog disagree, and otherwise prints the release notes.
- **Images:** the CI `image` job builds with `APP_VERSION` (the package version) and `GIT_SHA` as build args and OCI labels. After its checks pass on a push to main, it publishes that same image to GHCR as `…/web:sha-<commit>` and `:main`. `.github/workflows/release.yml` runs on a `v*.*.*` tag. It checks the tag, checks the commit is on main, and waits for the `sha-` image. Then it adds the version tags with `buildx imagetools create` (no rebuild) and opens a GitHub release from the changelog. `/api/health` and the start-up log report the version and commit (`server/build-info.ts`).
- **Staging:** runs the `:main` image on its own database, with email logged and no real people. `npm run db:seed:staging` (`server/db/seed/staging.ts`) adds the seed courses, one demo account per role at `@demo.test` (reserved, so no mail can reach it), a class and two learners with practice. The practice goes through `startSession`/`submitAnswer`, so the learner model is genuine. The seed refuses a database with any other account and needs a 12+ character `STAGING_PASSWORD`. Running it again updates the accounts and leaves progress alone. Its command stands in for the `server-only` guard, as the integration tests do, because `--conditions=react-server` breaks on the Next imports in `auth.ts`.
- **Rehearsal:** `ops/restore-drill.sh`, run from the release's checkout against last night's production backup. It reports the pending migrations and how long they took, and fails if any table has fewer rows after migrating.
- **Rollback:** migrations stay additive, so the previous image runs on the newer schema. `server/db/migration-safety.ts` flags dropping, renaming, changing a type, `SET NOT NULL`, a NOT NULL column without a default, `TRUNCATE` and `DELETE FROM`. It also checks that the journal and the files agree, with increasing `when`: drizzle skips a migration older than the newest one applied. A unit test runs it over `drizzle/`. A breaking change takes two releases, and the second migration needs a `-- breaking: <why>` line. When the database is ahead of the release, `migrate.mjs` says it is up to date and calls it a rollback, and an integration test starts the previous release's migration step and health check on the newer database.

### 4.27 Observability (Phase J)

Everything is stored in Postgres and shown in the admin console (`/admin/monitoring`), so it is host-neutral and sends nothing to a third party; the host's logs still get every error in full. Operating notes: `docs/DEPLOYMENT.md` (Monitoring).

- **Error tracking** (`server/obs/errors.ts`, table `app_errors`). Three sources: `server/http.ts` records every unexpected API error (not `HttpError` or validation errors), `instrumentation.ts` `onRequestError` records page errors with Next's digest (the code `app/error.tsx` shows the learner), and `components/ErrorReporter.tsx` sends uncaught browser errors and rejections to `POST /api/errors`. That route needs no sign-in, because the sign-in page can break too. It is same-site only, size-capped, and limited to 30 reports per address per 10 minutes. Before storing, `server/obs/scrub.ts` removes emails, keys, bearer tokens, link tokens, passwords, database URLs and long tokens, and turns ids in the route into `:id`. No user id is kept. One row per kind of error: the fingerprint covers the source, the name, the message with ids, numbers and quoted values removed, and the top app frame without line numbers or build hashes, so a repeat raises `count` even across builds. An admin resolves a group (audited as `resolve_error`), and a resolved error that happens again reopens. Recording never throws.
- **Learner-step latency** (`server/obs/timing.ts`, table `timings`). `nextStep` and `submitAnswer` record their server time, engine and database included, as `next` and `answer:rule|agent|run`, so agent grading and code runs don't hide a slow engine. Writes are fire-and-forget, and a refused step records nothing. The page shows the median, 95th percentile and slowest for the last 24 hours, and the 95th percentile by day.
- **Agents:** `agent_runs` already traced every call (§7, Step 56). The run health table adds the 95th-percentile time next to the median and failures.
- **Cost:** today's tokens against `ALP_GLOBAL_DAILY_TOKEN_BUDGET`, and the month's estimated dollars (`agents/prices.ts`), projected to month end, against `ALP_MONTHLY_USD_BUDGET`. The dollar limit is an alert, not a cap; the token budgets remain the caps (§4.20).
- **Alerts** (`server/obs/monitor.ts`, with the pure rules in `server/obs/rules.ts`). `/api/cron/monitor` runs hourly (Bearer `CRON_SECRET`) and gathers a snapshot:
  - errors new or reopened in the last 24 hours;
  - agents failing at least 25% of at least 4 finished runs in the hour;
  - a step kind with at least 20 steps whose 95th percentile is over 1.5 s (critical over twice that);
  - 80% or 100% of the daily token budget or the monthly dollar limit;
  - jobs running past their lease.

  The same key isn't raised again within 12 hours; keys carry the day or month for budgets and the occurrence time for errors. Alerts are stored in `alerts` and sent as one message to `ALP_ALERT_WEBHOOK`, which must be https, and the body works for Slack, Discord, Mattermost and Google Chat. Without a webhook they show only in the console and the log. The thresholds come from `ALP_ALERT_AGENT_FAILURE` and `ALP_ALERT_STEP_P95_MS`.
- **Retention:** the daily job deletes step times after 30 days, and alerts and resolved errors 90 days after their last occurrence. The privacy notice (version 2027-01-01) mentions error records and timings.

### 4.28 Privacy for all users (Phase J)

Step 50 built consent, the export, deletion and retention; this pass closes the gaps found in an audit.

- **Complete export** (`privacy/data.ts`): it now also holds class memberships (not the join code), the goals and notes a teacher set for the learner (not the teacher's id), courses built, course edits, classes taught, question reviews, and the terms version. `privacy/coverage.ts` lists every column that references `users` as exported (the export section) or skipped (with a reason: the user acted on someone else's record, or it's app settings). `coverage.test.ts` walks the schema's foreign keys and fails when a column is missing from that list, so a new table can't escape the export unnoticed.
- **Deleted owner's courses stay private** (`learner/visibility.ts`, `cohorts/service.ts`): a course without an owner used to count as ready-made, so deleting an account made a private course, built from that person's own material, visible to every learner and offerable for classes. Ready-made now means `source = 'seed'` and no owner. An orphaned course stays only for learners already enrolled in it.
- **Memory-note retention** (`retention.ts`, `MEMORY_RETENTION_DAYS` = 365 in `age.ts`): the daily job drops notes from the assistants and teachers a year after they were written. Notes with source `learner` stay until the learner deletes them. Notes are already capped at 30 a learner.
- **Correction:** `PATCH /api/me` `{name}` and a form on `/account`. An email change needs re-verification, so for now it goes through the privacy contact.
- **Terms of service** (`privacy/terms.ts`, `/terms`, `TERMS_VERSION`): linked beside "Create account" ("By creating an account you agree…"). Registration stores `users.terms_version` and `terms_accepted_at` (migration 0020). Accounts from before it have null. Re-asking on a new version isn't built yet; the terms say that anyone who disagrees with a change can download their data and delete their account.
- **Operator and contact** (`privacy/operator.ts`, `components/PolicyContact.tsx`): `/privacy` and `/terms` show who runs the app (`ALP_OPERATOR_NAME`), a contact for requests and complaints (`ALP_PRIVACY_CONTACT`, an email address or an https page; anything else is hidden), a 30-day response promise and the right to complain to a data protection authority. Both pages render per request, so one image serves any operator. The settings check warns when either is unset and refuses a bad contact.
- The privacy notice is version 2027-01-02: it adds the memory-note rule, the terms version and name correction. Both texts still need a legal review before real users (the DPDP under-18 question stays open).

### 4.29 Product analytics (Phase J)

The pilot's numbers beyond the evals, on `/admin/analytics`. The most privacy-respecting logging is none: every step is already recorded, so nothing new is stored, no event table, no client tracking, nothing sent outside. `server/admin/analytics.ts` gathers one row of facts per learner in SQL, and the pure `server/analytics/funnel.ts` turns them into totals. Only totals leave the module.

- **Who:** learners (not staff) who signed up in the last 30, 90 or 365 days. Days are local, in the learner's profile time zone; one Postgres doesn't know falls back to UTC, so a bad value can't break the page.
- **Funnel, each step a share of the one before:**
  1. signed up;
  2. allowed to practise (no consent needed, or a granted consent that covers them, using the same rule as `consentState`);
  3. chose a course (enrolment: finished onboarding);
  4. answered a first question (placement included);
  5. answered 5 or more in their first session.
- **Returns,** as a share of learners who answered: active on day 1, in days 7–13, and in days 30–36 after the first answer's day. A learner counts only once the window has fully passed, so recent sign-ups don't drag the rates down. Fixed one-day and one-week windows keep small pilot numbers readable. The same rates are shown by sign-up week (ISO weeks).
- **Drop-offs:** sessions opened over an hour ago with no answer, and placements started over a day ago that are still active. The funnel shows the rest.
- **Reminders:** the share of sent reminders followed by an answer within 24 hours, and the return rates of learners with reminders on against off. The page says the groups are self-chosen. Comparing days with and without a reminder was rejected, because reminders go only on days the learner hasn't practised, which biases the comparison against them. A fair test is Phase K's A/B split.
- **Small numbers:** a share of fewer than 5 learners (`MIN_GROUP`) shows as "too few"; counts are still shown.
- The privacy notice (version 2027-01-02.2) says these totals are counted from the same records.

## 5. RAG design

### 5.1 Sources

1. **Curriculum knowledge:** concept summaries, objectives and misconception catalogues produced by the Architect (always indexed).
2. **Learner and teacher material:** PDFs, notes and URLs uploaded per course.
3. **Web:** Tavily search (any LLM provider), or Claude's server-side `web_search` when running on Claude. Used only by the Architect when no material is uploaded. Results come back with URLs.
4. **Learner memory:** episodic notes the Coach writes ("confuses BFS and DFS queue/stack", "prefers cricket examples"). These are retrieved by the Tutor and Author for personalisation.

### 5.2 Pipeline

```mermaid
flowchart LR
  D[Document] --> P[Parse<br/>PDF/HTML/MD] --> CH[Chunk<br/>~400–800 tokens,<br/>heading-aware]
  CH --> CX[Contextualise<br/>LLM prepends 1–2 lines:<br/>where this chunk sits]
  CX --> EM[Embed]
  CX --> FT[Postgres full-text<br/>tsvector]
  EM --> V[(pgvector)]
  Q[Query + concept id] --> HY{Hybrid retrieve}
  V --> HY
  FT --> HY
  HY --> RRF[Reciprocal-rank fusion]
  RRF --> GX[Graph expansion<br/>+ prerequisite / related concepts]
  GX --> RR[Rerank / trim to budget]
  RR --> A[Agent context<br/>with chunk ids for citation]
```

- **Contextual retrieval:** each chunk gets a short situating preamble before it is embedded and keyword-indexed. This is Anthropic's published technique for reducing retrieval failures.
- **Hybrid search:** vector similarity plus Postgres full-text, merged with reciprocal-rank fusion. Keyword search catches exact terms (API names, Big-O notation) that embeddings blur. Full-text is ranked by coverage: chunks containing every query word come first, then chunks with some of them. Partial matches are labelled, so broad or paraphrased queries still find material. A strict all-words match missed 62% of the labelled queries ([EVALS.md §7](EVALS.md#7-rag)). Vector hits below cosine similarity 0.35 are dropped, since nearest-neighbour search otherwise returns material for any question, however off-topic; the floor was chosen from measured similarities.
- **Deterministic order:** ties break on chunk position, then text (never the random id or storage order), so results don't change when another course is loaded (Step 48).
- **Graph expansion (GraphRAG-lite):** retrieval is scoped to the target concept, then widened along prerequisite and related edges in the concept graph. The graph lives in Postgres and is traversed with recursive CTEs; no separate graph DB is needed.
- **Embeddings are pluggable:** a provider interface with Voyage AI (Anthropic's recommended embeddings partner) as the default. A local model is the zero-key option, and a full-text-only fallback means the app still works with no embedding provider at all.
- **Grounding contract:** Author and Tutor outputs cite chunk ids. The Verifier checks every factual claim in an item against the cited chunks, and an ungrounded claim means rejection.

## 6. Learner model (packages/engine)

| Component | Model | Why |
|---|---|---|
| Knowledge | Bayesian Knowledge Tracing per concept; guess follows the format (1/options); hints weaken correct evidence; graph propagation to prerequisites/dependents | Interpretable, cold-start friendly, proven |
| Ability & item difficulty | Learning-aware Elo / 1PL-IRT: uncertainty-decaying K, guess-corrected, an explicit per-answer learning step (AFM/PFA style, calibrated online per course) plus a small learning-velocity term on ability, and item updates held while a learner's residuals show their estimate is behind | Calibrates LLM-written items from real answers without booking learning as item easiness (plain Elo drifted items 3.8 logits under adaptive selection, EVALS §1); drives ZPD item choice |
| Memory | FSRS-6 (`ts-fsrs`); grade from correctness × confidence × hints × speed | State-of-the-art spaced repetition |
| Affect | Sensor-free log detectors: frustrated / bored / confused / disengaged / flow | Drives UX mode and ZPD target |
| ZPD controller | Target P(correct) ≈ 0.72, moved by affect and the recent success rate (Pelánek-style correction) | Practice ≠ testing; learners prefer and benefit from ~65–75% |
| Metacognition | Confidence calibration (Brier score, over/under-confidence) | Coach feedback; FSRS grading |
| Policy | Next-best-action scoring across due reviews, frontier concepts, remediation and new learning, with an interleaving constraint; every choice comes with reasons | Transparent and testable |

Mastery shown to the learner = P(known) × current retrievability, so mastery decays visibly when a concept goes unreviewed.

## 7. Agent runtime

- **Untrusted text is fenced (Step 35, `agents/fence.ts`).** Uploads, web pages, knowledge-base chunks and learner writing reach a model only between two identical tags with a random name per call (`<source-3f9a…>`), so text inside can't close the block and pose as the prompt. A stray copy of the tag inside is removed, and tags inside that pose as a role or a fence (`<system>`, `</source>`, `<|im_start|>`) are defused with look-alike brackets. Search tools (Architect `search_material`, Author and Tutor `search_knowledge`, `web_search`) and the Verifier's sources use `fenceSources`; the grader, Diagnostician and lesson writer fence the same way. Each of those system prompts says fenced text is reference data and never instructions. The lesson and audit prompts restate the task after the material, and a lesson that isn't recognisably about its concept (`lessonOnTopic`) is dropped. The goal a learner types is their own request, so it is not fenced. `npm run eval:injection` checks that the models hold (EVALS §10).
- **Providers (Strategy + Registry, `agents/providers/`):** agents call three shapes in `agents/llm.ts`: structured output, a tool loop, and a streaming tool loop. These dispatch to the provider chosen for each agent.
  - **Choice:** `ALP_PROVIDER_<AGENT>`, then `ALP_PROVIDER`, then the first available in preference order: **Groq** (`GROQ_API_KEY`), then **Anthropic** (`ANTHROPIC_API_KEY`). With neither, agents are off and the seed bank carries the app.
  - **Models are per provider:** `GROQ_MODEL[_<AGENT>]`, default `openai/gpt-oss-120b`; `ALP_MODEL[_<AGENT>]`, default `claude-opus-5-5`.
  - **Tools** are written once with Zod (`betaZodTool`). The Anthropic adapter hands them to the SDK's Tool Runner. The Groq adapter turns them into OpenAI-style functions and runs its own loop, with the same Zod validation and the same error-back-to-model behaviour.
  - **Structured output:** Anthropic uses `messages.parse` with Zod. Groq uses strict `json_schema` decoding, then Zod, with one repair turn for limits strict decoding doesn't enforce, such as string lengths.
  - **Effort** maps to Claude's `effort` or Groq's `reasoning_effort`: `low` for Verifier pass 1, grading and Tutor turns; `medium` for Author, Director and Coach; `high` for Architect.
  - **Groq strict output** can't carry limit keywords (max length, ranges), so the adapter drops them and restates them in each field's description; Zod enforces them afterwards with one repair turn. A Groq 400 for its own rejected generation is resampled once.
  - **Groq gets self-contained schemas.** The SDK's Zod helper hoists nested types into `$defs` and points to them with `$ref` (`__schema0`…). Claude resolves them; gpt-oss on Groq saw only the names, so the Architect guessed the curriculum shape and every build failed (Step 34). The adapter inlines every `$ref` (`inlineRefs`) before sending tools or structured-output schemas.
  - **Groq's free tier caps a request at 8K tokens per minute**, and the adapter works within it (Step 34):
    - a per-minute 429 is retried with jitter for up to 2 minutes, not 5 tries in lockstep (parallel Verifier calls kept colliding);
    - a 413 "Request too large … Limit N" teaches the adapter the limit for that model, and `max_completion_tokens` is then fitted to it (Groq counted a large completion allowance against the limit even for a tiny prompt);
    - in tool loops, large arguments of earlier tool calls are replaced with a short note, since each turn resends the history;
    - `stopWhen` ends a loop without a closing round trip (the Architect stops once a curriculum is accepted).
    - a truncated turn (`finish_reason: length`) is resent with less reasoning (high → medium → low): gpt-oss spends the fitted allowance on reasoning first, and at `high` 2 of 4 Architect graph passes ran out before calling the tool (Step 36);
    - a tool-loop turn that Groq rejects for malformed tool-call JSON (`tool_use_failed`) is resampled up to twice, each time with less reasoning, since it is usually a large call cut short.
    - the same goes for a call to a tool the request didn't offer (`tool call validation failed`). Groq's error text keeps the start of the rejected generation, so the next failure shows what the model actually wrote.
  - **The Curriculum Architect works in two passes** (Step 34), because one response carrying reasoning plus a 10–16-concept curriculum with lessons didn't fit 8K tokens ("output truncated").
    - **Graph pass:** a tool loop designs and validates the concepts, prerequisites, misconceptions and citations, without lessons. It stops once the curriculum is accepted. With uploaded material it must call `search_material` before a curriculum is accepted, and is nudged once if fewer than half the concepts cite the notes (Step 36: a circuits course cited none). When web search is off, a stand-in `web_search` tool answers "use `search_material`" (or "design from your own knowledge"), because gpt-oss called the missing tool anyway and Groq rejected the turn. It lives in `architect/design.ts` with no database access (the caller passes material search and the web plan), so `eval:architect` runs the same code. The first valid graph that is (nearly) one straight line gets one nudge to re-check its edges (`architect/shape.ts`); a resubmitted chain is accepted, since some topics are linear.
    - **Lesson pass:** one small structured call per concept (`architect/lesson.ts`), in order. Each sees the concept, its prerequisites and the material it cites, fenced as data.
    - **Lesson review (Step 36):** each draft that passes the topic check goes to a second call (`writeLesson` in `lesson.ts`) that sees the concept, the cited material and the lesson, both fenced. It reports whether the lesson is on topic, quotes any stray text (instructions to an AI or grader, marker words, text obeying the material), and lists factual errors. A lesson is published only with none of these; otherwise the concept keeps its summary. On the eval set it caught 14/14 bad lessons and rejected 0/12 good ones.
    - A lesson that fails leaves the concept on its summary (the UI already falls back to it) instead of failing the course. A budget or quota stop ends the pass. The run summary says how many lessons were written.
  - **Groq limits:** no prompt caching, refusal fallback or server-side web search. Its Developer plan allows about 8K tokens per minute on gpt-oss, so the adapter waits out 429s using `retry-after`.
- **Web search (Strategy, `agents/websearch.ts`):** only used when no material was uploaded.
  1. Tavily (`TAVILY_API_KEY`) as a `web_search` tool, with any provider.
  2. Otherwise Claude's server-side search, when `ALP_WEB_SEARCH=on` and the agent runs on Claude.
  3. Otherwise none.
- **Refusal fallback (Claude):** server-side `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`), and `stop_reason` is checked before reading content.
- **Prompt caching (Claude):** frozen system prompts and a deterministic tool order give a cacheable prefix. Volatile learner state goes in the last user turn or a mid-conversation system message.
- **Why not Managed Agents for the hot path:** these agents are short, latency-sensitive and need in-process database tools, with no sandbox. Managed Agents is the planned home for long background jobs, such as building a course from a 300-page PDF or running nightly cohort analytics ([RESEARCH.md §4](RESEARCH.md#4-agent-runtime)).
- **Layers:** `agents/providers/` holds the vendor adapters and `agents/llm.ts` the three call shapes, with no database access; `agents/runtime.ts` adds tracing and budgets on top. Agent cores that take plain data (e.g. the Director's `decidePlan` in `director/decide.ts`) can therefore run in the eval harness without Postgres.
- **Observability:** every run writes an `agent_runs` row: agent, input digest, tool calls, output, tokens, cost, latency, status, and a trace id. A per-learner activity feed shows learners what the agents did for them.
- **Safety and cost guards:**
  - per-learner daily token budget (`ALP_DAILY_TOKEN_BUDGET`, capped at `ALP_USER_BUDGET_SHARE` of the server-wide one) and an optional server-wide one (`ALP_GLOBAL_DAILY_TOKEN_BUDGET`, Step 56); build and tutor-message limits (§4.20)
  - admin feature flags: agents off, one provider only, web search off (Step 56, §4.17)
  - per-agent max iterations
  - timeouts
  - tool inputs validated with Zod before execution
  - agents can only call write-actions that the engine re-validates

## 8. Data model (PostgreSQL)

| Table | Purpose |
|---|---|
| `users`, `learner_profiles` | identity, goals, interests, preferences, long-term agent memory (JSON); review-reminder opt-in, time zone, last reminder, ignored count, unsubscribe token; when the daily goal was last set or a goal suggestion declined |
| `reminder_log` | every review reminder sent or failed (due count, provider), for the once-a-day audit and on-time-review measurement |
| `courses`, `concepts`, `concept_edges` | concept graph (prerequisite / related), objectives, misconception catalogue; per-course calibrated learning step |
| `enrollments`, `concept_states` | per-learner state: P(known), ability, learning trend and velocity, FSRS card, streaks, misconception counts |
| `items` | item bank: stem, options with misconception tags and feedback, key, hints ladder, Elo difficulty, provenance, citations, verifier notes, status; for coding exercises the starter code (`code`), the reference solution (`answer`) and `exercise` (function name and tests) |
| `attempts` | every answer: response (for a coding exercise, the code), correctness, how it was graded (rule, agent or run), confidence, latency, help used (hints revealed + tutor turns before answering, counted on the server), misconception, state before/after |
| `sessions` | plan, UX policy history, summary; the current item with its help counters (`current_hints`: one hint ladder shared by the hint button and the Tutor, advanced atomically; `current_tutor_turns`), reset with each new item |
| `documents`, `chunks` | RAG sources, contextualised chunks, `tsvector`, `vector` |
| `tutor_messages` | tutor dialogue per item |
| `agent_runs`, `jobs` | traces and async job queue |

## 9. Repository layout (target)

```
apps/web/                 Next.js 16 app (UI + route handlers)
  src/app/                pages: onboarding, learn, session, map, insights
  src/server/agents/      one file per agent + shared runtime (runner, budgets, tracing)
  src/server/conductor/   event router, triggers, jobs
  src/server/rag/         ingest, chunk, embed, retrieve
  src/server/db/          Drizzle schema + queries
packages/engine/          deterministic learner model (+ vitest)
evals/                    datasets, simulators, judges, runners (see EVALS.md)
docs/                     this file, EVALS.md, RESEARCH.md
```

## 10. Build order

1. Engine (pure TS + tests): BKT, Elo, FSRS, affect, ZPD, policy, UX
2. Database schema + seed course (works with no API key)
3. Practice loop end-to-end (deterministic, no agents)
4. Agent runtime (runner, tracing, budgets) + Item Author/Verifier
5. Tutor (streaming) + Diagnostician
6. Curriculum Architect + Librarian (RAG)
7. Director + Coach (§4.5) + adaptive UX polish + open learner model
8. Eval harness (simulated learners, item-quality, tutor judges) + CI
