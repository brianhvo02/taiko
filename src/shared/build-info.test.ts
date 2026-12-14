import { describe, expect, it } from 'vitest';
import { buildOf, changelogUrl, formatBuild, isBuildInfo, parseDescribe } from './build-info';
import type { BuildInfo } from './build-info';

const build = (channel: BuildInfo['channel']): BuildInfo => ({ version: '1.2.0', channel, commit: '62b33ff', commitsSince: 12 });

describe('parseDescribe', () => {
  it('reads the version, the commits since and the commit from git describe', () => {
    expect(parseDescribe('v1.2.0-12-g62b33ff', 'x')).toEqual({ version: '1.2.0', commit: '62b33ff', commitsSince: 12 });
    expect(parseDescribe('v1.2.0-0-g62b33ff\n', 'x')).toEqual({ version: '1.2.0', commit: '62b33ff', commitsSince: 0 });
  });

  it('marks a build made from uncommitted changes', () => {
    expect(parseDescribe('v1.2.0-12-g62b33ff-dirty', 'x').commit).toBe('62b33ff-dirty');
  });

  it('is 0.0.0 at the commit it was given when there is no release tag to describe from', () => {
    expect(parseDescribe(null, 'abc1234')).toEqual({ version: '0.0.0', commit: 'abc1234', commitsSince: 0 });
    expect(parseDescribe('nonsense', 'abc1234')).toEqual({ version: '0.0.0', commit: 'abc1234', commitsSince: 0 });
  });
});

describe('formatBuild', () => {
  it('shows a stable build as its version, and the others with their channel and commit', () => {
    expect(formatBuild(build('stable'))).toBe('1.2.0');
    expect(formatBuild(build('beta'))).toBe('1.2.0 beta · 12 since · 62b33ff');
    expect(formatBuild(build('dev'))).toBe('1.2.0 dev · 62b33ff');
  });
});

describe('changelogUrl', () => {
  it('leads to the release for a stable build, and to the changelog on main otherwise', () => {
    expect(changelogUrl(build('stable'))).toBe('https://github.com/brianhvo02/taiko/releases/tag/v1.2.0');
    expect(changelogUrl(build('beta'))).toBe('https://github.com/brianhvo02/taiko/blob/main/CHANGELOG.md');
    expect(changelogUrl(build('dev'))).toBe('https://github.com/brianhvo02/taiko/blob/main/CHANGELOG.md');
  });
});

describe('isBuildInfo and buildOf', () => {
  it('know a build from what is not one', () => {
    expect(isBuildInfo(build('beta'))).toBe(true);
    for (const bad of [null, 'x', { ...build('dev'), channel: 'nightly' }, { ...build('dev'), version: 1 }, { ...build('dev'), commitsSince: '3' }, { version: '1.0.0' }]) expect(isBuildInfo(bad)).toBe(false);
  });

  it('fall back to an unknown dev build when the build left nothing', () => {
    expect(buildOf(build('stable'))).toEqual(build('stable'));
    expect(buildOf(undefined)).toEqual({ version: '0.0.0', channel: 'dev', commit: 'unknown', commitsSince: 0 });
  });
});
