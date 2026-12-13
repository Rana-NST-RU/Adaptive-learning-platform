# Security

## API security review (Phase J)

All 53 API route files were read for authorisation on every resource id, input validation, cross-site requests and upload handling, and the dependencies were audited. Each fix has a test, mutation-checked (`test/integration/security.test.ts`, `src/server/net.test.ts`, `src/server/csrf.test.ts`).

| # | Finding | Severity | Fix |
|---|---|---|---|
| 1 | **Server-side request forgery in "build a course from a link".** The private-address check matched hostname patterns only: it missed `172.16.0.0/12`, IPv6 loopback and private ranges, names resolving to internal addresses, and redirects (followed blindly, e.g. to the cloud metadata address 169.254.169.254). The response was read whole. | High | `server/net.ts` `safeGet`: only http(s), no credentials in the link; literal IPs and every resolved address checked against a block list (loopback, private, link-local, CGNAT, reserved, multicast, NAT64, IPv4-mapped IPv6) inside the connection's own DNS lookup, so DNS rebinding can't swap addresses; at most 3 redirects, each re-checked; 15 MB cap while streaming; 15 s timeout. The fix's own first version missed that Node skips the lookup for literal IPs, and the tests caught it. |
| 2 | **`GET /api/learner/overview` read any course by id:** its concept names and mix-ups, including teachers' drafts and other learners' own courses. | Medium | Requires `visibleCourses`. |
| 3 | **`GET /api/courses/[id]` showed any ready course** (title, description, size) to anyone with the id. | Low | The owner, or `visibleCourses`. |
| 4 | **Class join codes could be guessed without limit.** | Low (40-bit codes) | 10 wrong codes per account per hour. |
| 5 | **Uploads were read whole before any size check** (route handlers have no body limit). | Medium (memory) | `Content-Length` required (411) and capped at 3 × 15 MB + 1 MB (413) before reading; file names cut to 200 characters. |
| 6 | **Cross-site requests:** only `SameSite=Lax` protected state changes, which doesn't stop a sibling subdomain. | Low | `server/csrf.ts`, applied by `handler()` to every non-GET request: a browser's `Sec-Fetch-Site` must be same-origin (or none), and any `Origin` must match the host, forwarded host or `APP_URL`. A unit scan requires every API route to go through `handler()`, except the token-only unsubscribe link (RFC 8058 one-click posts come from mail clients). |

**Checked and fine:**
- Practice sessions, answers, hints and the tutor are tied to the learner's own session and its current or answered question.
- Portal routes use `cohortForTeacher` and the course-owner checks (Phase I tests).
- Parent consent and unsubscribe use 256-bit hashed tokens, or random tokens.
- Every route parses ids with `z.uuid()` and bodies with Zod.
- SQL is built through Drizzle with parameters; raw `sql` templates bind values.
- React escapes output; the server-built HTML (unsubscribe page, emails) escapes or uses fixed text.

**Dependencies:**
- `npm audit --omit=dev`: 0 vulnerabilities.
- Dev only: 4 moderate, from esbuild's development server (GHSA-67mh-4wv8-2f99) via `drizzle-kit`. drizzle-kit doesn't run that server, and the offered fix is a major downgrade, so it is accepted until drizzle-kit updates.

**Still open:**
- Content-Security-Policy and other security headers;
- a "your password changed" email;
- the unsubscribe link works on GET, so a mail scanner that opens links can turn reminders off (harmless but annoying);
- per-route rate limits beyond sign-in, join codes, emailed links, course builds and tutor messages (the last two added under "per-user cost limits").

## Accounts and sign-in (Phase J)

Design: ARCHITECTURE §4.18. What it defends, and what it doesn't yet:

- **Stolen session cookie:** it can be revoked ("sign out everywhere else", or any password change or reset), and it dies after 14 idle days or 30 days in all. The cookie is `httpOnly`, `SameSite=Lax`, and `Secure` in production.
- **Password guessing:** 5 failed attempts per account per 15 minutes, counted in Postgres. Passwords use bcrypt (cost 12). Gap: no check against breached-password lists.
- **Account discovery:** sign-in and "forgot password" give the same answer for unknown emails. Unknown-email sign-ins run a dummy bcrypt comparison. Sign-up still says "an account with this email already exists" (a usability trade-off kept for now).
- **Emailed links:** 256-bit random tokens, stored hashed, single-use, short-lived, and cancelled by a newer link. Verification needs a click, so link scanners don't confirm addresses.
- **Spoofed addresses:** per-network limits trust `X-Forwarded-For`. Deploy behind a proxy that sets it; per-account limits don't depend on it.
- **Not done:** SSO (Google or school), two-factor sign-in, a CAPTCHA on sign-up, and notifying a user by email when their password changes.

## Code sandbox (Step 47)

Learners submit Python functions, and the Item Author (an LLM) writes reference solutions. Both run on the web server. This section is the security review of that runner: what it must prevent, how it does so, how each claim is tested, and what is still open.

### Threat model

The code is untrusted. A learner can write anything, and so can an Author whose sources contain planted instructions. That code must not be able to:

1. read or change anything on the server (files, environment, secrets such as `DATABASE_URL` or API keys);
2. reach the network (to the internet, cloud metadata or the database);
3. start processes or escape into the host JavaScript;
4. deny service with CPU, memory, disk or output;
5. award itself credit, or learn the hidden tests (expected values, or inputs it could hard-code).

### Design (`apps/web/src/server/code/`)

| Layer | What it does | Where |
|---|---|---|
| WebAssembly | CPython 3.15.2 compiled to WASI preview 1. The module's only imports are `wasi_snapshot_preview1` calls: there is no socket, process or other host function to call. | `runtime.ts`; checked at setup |
| Read-only WASI | The child process wraps the WASI imports. `path_open` may not create, truncate, append or ask for write rights, and every call that changes the filesystem (`path_unlink_file`, `path_rename`, `path_symlink`, `path_create_directory`, `fd_allocate`, `fd_pwrite`…) returns `EROFS`. Only fds 1 and 2 can be written. | `sandbox.ts` `CHILD_JS` |
| One folder | WASI sees one throwaway folder per run (`$TMPDIR/alp-runs/run-*`), holding a copy of the standard-library zip, the harness, the inputs and the code. `..` stops at its root, absolute symlink targets are refused, and the folder is deleted afterwards without following links. Folders left by a crash are swept after 10 minutes. | `sandbox.ts` |
| Separate process | One Node process per run. It has an **empty environment** and Node's permission model: it may read only `python.wasm`, with no child processes, workers, native addons or JavaScript file writes. It has a **128 MiB WebAssembly memory cap** (`--wasm-max-mem-pages`), a 64 MB JS heap, a **5 s wall-clock limit** (SIGKILL from the server) and a **256 KiB output cap**. An **OS CPU limit** (`ulimit -t 10`) kills it even if the server dies first. | `sandbox.ts` |
| Queue | At most `CODE_RUNNERS` runs at once (default 2); the rest wait. A learner can submit only for the question currently shown, once, so the submission rate is bounded by the session flow. | `sandbox.ts`, `learner/service.ts` |
| Scoring outside | Expected values never enter the sandbox. The harness reports what the function returned, and the server compares (`compare.ts`). Code that tampers with the harness can only report values; to score, they must be right. | `harness.ts`, `compare.ts` |
| Hidden tests apart | Visible and hidden tests run in **separate** sandboxes. The hidden run reports pass/fail only, and its load error is never shown. Code can read its own inputs, so one shared run could return hidden inputs as a visible test's "got" value. Without its inputs in the run, it can't. | `exercise.ts` `gradeCode` |
| Supply chain | The runtime is pinned by version and sha256 (GitHub release `brettcannon/cpython-wasi-build` v3.15.2, built by a CPython core developer), and the download is checked before anything is unpacked. The standard-library zip is built from it, without network, GUI, test and packaging modules. | `runtime.ts`, `scripts/setup-python.ts` |
| Fail closed | Without the runtime, exercises are not served (`loadItemSummaries`), and a submission returns 503 and records nothing. | `learner/repo.ts`, `learner/service.ts` |

### How it is tested

`src/server/code/sandbox.test.ts` runs real attacks against the real runtime (CI installs it first and fails if it is missing):
- **No network:** a raw socket connect fails.
- **No processes:** `os.system`, `subprocess` and `os.fork` all fail.
- **No server files or environment:** `/` lists only `lib` and `run`; `..` stops at the run folder; `/etc/passwd` is not found; the environment holds only `PYTHONHOME`, and a canary variable set on the server is absent.
- **Read-only:** creating, overwriting, appending, deleting, renaming, making directories and symlinking all fail with "Read-only file system", while reading still works.
- **Resource limits:**
  - an 8 MB-per-file disk-fill loop is refused at once (before the fix, one run wrote 5.8 GB in 5 s);
  - the shared runtime's sha256 is unchanged after an attempt to overwrite it;
  - a memory bomb gets `MemoryError`;
  - an output flood is cut off;
  - an infinite loop is killed by the timer, keeping the tests that finished;
  - with no server timer, the kernel's CPU limit kills it.
- **No forged results:** printed output is ignored, a forged result line for a test that doesn't exist is ignored, and code over 20 KB is refused without running.

`exercise.test.ts` checks that leaky code can't show hidden inputs, either as a visible value or through a load error. `test/integration/code-exercises.test.ts` checks that the client never receives the hidden tests or the solution.

### Residual risks and deployment

- **Node's WASI is not a hardened sandbox.** Node's documentation says so. Here the file boundary is our read-only wrappers plus uvwasi's path resolution inside one folder of copies. An unknown bug there could expose host files to the server user. In production, run the web server as an unprivileged user in a container with a read-only root filesystem and a small writable `TMPDIR`. Better still, move `runPython` to a separate runner container (gVisor or Firecracker) with no database credentials. The interface (`runPython`) is small enough to put behind a queue.
- **CPU per server** is 2 runs × 5 s per submission. At scale, add a per-user rate limit and a separate runner pool.
- **`/bin/sh` and `ulimit` are needed** (Linux or macOS). Windows is not supported.
- **Learner code is stored** in `attempts.response`. It is shown back only to that learner. If the Tutor or Coach ever quote it, fence it like other learner text (prompt injection).
- **Upgrading the runtime** means changing the version and sha256 in `runtime.ts`, rerunning `npm run setup:python -w @alp/web` and rerunning these tests.
