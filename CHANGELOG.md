# Changelog

What changed in each release, for the people who run and use the platform. The layout follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [semantic versioning](https://semver.org/) as `docs/RELEASING.md` applies it to this app:

- **major:** a change that needs action from the people running it (a breaking schema change done in two releases, a removed setting, a new required service);
- **minor:** new features, new settings with safe defaults, additive migrations;
- **patch:** fixes only.

Write each change under `## [Unreleased]` as it is merged, in plain words, under `### Added`, `### Changed`, `### Fixed`, `### Removed` or `### Security`. Mention every migration, every new or changed setting, and anything the person deploying must do. `npm run release -- prepare <version>` turns the Unreleased notes into the release's section.

## [Unreleased]

The v2 rebuild: the first release meant for real learners. The engine and every agent were rebuilt from scratch; v1 is kept at the tag `legacy-v1`.

### Added

- **Learner model:** a deterministic engine (knowledge tracing, learning-aware Elo, FSRS spaced review, affect, zone of proximal development), its policy and adaptive UX, placement for newcomers, and an open learner model on the insights page. Engine versions are recorded with every answer so it can be replayed and refitted.
- **Agents:** course building from a goal and uploaded material (Curriculum Architect, Librarian), questions and lessons (Author, Verifier, lesson review), a streaming Tutor with an answer-leak guard, the Diagnostician, Director and Coach. Groq `gpt-oss-120b` is preferred, Claude is the fallback, with per-user and global daily budgets.
- **Practice:** multiple choice, true/false, short answers, code output and Python coding exercises run in a WebAssembly sandbox; hints, review reminders by email, and a weekly plan.
- **Teachers and admins:** classes and goals, teacher-made courses (draft until published), class progress, roles, audit logs and the eval pages.
- **Accounts and privacy:** email verification, password reset, session expiry and revocation, rate limits; parent consent for under-16s, data export, account deletion and retention rules; the privacy notice and the terms of service, with the operator's contact; learners can correct their name.
- **Deployment:** a production image that migrates the database on start and refuses unsafe settings, `/api/health`, backups with a restore drill, the deployment guide (`docs/DEPLOYMENT.md`), and versioned releases (`docs/RELEASING.md`).
- **Monitoring:** error tracking for the server and the browser, with repeats grouped and personal details removed; the server time of each learner step; agent times and failure rates; month-to-date spend against a limit; an hourly monitor that sends alerts to a webhook. It all lives in the app's own database and the admin console's Monitoring page.
- **Pilot analytics:** an admin Analytics page with the funnel from sign-up to coming back around days 1, 7 and 30, return rates by sign-up week, where learners stop, and how reminders do. Worked out from records already kept, totals only, nothing extra tracked.
- **Quality:** unit, integration and browser tests; simulated-learner, placement, guard and retrieval evals on every push; LLM evals nightly, with a history and drift alerts.

### Security

- A course whose owner deleted their account no longer becomes visible to every learner: it stays only for people already enrolled in it.
- A security review of every route (authorisation on each resource id, input checks, CSRF, uploads, outbound requests); findings and fixes are in `docs/SECURITY.md`.

### Migrations

- 21 migrations, all additive (0000–0020; 0019 adds the monitoring tables, 0020 the terms version on accounts). A new database gets them all on first start.
