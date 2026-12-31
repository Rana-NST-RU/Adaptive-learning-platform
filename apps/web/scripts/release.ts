// Versioned releases (docs/RELEASING.md).
//
//   npm run release -- prepare <version>   set every package to <version>, turn the
//                                          Unreleased notes into its CHANGELOG section,
//                                          and print the git commands to tag it
//   npm run release -- check <tag>         what the release workflow runs: exits 1 when
//                                          the tag, versions and CHANGELOG disagree,
//                                          otherwise prints the release notes
//
// It never commits, tags or pushes.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { compareVersions, changelogSection, cutRelease, parseVersion, tagProblems } from '../src/server/release';

const root = path.resolve(import.meta.dirname, '../../..');
const PACKAGES = ['package.json', 'apps/web/package.json', 'packages/engine/package.json', 'evals/package.json'];
const read = (f: string) => readFileSync(path.join(root, f), 'utf8');
const json = (f: string) => JSON.parse(read(f)) as Record<string, unknown> & { version: string };
const write = (f: string, s: string) => writeFileSync(path.join(root, f), s);
const versions = () => Object.fromEntries(PACKAGES.map((f) => [f, json(f).version]));

const [command, arg] = process.argv.slice(2);

if (command === 'check' && arg) {
  const problems = tagProblems(arg, versions(), read('CHANGELOG.md'));
  if (problems.length) {
    for (const p of problems) console.error(`release: ${p}`);
    process.exit(1);
  }
  console.log(changelogSection(read('CHANGELOG.md'), arg.slice(1)));
} else if (command === 'prepare' && arg) {
  const current = json('package.json').version;
  if (!parseVersion(arg)) throw new Error(`not a version: ${arg} (expected e.g. 2.1.0)`);
  // The same version is allowed once, for the first release (cutRelease refuses a version CHANGELOG.md already has).
  if (compareVersions(arg, current) < 0) throw new Error(`${arg} is older than the current version ${current}`);
  const date = new Date().toISOString().slice(0, 10);
  write('CHANGELOG.md', cutRelease(read('CHANGELOG.md'), arg, date));
  for (const f of PACKAGES) write(f, JSON.stringify({ ...json(f), version: arg }, null, 2) + '\n');
  const lock = json('package-lock.json') as unknown as { version: string; packages: Record<string, { version?: string }> };
  lock.version = arg;
  for (const p of ['', 'apps/web', 'packages/engine', 'evals']) if (lock.packages[p]) lock.packages[p].version = arg;
  write('package-lock.json', JSON.stringify(lock, null, 2) + '\n');
  console.log(`Prepared ${arg} (was ${current}). Read CHANGELOG.md once more, then:\n`);
  console.log(`git add CHANGELOG.md package-lock.json ${PACKAGES.join(' ')}`);
  console.log(`git commit -m "chore(release): v${arg}"`);
  console.log(`git tag -a v${arg} -m "v${arg}"`);
  console.log('git push --follow-tags');
} else {
  console.error('Usage: npm run release -- prepare <version> | check <tag>');
  process.exit(2);
}
