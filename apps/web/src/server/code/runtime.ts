// Coding exercises (Step 47): where the Python runtime lives and which build it is.
//
// The runtime is CPython's WebAssembly (WASI) build from
// github.com/brettcannon/cpython-wasi-build, pinned by version and sha256 and
// fetched by `npm run setup:python -w @alp/web` into a git-ignored folder:
//   python.wasm      the interpreter
//   python315.zip    the standard library, compiled and stored uncompressed
//                    (the build has no zlib), minus packages that need a
//                    network, files or a GUI
//   VERSION          the pinned release, to detect a stale runtime

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const PYTHON_RELEASE = {
  version: '3.15.2',
  url: 'https://github.com/brettcannon/cpython-wasi-build/releases/download/v3.15.2/python-3.15.2-wasi_sdk-33.zip',
  sha256: 'b8a63559c56760bbdc310dedb74fd69d10bcbafae26b705bea0ad353ad256888',
  /** The standard library zip's name on the interpreter's default sys.path. */
  stdlibZip: 'python315.zip',
  libDir: 'python3.15',
} as const;

/** The runtime folder: PYTHON_WASI_DIR, or apps/web/.runtime/python. */
export function runtimeDir(): string {
  return path.resolve(process.env.PYTHON_WASI_DIR ?? path.join(process.cwd(), '.runtime', 'python'));
}

export function runtimePaths(dir = runtimeDir()) {
  return { dir, wasm: path.join(dir, 'python.wasm'), stdlib: path.join(dir, PYTHON_RELEASE.stdlibZip), version: path.join(dir, 'VERSION') };
}

/** Whether the pinned runtime is installed. */
export function runtimeReady(dir = runtimeDir()): boolean {
  const p = runtimePaths(dir);
  return existsSync(p.wasm) && existsSync(p.stdlib) && existsSync(p.version) && readFileSync(p.version, 'utf8').trim() === PYTHON_RELEASE.version;
}
