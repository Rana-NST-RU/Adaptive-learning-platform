// ─────────────────────────────────────────────────────────────────────────────
// Coding exercises (Step 47): run a learner's Python function in a sandbox.
//
// Layers, outermost first (see docs/SECURITY.md, "Code sandbox"):
//  1. A separate Node process per run, with an empty environment (no database
//     URL, no API keys), Node's permission model (it may read only the
//     interpreter; no child processes, workers, native addons or file writes
//     from JavaScript), a WebAssembly memory cap, a wall-clock limit enforced
//     by SIGKILL from here, a cap on output, and an OS CPU limit (ulimit -t)
//     that kills it even if this server dies mid-run.
//  2. CPython compiled to WebAssembly (WASI preview 1). Its only host imports
//     are WASI calls: no sockets, no processes, no other host functions.
//  3. WASI file access is limited to one throwaway folder per run, holding a
//     copy of the standard library, the harness, the test inputs and the code,
//     and it is read-only: the child wraps the WASI imports so opening a file
//     to write, creating, deleting, renaming or linking fails ("read-only file
//     system"). Node's permission model does NOT cover WASI file calls, so
//     these wrappers and the folder are the file boundary. The folder is
//     deleted after the run without following links, and folders left by a
//     crash are swept on later runs.
//  4. Expected outputs never enter the sandbox (compare.ts scores outside),
//     and hidden tests run in a separate sandbox from visible ones
//     (exercise.ts), so code can't smuggle hidden inputs into visible feedback.
// At most CODE_RUNNERS runs (default 2) go at once; the rest queue.
// ─────────────────────────────────────────────────────────────────────────────

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants, copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Json, TestOutcome } from './compare';
import { HARNESS_PY } from './harness';
import { PYTHON_RELEASE, runtimePaths, runtimeReady } from './runtime';

export const SANDBOX = {
  timeoutMs: 5_000,
  /** WebAssembly pages of 64 KiB: 2048 = 128 MiB. */
  memoryPages: 2048,
  outputBytes: 256 * 1024,
  codeBytes: 20_000,
  /** OS CPU-seconds limit for the child: a backstop if this process dies before its timer fires. */
  cpuSeconds: 10,
} as const;

/** All run folders live here, so ones left behind by a crash can be swept. */
const RUNS_DIR = path.join(tmpdir(), 'alp-runs');
const STALE_MS = 10 * 60_000;
let lastSweep = 0;

/** Best effort: remove run folders older than 10 minutes (a crash or kill skipped their cleanup). At most once a minute. */
async function sweepStale(now = Date.now()) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const name of await readdir(RUNS_DIR).catch(() => [] as string[])) {
    const dir = path.join(RUNS_DIR, name);
    const s = await stat(dir).catch(() => null);
    if (s && now - s.mtimeMs > STALE_MS) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export interface RunInput {
  code: string;
  entry: string;
  inputs: Json[][];
}

export interface RunResult {
  status: 'ok' | 'timeout' | 'crashed' | 'output_limit' | 'too_long' | 'unavailable';
  /** One entry per input that finished, in order; missing ones didn't finish. */
  outcomes: TestOutcome[];
  /** The code didn't load (syntax error, missing function…). */
  loadError?: string;
  ms: number;
}

// The process that hosts the interpreter. Inline (-e) so no file needs to be found at runtime.
// It makes the guest's filesystem read-only by wrapping WASI imports: path_open
// may not create, truncate or ask for write rights, and every call that changes
// the filesystem returns EROFS. Only fds 1 and 2 (stdout, stderr) can be written.
const CHILD_JS = `
const { WASI } = require('node:wasi');
const { readFileSync } = require('node:fs');
const [wasm, dir, nonce] = process.argv.slice(1);
const wasi = new WASI({ version: 'preview1', args: ['python', '-S', '-B', '/run/harness.py', nonce], env: { PYTHONHOME: '/' }, preopens: { '/': dir }, returnOnExit: true });
const imports = wasi.getImportObject();
const w = imports.wasi_snapshot_preview1;
const EROFS = 69, EBADF = 8;
const O_CREAT = 1, O_EXCL = 4, O_TRUNC = 8;
const WRITE_RIGHTS = (1n << 6n) | (1n << 8n) | (1n << 22n); // fd_write, fd_allocate, fd_filestat_set_size
const pathOpen = w.path_open;
w.path_open = (fd, dirflags, path, len, oflags, base, inheriting, fdflags, out) =>
  (oflags & (O_CREAT | O_EXCL | O_TRUNC)) || (BigInt(base) & WRITE_RIGHTS) || (fdflags & 1) ? EROFS : pathOpen(fd, dirflags, path, len, oflags, base, inheriting, fdflags, out);
for (const name of ['path_create_directory', 'path_link', 'path_remove_directory', 'path_rename', 'path_symlink', 'path_unlink_file', 'path_filestat_set_times', 'fd_filestat_set_size', 'fd_filestat_set_times', 'fd_allocate', 'fd_pwrite', 'fd_renumber']) {
  if (w[name]) w[name] = () => EROFS;
}
const fdWrite = w.fd_write;
w.fd_write = (fd, iovs, len, out) => (fd === 1 || fd === 2 ? fdWrite(fd, iovs, len, out) : EBADF);
process.exitCode = wasi.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(wasm)), imports));
`;

let running = 0;
const queue: Array<() => void> = [];
const maxRunners = () => Math.max(1, Number(process.env.CODE_RUNNERS) || 2);

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= maxRunners()) await new Promise<void>((resolve) => queue.push(resolve));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    queue.shift()?.();
  }
}

export function sandboxAvailable(): boolean {
  return runtimeReady();
}

export async function runPython(input: RunInput, limits: Partial<typeof SANDBOX> = {}): Promise<RunResult> {
  const lim = { ...SANDBOX, ...limits };
  if (Buffer.byteLength(input.code) > lim.codeBytes) return { status: 'too_long', outcomes: [], ms: 0 };
  if (!runtimeReady()) return { status: 'unavailable', outcomes: [], ms: 0 };
  return slot(() => runOnce(input, lim));
}

async function runOnce(input: RunInput, lim: typeof SANDBOX): Promise<RunResult> {
  const rt = runtimePaths();
  await mkdir(RUNS_DIR, { recursive: true, mode: 0o700 });
  void sweepStale();
  const dir = await mkdtemp(path.join(RUNS_DIR, 'run-'));
  const started = Date.now();
  try {
    // The run folder is the whole filesystem Python sees: a copy of the stdlib (a clone where the filesystem supports it), the harness, the inputs, the code.
    const lib = path.join(dir, 'lib');
    await mkdir(path.join(lib, PYTHON_RELEASE.libDir, 'lib-dynload'), { recursive: true });
    await copyFile(rt.stdlib, path.join(lib, PYTHON_RELEASE.stdlibZip), constants.COPYFILE_FICLONE);
    await mkdir(path.join(dir, 'run'));
    await writeFile(path.join(dir, 'run', 'harness.py'), HARNESS_PY);
    await writeFile(path.join(dir, 'run', 'spec.json'), JSON.stringify({ entry: input.entry, inputs: input.inputs }));
    await writeFile(path.join(dir, 'run', 'solution.py'), input.code);

    const nonce = randomBytes(12).toString('hex');
    // Through sh only to set the OS CPU limit; exec replaces the shell with node, so the pid we kill is node's.
    const args = [
      '-c',
      `ulimit -t ${lim.cpuSeconds} && exec "$0" "$@"`,
      process.execPath,
      '--permission',
      '--allow-wasi',
      `--allow-fs-read=${rt.wasm}`,
      `--wasm-max-mem-pages=${lim.memoryPages}`,
      '--max-old-space-size=64',
      '--no-warnings',
      '-e',
      CHILD_JS,
      rt.wasm,
      dir,
      nonce,
    ];
    const { stdout, status } = await new Promise<{ stdout: string; status: RunResult['status'] }>((resolve) => {
      const child = spawn('/bin/sh', args, { env: {} as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'ignore'] });
      const chunks: Buffer[] = [];
      let bytes = 0;
      let verdict: RunResult['status'] | null = null;
      const stop = (why: RunResult['status']) => {
        verdict ??= why;
        child.kill('SIGKILL');
      };
      const timer = setTimeout(() => stop('timeout'), lim.timeoutMs);
      child.stdout.on('data', (b: Buffer) => {
        bytes += b.length;
        if (bytes > lim.outputBytes) return stop('output_limit');
        chunks.push(b);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ stdout: Buffer.concat(chunks).toString('utf8'), status: verdict ?? (code === 0 ? 'ok' : 'crashed') });
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve({ stdout: '', status: 'crashed' });
      });
    });
    return { ...parse(stdout, nonce, input.inputs.length), status, ms: Date.now() - started };
  } finally {
    await rm(dir, { recursive: true, force: true }); // rm does not follow symlinks the code may have made
  }
}

/** The harness's lines: the first report per test wins; anything without the nonce is ignored. */
function parse(stdout: string, nonce: string, count: number): Pick<RunResult, 'outcomes' | 'loadError'> {
  const byIndex = new Map<number, TestOutcome>();
  let loadError: string | undefined;
  for (const line of stdout.split('\n')) {
    if (!line.startsWith(nonce)) continue;
    let msg: { i?: unknown; ok?: unknown; value?: Json; error?: unknown; load?: unknown };
    try {
      msg = JSON.parse(line.slice(nonce.length));
    } catch {
      continue;
    }
    if (typeof msg.load === 'string') {
      loadError ??= msg.load;
      continue;
    }
    if (typeof msg.i !== 'number' || !Number.isInteger(msg.i) || msg.i < 0 || msg.i >= count || byIndex.has(msg.i)) continue;
    byIndex.set(msg.i, msg.ok === true ? { ok: true, value: msg.value ?? null } : { ok: false, error: String(msg.error ?? 'error').slice(0, 300) });
  }
  const outcomes: TestOutcome[] = [];
  for (let i = 0; i < count && byIndex.has(i); i++) outcomes.push(byIndex.get(i)!);
  return { outcomes, ...(loadError !== undefined && { loadError }) };
}
