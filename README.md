# Adaptive Learning Platform v2: agentic edition

An adaptive learning platform where a **deterministic learner model** tracks what each learner knows, remembers, and feels, and a **team of LLM agents** (Groq or Claude, whichever key you provide) builds curricula, writes and verifies questions, tutors Socratically, diagnoses misconceptions, and re-plans the session. Questions and the whole UX adapt to the learner's current state.

> 🚧 v2 is being rebuilt from scratch. The previous NestJS + Neo4j implementation is preserved at git tag `legacy-v1`.

## Docs

- [Architecture](docs/ARCHITECTURE.md): agent team, agent flows, RAG pipeline, learner model, data model
- [Evals](docs/EVALS.md): how we measure the engine, the agents, retrieval, and learning outcomes
- [Research & comparative study](docs/RESEARCH.md): options considered, decisions, sources
- [Project map](PROJECT_MAP.md): where everything is
- [Conventions](CONVENTIONS.md): coding, testing and agent-working rules
- [Tasks](TASKS.md): roadmap and open issues

## At a glance

| Layer | Choice |
|---|---|
| App | Next.js 16 (UI + route handlers), TypeScript |
| Learner model | `packages/engine`: graph-aware BKT, Elo/IRT, FSRS-6, affect detection, ZPD control, adaptive UX policy |
| Agents | Anthropic SDK Tool Runner: Director, Curriculum Architect, Diagnostician, Item Author, Item Verifier, Tutor, Coach, Librarian |
| Data | PostgreSQL (+ pgvector) via Drizzle |
| Evals | `evals/`: simulated-learner study, placement efficiency, guard goldens, LLM agent suites (Verifier, Director, Tutor, Coach, grader, diagnosis); CI in `.github/workflows` |

## Run locally

Requirements: Node ≥ 20.9, PostgreSQL 15+ with the `pgvector` extension available.

```bash
npm install
createdb alp_dev
cp .env.example apps/web/.env.local   # then set AUTH_SECRET (and GROQ_API_KEY or ANTHROPIC_API_KEY to enable agents)
npm run db:migrate -w @alp/web        # or: npm run db:push
npm run db:seed
npm run dev                           # http://localhost:3000
npm test                              # engine + web unit tests
npm run test:integration              # service tests on a throwaway Postgres database (created, migrated, seeded, dropped)
npm run test:e2e                      # browser tests (Playwright) on a throwaway database, no model keys; first run: npx playwright install chromium
npm run eval                          # free eval suites: simulated learners, placement, guard goldens, retrieval (needs Postgres; as in CI)
EVAL_MAX_USD=2 npm run eval:llm       # Verifier + Director + Tutor + Coach + grader + diagnosis evals (calls the configured LLM, capped per suite)
npm run agents:author -w @alp/web -- two-pointers 2   # run Item Author → Verifier for one concept (uses real tokens)
```

Without an LLM key the platform runs on the seeded item bank: the learner model and adaptive UX work fully, and agents switch on once a key is configured. Keys can live in `apps/web/.env.local` or the repo-root `.env`.

**LLM providers.** Set `GROQ_API_KEY`, `ANTHROPIC_API_KEY`, or both. Groq is preferred when both are set. Override with `ALP_PROVIDER=anthropic`, or per agent with `ALP_PROVIDER_TUTOR=anthropic` and similar. Optional services: `VOYAGE_API_KEY` adds semantic search; `TAVILY_API_KEY` lets the Architect search the web when no material is uploaded. See [ARCHITECTURE.md §7](docs/ARCHITECTURE.md#7-agent-runtime).

With agents enabled, learners can also **build a course from any goal** (optionally from their own PDFs, notes or a web page) at `/courses/new`: the Librarian indexes the material, the Curriculum Architect designs the concept graph, and the Item Author/Verifier write the first questions. Set `VOYAGE_API_KEY` to add semantic search to the hybrid retrieval.
