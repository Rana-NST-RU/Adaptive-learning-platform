# Releasing

How a change gets from `main` to learners, and how to go back. It builds on [DEPLOYMENT.md](DEPLOYMENT.md), which covers the image, settings, backups and the restore drill. The host is still to be chosen, so nothing here depends on one.

**The rule:** images move between environments; data never does. Staging holds seeded demo data only, never a copy of production. Production data is copied only into a scratch database for the migration rehearsal, and that copy is dropped straight after.

## 1. Environments

| | Development | Staging | Production |
|---|---|---|---|
| Runs | `npm run dev` from a checkout | the image tagged `main` (the newest commit that passed CI) | a version tag, e.g. `2.1.0` |
| Database | local Postgres | its own, seeded with demo data | its own, with backups |
| Email | logged | logged (leave `RESEND_API_KEY` unset) | Resend |
| Model keys | optional | none, or a key with a small `ALP_GLOBAL_DAILY_TOKEN_BUDGET` | Groq (and Claude as fallback) with a budget |
| Who uses it | you | you and testers | learners |

**Images.** On every push to `main`, CI builds the image, tests it (the sandbox attack tests, the settings check, a read-only start against Postgres, a restart), then publishes that same image to GitHub's container registry:

- `ghcr.io/rana-nst-ru/adaptive-learning-platform/web:sha-<commit>`, one for each commit;
- `…/web:main`, the newest.

A release gives the tested `sha-<commit>` image its version tags. It is never rebuilt, so production runs exactly what CI tested. The registry package starts private. Either give the host a pull token (a GitHub token with `read:packages`), or make the package public in the repository's Packages settings (the code is public anyway).

`/api/health` reports what is running, e.g. `"release":{"version":"2.1.0","commit":"0123456789ab"}`, and the start-up log says `[release] 2.1.0 (0123456789ab)`.

## 2. Staging

Set it up once, the same way as production (DEPLOYMENT.md, "Deploying"), with these differences:

- **Image:** `…/web:main`, pulled again after each push (most hosts can redeploy on a new image; otherwise do it by hand before testing).
- **Database:** a separate one. Never point staging at production's database or its backups.
- **Settings:** its own `AUTH_SECRET` and `CRON_SECRET`, `APP_URL` set to the staging address, and no `RESEND_API_KEY`. Emails then go to the log, so no real person gets mail from staging.
- **Access:** put it behind the host's access protection (a password or an IP allow-list), because the demo accounts' addresses are public in this file.

**Demo data.** Run this from a checkout, pointing at the staging database:

```sh
DATABASE_URL=<staging database URL> STAGING_PASSWORD=<12+ characters> npm run db:seed:staging -w @alp/web
```

It adds the two seed courses and one account per role, all with that password:

| Account | Role | What it has |
|---|---|---|
| `admin@demo.test` | admin | the admin console, eval pages |
| `teacher@demo.test` | teacher | the "Demo class", with two learners |
| `learner.new@demo.test` | learner | nothing yet: sign-up flow, placement, empty states |
| `learner.steady@demo.test` | learner | about 48 answers, about 80% correct, in the class |
| `learner.struggling@demo.test` | learner | about 32 answers, about 40% correct, in the class |

The progress goes through the real answer path, so the learner model, mastery and class progress look like real use. Running it again updates the accounts and password but leaves the learners' progress alone. It refuses any database that has an account outside `@demo.test`, so it can't be run against production by mistake.

**Starting staging over:** drop and recreate its database, start the image (it migrates), and seed again.

## 3. Versions and the changelog

Versions follow [semantic versioning](https://semver.org/), applied to this app as follows:

- **Patch** (2.0.1): fixes only.
- **Minor** (2.1.0): new features, new settings with safe defaults, additive migrations.
- **Major** (3.0.0): anything the person deploying has to act on: the second step of a breaking schema change (§6), a removed or renamed setting, a new required service.
- **Pre-release** (2.1.0-rc.1): try a release on staging under its own tag first. GitHub marks it as a pre-release, and it gets no `2.1` tag.

All four packages (the root, `apps/web`, `packages/engine` and `evals`) carry the same version.

[CHANGELOG.md](../CHANGELOG.md) is written as changes are merged, under `## [Unreleased]`, in plain words for the people running and using the app. Mention every migration, every new or changed setting, and anything to do when deploying.

## 4. Making a release

1. **Check staging.** Wait until `main` is green and staging runs it. Click through the changed pages as the demo accounts, then run the browser checks you care about.
2. **Rehearse the migrations** if the release has any (§5).
3. **Prepare:** `npm run release -- prepare 2.1.0`. This sets the version in every package and in `package-lock.json`, turns the Unreleased notes into the dated `## [2.1.0]` section, and prints the git commands. It refuses an empty Unreleased section, a version that is already in the changelog, and a version older than the current one.
4. **Read CHANGELOG.md once more,** then run the printed commands (add, commit, tag, `git push --follow-tags`).
5. **The release workflow** (`.github/workflows/release.yml`) runs on the tag. It:
   - checks the tag against the package versions and the changelog;
   - checks the commit is on `main`;
   - waits for CI to publish `sha-<commit>`;
   - tags that image `2.1.0` and `2.1`;
   - opens a GitHub release with the changelog section as its notes.
6. **Deploy:** point production at `…/web:2.1.0`, never at `main`. The new container migrates, then serves. Check that `/api/health` says `"ok":true` and `"version":"2.1.0"`, and keep an eye on the logs and the uptime monitor for an hour.

**A fix that can't wait:** fix it on `main` the usual way (CI must pass), add the note under Unreleased, and release a patch version. The steps are the same; nothing skips CI.

## 5. Rehearsing migrations on a copy of production

Do this before any release that adds migrations. It answers three questions on real data, without touching production: do the migrations apply, how long do they take, and does any table lose rows?

Run it on a machine that can reach the production backups (the same place as the monthly restore drill), from a checkout of the release commit:

```sh
git checkout <release commit>
DRILL_SERVER_URL=<a non-production Postgres server>/postgres SOURCE_DATABASE_URL=<production URL, read only> ops/restore-drill.sh
```

The script restores last night's backup into a new scratch database and reports how many migrations are pending. It applies them with the release's own migration step, then prints how long they took and the row counts before and after. It fails if any table lost rows, and the scratch database is always dropped afterwards. A good run looks like:

```
drill: the backup has 19 migrations; this code has 20
drill: 1 migrations to apply
[migrate] applied 1, now 20 of 20 (0.4 s)
drill: migrations took 0 s
drill: users 1240 (live: 1243)
…
drill: PASS alp-20270105T213000Z.dump restored in 41 s, checked in 52 s
```

**What to do with the result:**

- **Migrations take more than a few seconds:** deploy at a quiet hour. Until they finish, new containers wait (instances that start at the same moment queue on the migration lock) while the old ones keep serving.
- **Any FAIL:** fix it before releasing.
- **Live counts a little above the backup's:** that's normal; they're only a few hours newer.

The rehearsal holds learner data, children's included, so run it only where production backups already live, and never keep the scratch database (no `KEEP_DRILL_DB`).

## 6. Rollback plan

Every migration is additive (tables and columns added, new columns with defaults), and a unit test enforces it over every file in `drizzle/` (`src/server/db/migration-safety.test.ts`). So the previous release always runs on the newer schema, and going back means running the previous image. An integration test starts the previous release's migration step and health check on a newer database: it has nothing to do and reports healthy.

| What went wrong | What to do |
|---|---|
| The new version misbehaves (errors, a broken page, wrong behaviour) | Point production back at the previous version tag, e.g. `…/web:2.0.3`. Its start says `[migrate] up to date: the database has 20 migrations, 1 newer than this release (a rollback…)` and serves. Then fix on `main` and release a patch. |
| A migration fails while deploying | Nothing to undo. The pending migrations run in one transaction, so a failure leaves the schema as it was; the new container exits before serving, and the old containers keep serving. Read the `[migrate] failed:` line, fix it, and release again. |
| A migration is far slower than rehearsed | Leave it running: the old version keeps serving until it finishes. If it must stop, stop the new container. The migration's transaction rolls back and the old version carries on. |
| Data was damaged (by a bug, a bad data fix, or an operator) | Restore (DEPLOYMENT.md, "Backups and restoring", "A real restore"). The restore loses everything since the backup, so first copy out anything newer you need. Prefer the host's point-in-time recovery if it has one. |
| A secret leaked | Rotate it (new `AUTH_SECRET` signs everyone out; new `CRON_SECRET` must go to the scheduler too) and redeploy the same version. |

Keep the last few version tags in the registry, so there is always something to go back to. Decide on a rollback within the first hour; after that, a patch release is usually better than going back.

### A change that old code can't live with

Dropping or renaming a table or column, changing a column's type, making a column NOT NULL, or deleting rows would break the previous release. So it takes two releases:

1. **First release (minor):** add the new shape (a new column or table, with data copied over), and make the code read and write only the new one. Nothing is removed.
2. **Second release (major), after the first has run in production for a while:** a migration removes the old shape. Its first line says why that is now safe, e.g. `-- breaking: 2.3.0 stopped reading users.name`, which is the only way past the safety test. The changelog says so under `### Removed`.

After the second release, rolling back only goes as far as the first release, which is why there is a gap between the two.

The safety test also checks that `drizzle/meta/_journal.json` lists every SQL file, in order, with increasing timestamps. Drizzle skips any migration older than the newest one a database already has, so a migration merged from an old branch would otherwise never run in production. If the test fails on that, regenerate the migration on top of `main`.
