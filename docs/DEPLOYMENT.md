# Deployment

How to run the platform in production. The repo is host-neutral: one Docker image, one Postgres database with pgvector, three scheduled HTTP calls, and backups. The host isn't chosen yet. First learners are expected in India, so put the app and the database in the same region near them (Mumbai or Singapore).

## What runs where

| Part | What it is | Notes |
|---|---|---|
| App | The `Dockerfile` image: Next.js standalone server, the database migration runner, the pinned Python runtime for coding exercises | Must be **always on**. Agent jobs run for minutes inside the server process, and coding exercises start sandboxed processes, so serverless hosts don't fit. One instance with 2 GB RAM is enough to start with. |
| Database | Postgres 17 with the `vector` extension | Managed (with automatic backups) is easiest. Same region as the app. Plan for TLS (`?sslmode=require`) if the host's network isn't private. |
| Scheduled jobs | HTTP calls with `Authorization: Bearer $CRON_SECRET` | Use the host's cron feature, or the `cron` service in `docker-compose.yml`. |
| Email | Resend (`RESEND_API_KEY`, `MAIL_FROM`) | Without it, sign-up confirmations, password resets and parents' approvals are only logged. |
| Backups | The host's database backups, plus `ops/backup.sh` for an off-host copy | Kept 30 days (the privacy notice says so). |

## Settings

Copy `.env.example`. Never commit the result. Put secrets in the host's secret store, not in the image.

A production server checks its settings when it starts (`src/instrumentation.ts`, rules in `server/env-check.ts`).

**It refuses to start without:**
- `DATABASE_URL`
- `AUTH_SECRET`, at least 32 characters (`openssl rand -base64 48`)
- `APP_URL`, `https://` (plain `http://localhost` is allowed for local runs)
- `CRON_SECRET`, at least 24 characters. Without it, data retention, which the privacy notice promises, couldn't run.

**It warns about:**
- no email provider;
- no model key;
- no `ALP_GLOBAL_DAILY_TOKEN_BUDGET` cap on daily model spend while a key is set;
- a missing Python runtime;
- no `ALP_ALERT_WEBHOOK` (it refuses one that isn't `https://`);
- no `ALP_OPERATOR_NAME` or `ALP_PRIVACY_CONTACT`: the privacy notice and terms would not say who runs the app or how to reach them. It refuses a contact that isn't an email address or an `https://` page. **Set both before real users.**

Changing `AUTH_SECRET` signs everyone out. Rotating `CRON_SECRET` means updating the scheduler at the same time.

The image sets `NODE_ENV`, `PORT` (3000), `HOSTNAME` and `PYTHON_WASI_DIR`.

## Deploying

1. Create the database (Postgres 17, pgvector available) in the chosen region.
2. Build and run the image with the settings above.
   - The start command runs `node scripts/migrate.mjs`, then the server. The migration takes a Postgres advisory lock, so instances starting together don't race.
   - If the host has a separate release step, run the migration there and set `RUN_MIGRATIONS=0`.
3. Point the host's health check at `GET /api/health`. It returns 200 when the database answers and has every migration this build expects, and 503 otherwise.
4. Schedule the jobs below.
5. Load the seed courses once: `npm run db:seed -w @alp/web` from a checkout, with `DATABASE_URL` pointing at the new database. The image has no dev tools, by design.
6. Make yourself an admin: `npm run user:role -w @alp/web` (same way).
7. Run a restore drill (below) before the first real learner signs up.

One-off maintenance commands also run from a checkout against the production `DATABASE_URL`: `engine:migrate` after an engine constant changes (ARCHITECTURE §4.21), `engine:refit`, and `items:upkeep` dry runs.

### Scheduled jobs

| Route | When | What |
|---|---|---|
| `/api/cron/reminders` | every hour | Review reminder emails. Each learner's own time zone decides whether one is due. |
| `/api/cron/retention` | daily, 02:50 IST (21:20 UTC) | Deletes tutor chats over 180 days, the assistants' and teachers' memory notes over a year, unapproved under-16 accounts, old rate-limit rows and old monitoring data. **Required before real users.** |
| `/api/cron/upkeep` | daily, 03:10 IST (21:40 UTC) | Withdraws faulty questions and asks the Author for replacements. |
| `/api/cron/monitor` | every hour | Checks for new errors, failing agents, slow learner steps, budgets and stuck jobs, and sends alerts (Monitoring, below). |

### Monitoring

Everything is kept in the app's own database and shown under **Monitoring** in the admin console, so it works on any host and sends nothing to a third party (ARCHITECTURE §4.27).

- **Errors:** unexpected server errors (API routes and pages) and browser errors are grouped by kind, with emails, keys and tokens removed. Resolve one when it's fixed; if it happens again it reopens.
- **Learner steps:** the server time to choose a question and to take an answer, with the median and the 95th percentile. Agent times and failures are under **Agent runs**, and tokens and cost under **Usage**.
- **Alerts:** the hourly monitor raises new or returning errors, an agent failing 25% or more of its runs in an hour, learner steps slower than 1.5 s at the 95th percentile, 80% and 100% of the daily token budget and of `ALP_MONTHLY_USD_BUDGET`, and stuck jobs. The same alert is not repeated within 12 hours.
  - To get them as messages, set `ALP_ALERT_WEBHOOK` to an incoming-webhook URL (Slack, Discord, Mattermost or Google Chat).
  - Thresholds: `ALP_ALERT_AGENT_FAILURE` and `ALP_ALERT_STEP_P95_MS`.
- **Kept:** step times for 30 days; alerts, and errors resolved over 90 days ago, are then deleted by the retention job.
- **The host's own logs** still get every error in full (`console.error`). Errors show the learner a code (Next's digest), which matches the error's entry in Monitoring.

### Eval history

Set `EVAL_HISTORY_TOKEN` on the server. In GitHub, set the same value as the secret `EVAL_HISTORY_TOKEN`, and the server's URL as `EVAL_HISTORY_URL`. CI then stores every eval run (ARCHITECTURE §4.24).

## Running it securely

- **Unprivileged, read-only:** the image runs as the unprivileged `node` user and writes only to `/tmp`. Run it with a read-only root filesystem and a small `/tmp` (`docker-compose.yml` does).
- **The sandbox:** coding exercises run in the WebAssembly sandbox described in `docs/SECURITY.md`. Its attack tests run in CI inside the image's own operating system. At scale, move `runPython` to a separate runner with no database credentials.
- **No public database:** in `docker-compose.yml` it listens only on the machine itself.
- **TLS:** put the app behind TLS (the host's, or Caddy or nginx on your own server). Sign-in cookies are `Secure` in production.

## Backups and restoring

- **Managed database:** turn on the host's daily backups or point-in-time recovery, with retention **no longer than 30 days**. Children's deleted data must leave the backups within the 30 days the privacy notice states (`BACKUP_RETENTION_DAYS`).
- **Off-host copy, or your own server:** `ops/backup.sh` from a crontab.
  - It writes a compressed `pg_dump`, checks it can be read back, optionally encrypts it to a gpg key (`BACKUP_GPG_RECIPIENT`), and deletes dumps older than 30 days.
  - Copy the folder to other storage afterwards: a backup on the same disk as the database isn't a backup.
  - `pg_dump` must be Postgres 17 or newer.
- **Restore drill, monthly and after any change to backups:** `DRILL_SERVER_URL=postgres://…/postgres ops/restore-drill.sh [dump]`.
  - It restores into a new scratch database on a **non-production** server, checks pgvector, runs the app's migration step, counts rows in the main tables (compared with the live database when `SOURCE_DATABASE_URL` is set), and drops the scratch database.
  - It prints PASS or FAILED, with how long the restore took. That time is your recovery time.
  - It was run on 2026-12-28 against the dev database: PASS. A truncated dump fails, as it should.
- **A real restore:**
  1. Stop the app.
  2. Restore into a new database: `createdb`, then `pg_restore --no-owner --no-privileges --exit-on-error`.
  3. Point `DATABASE_URL` at it and start the app. Migrations bring an older backup up to date.
  4. Check `/api/health`.
  5. Keep the broken database until you're sure.

## Rolling back

The full release process and rollback plan are in [RELEASING.md](RELEASING.md). In short:

- CI publishes every tested commit's image (`sha-<commit>`), and releases tag it with the version.
- To roll back code, redeploy the previous version's image.
- Migrations only go forward and only add, which a unit test enforces, so the previous image runs on the newer database.
- A change that removes or renames something takes two releases: add first, remove in a later release.

## Before real learners

- **Legal review** of the privacy notice, the terms of service (`apps/web/src/server/privacy/terms.ts`) and `docs/SCHOOL_DATA_TERMS.md` for the countries you serve. In India, the Digital Personal Data Protection Act treats everyone under 18 as a child and needs verifiable parental consent. The app currently asks a parent only for learners under 16, so this needs a decision before launch.
- Email provider set up, with the sending domain verified.
- `ALP_GLOBAL_DAILY_TOKEN_BUDGET` set.
- `ALP_OPERATOR_NAME` and `ALP_PRIVACY_CONTACT` set, and someone answering that contact within 30 days.
- Restore drill passed on the production setup.
- Uptime monitor on `/api/health`.

## On one machine

`docker-compose.yml` runs Postgres, the app and the scheduler on a single Linux server:

```
docker compose --env-file .env.production up -d --build
```

Put TLS in front of port 3000, run `ops/backup.sh` from the host's crontab with the dumps copied off the machine, and keep the system updated: updates, security patches and backups are yours on this option.
