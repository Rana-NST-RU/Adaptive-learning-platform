// Static check that every portal route and page is guarded (Step 49). The
// guards themselves are exercised end to end in test/integration/access.test.ts;
// this catches a new file added without one.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const app = path.resolve(import.meta.dirname, '../app');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const under = (...parts: string[]) => files(path.join(app, ...parts)).map((f) => path.relative(app, f));
const src = (rel: string) => readFileSync(path.join(app, rel), 'utf8');

const ROUTES = [...under('api', 'admin'), ...under('api', 'teach')].filter((f) => f.endsWith('route.ts'));
const PAGES = [...under('admin'), ...under('teach')].filter((f) => /(page|layout)\.tsx$/.test(f));

describe('portal guards', () => {
  it('finds the portal files', () => {
    expect(ROUTES.length).toBeGreaterThanOrEqual(3);
    expect(PAGES.length).toBeGreaterThanOrEqual(2);
  });

  it.each(ROUTES)('%s checks the role in every handler before anything else', (rel) => {
    const code = src(rel);
    const handlers = [...code.matchAll(/export const (GET|POST|PUT|PATCH|DELETE) = handler\(async \([^)]*\) =>\s*(?:\{\s*)?([^\n]*)/g)];
    expect(handlers.length, `${rel} exports no handler(...)`).toBeGreaterThan(0);
    for (const [, method, first] of handlers)
      expect(first, `${rel} ${method}: the first statement must call requireRole`).toMatch(/requireRole\('(teacher|admin)'\)/);
    expect(code).not.toMatch(/export (async function|function|const) (GET|POST|PUT|PATCH|DELETE)\b(?! = handler)/);
  });

  it.each(PAGES)('%s calls requireRolePage', (rel) => {
    expect(src(rel)).toMatch(/await requireRolePage\('(teacher|admin)'\)/);
  });

  // Phase I: every portal route handler has an integration test (fake LLM, throwaway database).
  it('has an integration test importing every portal route handler', () => {
    const itDir = path.resolve(import.meta.dirname, '../../test/integration');
    const imported = new Set<string>();
    for (const f of readdirSync(itDir).filter((n) => n.endsWith('.test.ts')))
      for (const [, names, route] of readFileSync(path.join(itDir, f), 'utf8').matchAll(/import \{([^}]*)\} from '\.\.\/\.\.\/src\/app\/([^']+)\/route'/g))
        for (const n of names!.split(',')) imported.add(`${route} ${n.trim().split(/\s+as\s+/)[0]}`);
    const missing = ROUTES.flatMap((rel) =>
      [...src(rel).matchAll(/export const (GET|POST|PUT|PATCH|DELETE) = handler/g)].map(([, m]) => `${path.dirname(rel)} ${m}`),
    ).filter((h) => !imported.has(h));
    expect(missing).toEqual([]);
  });

  it('keeps portal data helpers out of learner routes and pages', () => {
    const portal = new Set([...ROUTES, ...PAGES]);
    const leaks = files(app)
      .map((f) => path.relative(app, f))
      .filter((rel) => /\.(ts|tsx)$/.test(rel) && !portal.has(rel) && !rel.endsWith('.test.ts'))
      .filter((rel) => /@\/server\/(admin|portal)\//.test(src(rel)));
    expect(leaks).toEqual([]);
  });
});
