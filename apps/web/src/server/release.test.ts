import { describe, expect, it } from 'vitest';
import { changelogSection, compareVersions, cutRelease, parseVersion, tagProblems } from './release';

const MD = `# Changelog

Intro.

## [Unreleased]

### Fixed
- A bug.

## [2.0.0] - 2026-12-31

### Added
- Everything.
`;

describe('versions', () => {
  it('parses semantic versions and nothing else', () => {
    expect(parseVersion('2.1.0')).toEqual({ major: 2, minor: 1, patch: 0, pre: null });
    expect(parseVersion('2.1.0-rc.1')).toEqual({ major: 2, minor: 1, patch: 0, pre: 'rc.1' });
    for (const bad of ['v2.1.0', '2.1', '02.1.0', '2.1.0-', 'latest']) expect(parseVersion(bad)).toBeNull();
  });

  it('orders them, with a pre-release before its release', () => {
    expect(compareVersions('2.0.1', '2.0.0')).toBeGreaterThan(0);
    expect(compareVersions('2.10.0', '2.9.9')).toBeGreaterThan(0);
    expect(compareVersions('3.0.0', '2.99.0')).toBeGreaterThan(0);
    expect(compareVersions('2.1.0-rc.1', '2.1.0')).toBeLessThan(0);
    expect(compareVersions('2.1.0', '2.1.0-rc.1')).toBeGreaterThan(0);
    expect(compareVersions('2.1.0-rc.10', '2.1.0-rc.9')).toBeGreaterThan(0);
    expect(compareVersions('2.1.0', '2.1.0')).toBe(0);
  });
});

describe('changelog', () => {
  it('reads a section up to the next one', () => {
    expect(changelogSection(MD, 'Unreleased')).toBe('### Fixed\n- A bug.');
    expect(changelogSection(MD, '2.0.0')).toBe('### Added\n- Everything.');
    expect(changelogSection(MD, '1.0.0')).toBeNull();
  });

  it('turns the Unreleased notes into a dated release and leaves Unreleased empty', () => {
    const md = cutRelease(MD, '2.0.1', '2027-01-05');
    expect(changelogSection(md, 'Unreleased')).toBe('');
    expect(changelogSection(md, '2.0.1')).toBe('### Fixed\n- A bug.');
    expect(md).toContain('## [2.0.1] - 2027-01-05');
    expect(changelogSection(md, '2.0.0')).toBe('### Added\n- Everything.');
  });

  it('refuses an empty Unreleased section, a version that is already there, or a bad version', () => {
    expect(() => cutRelease(cutRelease(MD, '2.0.1', '2027-01-05'), '2.0.2', '2027-01-06')).toThrow(/empty/);
    expect(() => cutRelease(MD, '2.0.0', '2027-01-05')).toThrow(/already has/);
    expect(() => cutRelease(MD.replace('## [Unreleased]', '## Next'), '2.0.1', '2027-01-05')).toThrow(/no "## \[Unreleased\]"/);
    expect(() => cutRelease(MD, 'v2.0.1', '2027-01-05')).toThrow(/not a version/);
  });
});

describe('tagProblems', () => {
  const same = { 'package.json': '2.0.0', 'apps/web/package.json': '2.0.0' };
  it('passes a tag that matches every package and a dated changelog section', () => {
    expect(tagProblems('v2.0.0', same, MD)).toEqual([]);
  });

  it('lists every disagreement', () => {
    expect(tagProblems('2.0.0', same, MD)).toEqual(['"2.0.0" is not a release tag (expected v<major>.<minor>.<patch>, e.g. v2.1.0)']);
    expect(tagProblems('v2.0.0', { ...same, 'apps/web/package.json': '1.9.0' }, MD)).toEqual(['apps/web/package.json has version 1.9.0, not 2.0.0']);
    expect(tagProblems('v2.0.1', { 'package.json': '2.0.1' }, MD)).toEqual(['CHANGELOG.md has no "## [2.0.1]" section']);
    expect(tagProblems('v2.0.0', same, MD.replace('### Added\n- Everything.', ''))).toEqual(['the 2.0.0 section of CHANGELOG.md is empty']);
    expect(tagProblems('v2.0.0', same, MD.replace(' - 2026-12-31', ''))).toEqual(['the 2.0.0 heading in CHANGELOG.md has no date']);
  });
});
