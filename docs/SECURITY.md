# Security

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
