/**
 * Which build of Taiko is running. The player and the NAS server each carry one, read from git when they are built
 * (`scripts/build-info.ts`), and the server tells paired devices its own. See
 * `docs/superpowers/specs/2026-12-14-versions-changelog-beta-design.md`.
 */

/** The channel a build was made for: `stable` from a release tag, `beta` from `main`, `dev` for anything built by hand. */
export type BuildChannel = 'stable' | 'beta' | 'dev';

/**
 * A build: the last release's version (`0.0.0` before the first), its channel, its commit (short hash, `-dirty` when
 * built from uncommitted changes, `unknown` outside a repository) and how many commits it is past that release.
 */
export interface BuildInfo {
  readonly version: string;
  readonly channel: BuildChannel;
  readonly commit: string;
  readonly commitsSince: number;
}

/** What a build is taken to be when nothing says: a test, or a bundle made without the build scripts. */
export const UNKNOWN_BUILD: BuildInfo = { version: '0.0.0', channel: 'dev', commit: 'unknown', commitsSince: 0 };

/** How a build is shown: `1.2.0` for stable, `1.2.0 beta · 12 since · 62b33ff` for beta, `1.2.0 dev · 62b33ff` for dev. */
export function formatBuild(build: BuildInfo): string {
  if (build.channel === 'stable') return build.version;
  if (build.channel === 'beta') return `${build.version} beta · ${build.commitsSince} since · ${build.commit}`;
  return `${build.version} dev · ${build.commit}`;
}

const DESCRIBE = /^v(\d+\.\d+\.\d+)-(\d+)-g([0-9a-f]+)(-dirty)?$/;

/**
 * The version, commit and commits since from `git describe --tags --long --match 'v*' --dirty` (`v1.2.0-12-g62b33ff`,
 * `-dirty` at the end for uncommitted changes). Null or an unreadable answer (no tag yet) is `0.0.0` at `shortSha`.
 */
export function parseDescribe(describe: string | null, shortSha: string): { version: string; commit: string; commitsSince: number } {
  const match = describe === null ? null : DESCRIBE.exec(describe.trim());
  if (!match) return { version: '0.0.0', commit: shortSha, commitsSince: 0 };
  return { version: match[1], commit: match[3] + (match[4] ?? ''), commitsSince: Number(match[2]) };
}

/** Whether `value` is a `BuildInfo`: for what a build defined, and for one read off the wire. */
export function isBuildInfo(value: unknown): value is BuildInfo {
  if (typeof value !== 'object' || value === null) return false;
  const build = value as Record<string, unknown>;
  return typeof build.version === 'string'
    && (build.channel === 'stable' || build.channel === 'beta' || build.channel === 'dev')
    && typeof build.commit === 'string'
    && typeof build.commitsSince === 'number';
}

/** The build a bundle was given, or the unknown one when it was given none. */
export const buildOf = (defined: unknown): BuildInfo => (isBuildInfo(defined) ? defined : UNKNOWN_BUILD);

const REPOSITORY = 'https://github.com/brianhvo02/taiko';

/** Where "What's new" leads: the release's own page for a stable build, the changelog on `main` otherwise. */
export function changelogUrl(build: BuildInfo): string {
  return build.channel === 'stable' ? `${REPOSITORY}/releases/tag/v${build.version}` : `${REPOSITORY}/blob/main/CHANGELOG.md`;
}
