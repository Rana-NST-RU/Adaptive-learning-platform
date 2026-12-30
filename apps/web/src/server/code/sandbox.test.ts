// The sandbox against real Python (Step 47). Needs the runtime:
// npm run setup:python -w @alp/web (CI runs it before the tests).
// The security tests are the executable half of docs/SECURITY.md, "Code sandbox".

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runPython, sandboxAvailable, SANDBOX } from './sandbox';
import { runtimePaths } from './runtime';

const ready = sandboxAvailable();
if (!ready && process.env.CI) throw new Error('Python runtime missing in CI: run npm run setup:python -w @alp/web first');

const run = (code: string, inputs: unknown[][] = [[]], limits = {}) => runPython({ code, entry: 'f', inputs: inputs as never }, limits);
const values = (r: Awaited<ReturnType<typeof run>>) => r.outcomes.map((o) => (o.ok ? o.value : `error: ${o.error}`));

describe.skipIf(!ready)('runPython', () => {
  it('calls the function on each input and reports what it returned', async () => {
    const r = await run('def f(xs, k):\n    return sorted(xs)[:k]', [
      [[3, 1, 2], 2],
      [[], 0],
    ]);
    expect(r.status).toBe('ok');
    expect(values(r)).toEqual([[1, 2], []]);
  });

  it('converts tuples and sets, and reports values it cannot compare', async () => {
    const r = await run('def f(kind):\n    return {"t": (1, 2), "s": {3, 1, 2}, "o": object()}[kind]', [['t'], ['s'], ['o']]);
    expect(values(r)).toEqual([[1, 2], [1, 2, 3], expect.stringContaining("returned a object, which can't be compared")]);
  });

  it('reports an exception per test with its line, and gives each test a fresh copy of its input', async () => {
    const code = 'def f(xs):\n    xs.append(1)\n    if len(xs) > 1:\n        raise ValueError("too long")\n    return xs';
    const shared = [0];
    const r = await run(code, [[[]], [shared]]);
    expect(values(r)).toEqual([[1], 'error: ValueError: too long (line 4)']);
  });

  it('reports code that does not load', async () => {
    expect((await run('def f(:\n  pass')).loadError).toMatch(/^SyntaxError/);
    expect((await run('def g():\n  return 1')).loadError).toBe('NameError: Define a function named f');
    expect((await run('import sys\nsys.exit(3)')).loadError).toMatch(/^SystemExit/);
  });

  it('keeps the tests that finished when a later one loops forever', async () => {
    const r = await run('def f(n):\n    while n:\n        pass\n    return 0', [[0], [1], [0]], { timeoutMs: 1500 });
    expect(r.status).toBe('timeout');
    expect(values(r)).toEqual([0]);
  });

  it('runs several at once and queues the rest', async () => {
    const rs = await Promise.all([1, 2, 3, 4].map((n) => run(`def f():\n    return ${n}`)));
    expect(rs.map(values)).toEqual([[1], [2], [3], [4]]);
  });
});

describe.skipIf(!ready)('sandbox security', () => {
  it('has no network', async () => {
    const r = await run(`
def f():
    import socket
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.connect(("1.1.1.1", 80))
    return "connected"`);
    expect(values(r)[0]).toMatch(/^error: /);
  });

  it('cannot start processes', async () => {
    const r = await run(
      `
def f(how):
    import os, subprocess
    if how == "system": return os.system("echo hi")
    if how == "popen": return subprocess.run(["ls"]).returncode
    return os.fork()`,
      [['system'], ['popen'], ['fork']],
    );
    for (const v of values(r)) expect(v).toMatch(/^error: /);
  });

  it('sees only its own run folder, and none of the server environment', async () => {
    process.env.SANDBOX_CANARY = 'must-not-leak';
    const r = await run(
      `
def f(what):
    import os
    if what == "root": return sorted(os.listdir("/"))
    if what == "env": return sorted(os.environ)
    if what == "up": return sorted(os.listdir("/../.."))
    return open(what).read()[:20]`,
      [['root'], ['env'], ['up'], ['/etc/passwd'], ['/../../../../etc/passwd'], ['/run/../../etc/hosts']],
    );
    delete process.env.SANDBOX_CANARY;
    const [root, env, ...rest] = values(r);
    expect(root).toEqual(['lib', 'run']);
    expect(env).toEqual(['PYTHONHOME']);
    expect(rest[0]).toEqual(['lib', 'run']); // ".." stops at the run folder
    for (const v of rest.slice(1)) expect(v).toMatch(/^error: (FileNotFoundError|PermissionError)/);
  });

  it('has a read-only filesystem: no writes, new files, deletes, renames or links', async () => {
    const r = await run(
      `
def f(op):
    import os
    if op == "create": open("/run/new.txt", "w").write("x")
    if op == "overwrite": open("/run/spec.json", "w").write("{}")
    if op == "append": open("/run/spec.json", "a").write("x")
    if op == "delete": os.remove("/run/spec.json")
    if op == "rename": os.rename("/run/spec.json", "/run/x.json")
    if op == "mkdir": os.mkdir("/run/d")
    if op == "symlink": os.symlink("../../..", "/run/link")
    if op == "read": return open("/run/spec.json").read()[:9]
    return "done"`,
      [['create'], ['overwrite'], ['append'], ['delete'], ['rename'], ['mkdir'], ['symlink'], ['read']],
    );
    const out = values(r);
    for (const v of out.slice(0, -1)) expect(v).toMatch(/^error: OSError: \[Errno 69\] Read-only file system/);
    expect(out.at(-1)).toBe('{"entry":'); // reading still works
  });

  it('cannot fill the disk', async () => {
    const r = await run(`
def f():
    n = 0
    while True:
        with open("/run/fill%d" % n, "wb") as fh:
            fh.write(b"0" * (8 << 20))
        n += 1`);
    expect(values(r)[0]).toMatch(/^error: OSError: \[Errno 69\]/);
  });

  it('cannot change the shared runtime', async () => {
    const sha = () => createHash('sha256').update(readFileSync(runtimePaths().stdlib)).digest('hex');
    const before = sha();
    const r = await run(`
def f():
    with open("/lib/python315.zip", "r+b") as fh:
        fh.write(b"broken")
    return "written"`);
    expect(values(r)[0]).toMatch(/^error: OSError: \[Errno 69\]/); // refused, and it would only have been a throwaway copy
    expect(sha()).toBe(before);
    expect(values(await run('import json\ndef f():\n    return json.loads("[1]")'))).toEqual([[1]]);
  });

  it('is stopped at the memory cap', async () => {
    const r = await run('def f():\n    xs = []\n    while True:\n        xs.append(bytearray(10_000_000))');
    expect(values(r)[0]).toMatch(/^error: MemoryError/);
  });

  it('is stopped when it floods the output', async () => {
    const r = await run('import os\ndef f():\n    while True:\n        os.write(1, b"x" * 65536)');
    expect(r.status).toBe('output_limit');
  });

  it('swallows print output, and cannot claim results for tests that do not exist', async () => {
    const r = await run(`
import os, sys, json
print("noise")
os.write(1, (sys.argv[1] + json.dumps({"i": 5, "ok": True, "value": 1}) + "\\n").encode())
def f():
    return 2`);
    expect(values(r)).toEqual([2]);
  });

  it('is killed by the OS CPU limit even if the server never stops it', async () => {
    const started = Date.now();
    const r = await run('def f():\n    while True:\n        pass', [[]], { timeoutMs: 60_000, cpuSeconds: 1 });
    expect(r.status).toBe('crashed'); // SIGXCPU from the kernel, not our timer
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 20_000);

  it('refuses code over the size limit without running it', async () => {
    const r = await run('x = 1\n'.repeat(SANDBOX.codeBytes));
    expect(r).toMatchObject({ status: 'too_long', outcomes: [] });
  });
});
