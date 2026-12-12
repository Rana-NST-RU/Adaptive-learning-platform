# CONVENTIONS: how to work in this repo

These rules apply to every agent and contributor. File locations are in `PROJECT_MAP.md`, current state is in `HANDOFF.md`, and the work queue is in `TASKS.md`.

## 1. Code

- **TypeScript, strict.** Reuse existing helpers rather than adding near-copies. Make minimal, targeted changes, and don't restyle working code.
- **The engine (`packages/engine`) stays pure and deterministic:** no I/O, no clock reads except through parameters (`now`), no randomness. Every behaviour change gets a unit test. Rebuild (`npm run build -w @alp/engine`) before running evals.
- **Agents follow a core/wrapper split:**
  - the core takes plain data and has no database access, so the evals run the production core;
  - a thin wrapper loads from Postgres, calls the core inside `withAgentRun`, and stores the result.
  - Use `structured()` with a zod schema for structured output.
  - **Deterministic checks guard model output** (plan rules, leak guard, fact checks, confidence caps). Prefer fixing in code over adding prompt rules.
- **Untrusted text is data:** learner answers, uploads and web pages are fenced (random-name tags, as in the grader). Never pass them on as instructions.
- **Server code imports `'server-only'`.** Validate route input with zod via `handler`/`body` (`src/server/http.ts`). Authorise every resource id against the user, and use `HttpError` for 4xx responses.
- **Database:** change `db/schema.ts`, then `npm run db:generate -w @alp/web`, and commit the migration with its snapshot and journal. Never edit an applied migration.
- **Next.js 16** differs from older versions: check `apps/web/AGENTS.md` and `node_modules/next/dist/docs/` before using framework APIs.
- **Comments** explain why, not what. Keep the existing file-header style. Don't add boilerplate.
- **User-facing copy** uses British spelling ("practising"), speaks to the learner as "you", is honest and kind, and uses no internal jargon (BKT, Elo, logits).

## 2. Tests and evals

- Unit tests sit next to the code (`*.test.ts`). Integration tests are in `apps/web/test/integration/` and use a throwaway database and the fake Claude.
- **Tests never call real LLM APIs.** Integration workers strip any real credential.
- Run the smallest relevant suite first, and the full set (`npm run typecheck`, `npm test`, `npm run test:integration`) before finishing a step that changed code, plus `npm run test:e2e` when it changed a page or the learner flow.
- Don't rerun an unchanged failing test. When reporting a failure, quote the error, not the whole log.
- **Eval gates are regression floors** set below the worst of seeds 2026, 7 and 99, with targets shown beside them. Never lower a gate to pass, and report failures honestly.
- **LLM suites:**
  - Groq's free tier (`openai/gpt-oss-120b`, about 200K tokens/day, rolling 24 hours) is fine to use.
  - **Spending on the Anthropic API needs the user's OK.**
  - Use `EVAL_ONLY` to resume after a quota stop and `EVAL_MAX_USD` to cap spend.
  - Re-check judge–human agreement whenever a judge or its rubric changes.
- Hand-written fixtures must be internally consistent; for example, the Coach evidence is checked by `evidenceMismatches`.

## 3. Docs and records

After every step:
- update `docs/EVALS.md` for results and `docs/ARCHITECTURE.md` for design changes;
- add a Step entry to `Ranajeet.md`;
- tick the step in `TASKS.md`;
- rewrite `HANDOFF.md`'s state sections.

Update the relevant sections only; don't duplicate content between files.

## 4. Git

- Conventional commits: `feat(scope): …`, `fix(scope): …`, `docs: …`, `test(scope): …`, `chore: …`. Make one commit per logical piece, for example code, then docs.
- **Agents never run `git commit` or `git push`.** They give the user plain git commands (see `HANDOFF.md` for the exact format).
- Never commit secrets (`.env*`), `Ranajeet.md` or `HANDOFF.md`.

## 5. Working efficiently (token budget)

**Optimise for useful work per token. Never trade away correctness, security or test coverage to save tokens.**

**Context**
- Read `HANDOFF.md` first, then `PROJECT_MAP.md` to find files. Don't rediscover what they document.
- Search first (`grep`/`rg`/`find`), then open only the relevant section. Don't reread unchanged files or re-list directories.
- Don't ask the user for what the repo or the handoff already says.

**Tool calls**
- Batch independent commands into one call, and skip commands whose output overlaps.
- Filter large output (`head`, `tail`, `grep`). Never dump logs, datasets, dependency trees or full API responses.
- Don't repeatedly check git status, the environment or dependencies.

**Exploration order for a task**
1. `HANDOFF.md`
2. `PROJECT_MAP.md`
3. The entry point and implementation files involved
4. Their tests
5. Implement

There's no full audit for a localised change.

**Implementation:** reuse before writing, add no new dependency without a real need, no needless abstraction, comments or refactors.

**Testing:** the targeted suite first, the full suite before finishing. Reuse earlier results when nothing changed. Don't restart services needlessly.

**Communication**
- Don't narrate tool calls or restate the task. Report findings, decisions, blockers and results.
- Ask only when a missing decision blocks the work.
- End each task with:
  1. what was done;
  2. files changed;
  3. tests and evals run, with results;
  4. remaining issues;
  5. the git commands.

## 6. Subagents

- Delegate only independent, narrowly scoped work. Don't spawn agents for tasks cheaper to do directly.
- Give each one the file paths and context it needs, rather than "explore the repo".
- Never let two agents edit the same files.
- Every subagent returns exactly this report and nothing more (no investigation history):

```
TASK:
Files inspected:
Files modified:
Implementation:
Tests:
Issues:
```

## 7. Ending a session

Update `HANDOFF.md`:
- current status;
- files modified;
- decisions;
- tests and evals with results;
- known issues and blockers;
- the exact next step.

Update only what changed. The next agent should be able to continue without re-exploring.

## 8. Gotchas

- Evals read the engine from `dist`: rebuild after engine changes.
- Groq's 120b quota is a rolling 24-hour window shared by all suites. Run the smallest suites first, and use `EVAL_ONLY` to resume.
- Browser tests run against `next dev`: React runs the first load twice there, so a lesson card can vanish as the question replaces it; and `getByRole('button', { name: 'Next' })` also matches Next.js's dev-tools button, so use `exact: true` for short names. Never run `npx playwright test` directly: the config refuses unless `run.ts` set a throwaway database.
- The repo has no Prettier config or dependency, so bare `npx prettier` applies its defaults (double quotes, 80 columns). The house style is single quotes at about 160 columns: format only files you created, with `npx prettier --single-quote --print-width 160 --write <files>`, and don't reformat existing files.
- Coach eval fixtures (`evals/goldens/coach-sessions.jsonl`) carry per-answer rows that must match their totals. The eval refuses fixtures that don't (`evidenceMismatches`).
- Probe answers in placement never calibrate items and never update the learner model directly; the stored belief writes the states once at the end.
- Learners who rate themselves "Brand new" (level 1) skip placement, as do courses with fewer than 3 concepts.
- `next dev` reads process env over `.env` files: blank `GROQ_API_KEY=` and `ANTHROPIC_API_KEY=` to run without agents.
