import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readBuildInfo } from './build-info.ts';

describe('readBuildInfo', () => {
  const outside = mkdtempSync(path.join(tmpdir(), 'taiko-build-'));
  afterAll(() => rmSync(outside, { recursive: true, force: true }));

  it('is an unknown 0.0.0 build outside a repository, as from a downloaded copy of the sources', () => {
    expect(readBuildInfo({ cwd: outside, env: {} })).toEqual({ version: '0.0.0', channel: 'dev', commit: 'unknown', commitsSince: 0 });
  });

  it('takes the channel from TAIKO_CHANNEL, and anything else for a build made by hand', () => {
    expect(readBuildInfo({ cwd: outside, env: { TAIKO_CHANNEL: 'beta' } }).channel).toBe('beta');
    expect(readBuildInfo({ cwd: outside, env: { TAIKO_CHANNEL: 'stable' } }).channel).toBe('stable');
    expect(readBuildInfo({ cwd: outside, env: { TAIKO_CHANNEL: 'nightly' } }).channel).toBe('dev');
  });

  it('reads this checkout', () => {
    const build = readBuildInfo({ env: {} });
    expect(build.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(build.commit).toMatch(/^[0-9a-f]{7}/);
  });
});
