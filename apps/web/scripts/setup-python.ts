// Installs the Python runtime for coding exercises (Step 47): CPython's
// WebAssembly (WASI) build, pinned by version and sha256 in
// src/server/code/runtime.ts, into apps/web/.runtime/python (git-ignored).
//
// Usage: npm run setup:python -w @alp/web   (needs `unzip`; about 16 MB download)
//
// Steps: download, check the sha256, unpack, then build the standard-library
// zip with the downloaded interpreter itself (compiled, stored uncompressed
// because the build has no zlib), and keep only python.wasm, the zip, the
// license and a VERSION file. Only this script runs Python with write access to
// a folder; exercise runs get a fresh copy in a throwaway folder.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WASI } from 'node:wasi';
import { PYTHON_RELEASE, runtimePaths, runtimeReady } from '../src/server/code/runtime';

const target = runtimePaths();
if (runtimeReady(target.dir) && !process.argv.includes('--force')) {
  console.log(`Python ${PYTHON_RELEASE.version} is already installed in ${target.dir}`);
  process.exit(0);
}

const work = mkdtempSync(path.join(tmpdir(), 'alp-python-setup-'));
try {
  console.log(`Downloading CPython ${PYTHON_RELEASE.version} (WASI)…`);
  const res = await fetch(PYTHON_RELEASE.url);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  const zip = Buffer.from(await res.arrayBuffer());
  const sha = createHash('sha256').update(zip).digest('hex');
  if (sha !== PYTHON_RELEASE.sha256) throw new Error(`Checksum mismatch: got ${sha}, expected ${PYTHON_RELEASE.sha256}. Nothing was installed.`);
  writeFileSync(path.join(work, 'python.zip'), zip);

  const unpacked = path.join(work, 'x');
  const unzip = spawnSync('unzip', ['-q', path.join(work, 'python.zip'), '-d', unpacked], { stdio: 'inherit' });
  if (unzip.status !== 0) throw new Error('unzip failed (is it installed?)');

  console.log('Building the standard-library zip…');
  // Packages a function-writing exercise never needs: networking, files, GUIs, tests, packaging.
  const skip = [
    'test',
    'idlelib',
    'tkinter',
    'turtledemo',
    'ensurepip',
    'lib2to3',
    'pydoc_data',
    'venv',
    'sqlite3',
    'curses',
    'dbm',
    'xmlrpc',
    'wsgiref',
    'http',
    'urllib',
    'email',
    'asyncio',
    'concurrent',
    'multiprocessing',
    'ctypes',
    'unittest',
    'xml',
    'html',
    'zoneinfo',
    'tomllib',
    'site-packages',
    '__phello__',
  ];
  const build = `
import os, zipfile
lib = '/lib/${PYTHON_RELEASE.libDir}'
skip = set(${JSON.stringify(skip)})
with zipfile.PyZipFile('/${PYTHON_RELEASE.stdlibZip}', 'w', zipfile.ZIP_STORED) as z:
    z.writepy(lib)
    for name in sorted(os.listdir(lib)):
        p = os.path.join(lib, name)
        if name not in skip and os.path.isdir(p) and os.path.exists(os.path.join(p, '__init__.py')):
            z.writepy(p)
print(len(z.namelist()), 'modules')
`;
  const wasi = new WASI({
    version: 'preview1',
    args: ['python', '-S', '-c', build],
    env: { PYTHONHOME: '/' },
    preopens: { '/': unpacked },
    returnOnExit: true,
  });
  const wasm = readFileSync(path.join(unpacked, 'python.wasm'));
  const code = wasi.start(new WebAssembly.Instance(new WebAssembly.Module(wasm), wasi.getImportObject() as WebAssembly.Imports));
  if (code !== 0) throw new Error(`Building the standard-library zip failed (exit ${code})`);

  rmSync(target.dir, { recursive: true, force: true });
  mkdirSync(target.dir, { recursive: true });
  copyFileSync(path.join(unpacked, 'python.wasm'), target.wasm);
  copyFileSync(path.join(unpacked, PYTHON_RELEASE.stdlibZip), target.stdlib);
  copyFileSync(path.join(unpacked, 'LICENSE'), path.join(target.dir, 'LICENSE'));
  writeFileSync(target.version, `${PYTHON_RELEASE.version}\n`);
  console.log(`Installed Python ${PYTHON_RELEASE.version} in ${target.dir}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
