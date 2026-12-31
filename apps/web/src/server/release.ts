// Versioned releases (Phase J release process, docs/RELEASING.md). Pure
// helpers for scripts/release.ts: semantic versions, the CHANGELOG.md
// sections (Keep a Changelog layout) and the checks a release tag must pass.

export interface Version {
  major: number;
  minor: number;
  patch: number;
  pre: string | null;
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function parseVersion(v: string): Version | null {
  const m = SEMVER.exec(v);
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ?? null } : null;
}

/** Negative when a < b. A pre-release (2.1.0-rc.1) comes before its release (2.1.0). */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new Error(`not a version: ${!x ? a : b}`);
  const d = x.major - y.major || x.minor - y.minor || x.patch - y.patch;
  if (d) return d;
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre.localeCompare(y.pre, 'en', { numeric: true });
}

const heading = (line: string) => /^## \[([^\]]+)\]/.exec(line)?.[1] ?? null;

/** The text under `## [name]` up to the next `## ` heading, trimmed; null when there is no such section. */
export function changelogSection(md: string, name: string): string | null {
  const lines = md.split('\n');
  const start = lines.findIndex((l) => heading(l) === name);
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  if (end < 0) end = lines.length;
  return lines
    .slice(start + 1, end)
    .join('\n')
    .trim();
}

/** Turns the Unreleased notes into the section for `version`, leaving an empty Unreleased section above it. */
export function cutRelease(md: string, version: string, date: string): string {
  if (!parseVersion(version)) throw new Error(`not a version: ${version}`);
  if (changelogSection(md, version) !== null) throw new Error(`CHANGELOG.md already has a section for ${version}`);
  const notes = changelogSection(md, 'Unreleased');
  if (notes === null) throw new Error('CHANGELOG.md has no "## [Unreleased]" section');
  if (!notes) throw new Error('the Unreleased section of CHANGELOG.md is empty: write what changed first');
  const lines = md.split('\n');
  const at = lines.findIndex((l) => heading(l) === 'Unreleased');
  return [...lines.slice(0, at + 1), '', `## [${version}] - ${date}`, ...lines.slice(at + 1)].join('\n');
}

/**
 * What is wrong with releasing `tag` (e.g. "v2.1.0"): every package must carry
 * that version, and CHANGELOG.md must have a dated, non-empty section for it.
 */
export function tagProblems(tag: string, versions: Record<string, string>, md: string): string[] {
  const version = tag.startsWith('v') ? tag.slice(1) : '';
  if (!parseVersion(version)) return [`"${tag}" is not a release tag (expected v<major>.<minor>.<patch>, e.g. v2.1.0)`];
  const problems = Object.entries(versions)
    .filter(([, v]) => v !== version)
    .map(([file, v]) => `${file} has version ${v}, not ${version}`);
  const notes = changelogSection(md, version);
  if (notes === null) problems.push(`CHANGELOG.md has no "## [${version}]" section`);
  else if (!notes) problems.push(`the ${version} section of CHANGELOG.md is empty`);
  else if (!new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\] - \\d{4}-\\d{2}-\\d{2}$`, 'm').test(md))
    problems.push(`the ${version} heading in CHANGELOG.md has no date`);
  return problems;
}
