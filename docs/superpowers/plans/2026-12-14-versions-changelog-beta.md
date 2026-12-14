# Versions, changelog and the beta channel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `main` deploys only the beta site; a release command cuts a version that deploys the live site; the player and the NAS say which build they are; a changelog collects what changes.

**Architecture:** A port of Seikou's system (`../seikou/scripts/release.ts`, `release-lib.ts`, `build-info.ts`, `packages/nas/src/build-info.ts`, `.github/workflows/release.yml`), cut down to what Taiko has: one `package.json`, one Pages site, no published server image. A build reads its version from `git describe` and its channel from `TAIKO_CHANNEL`.

**Tech Stack:** TypeScript run by Node 24 directly (no `tsx`), Vite and esbuild `define`, GitHub Actions, `gh`, Wrangler 4.148.0.

**Spec:** `docs/superpowers/specs/2026-12-14-versions-changelog-beta-design.md`. Read it with this plan; where both are silent, do as Seikou does.

## Global Constraints

- Work on a branch named `versions-and-beta`. It lands on `main` in one push, after the owner has seen it. Nothing here runs the real release.
- The first release is `1.0.0`. Before a tag exists a build's version is `0.0.0`.
- Channels: `stable`, `beta`, `dev`. Shown as `1.2.0` / `1.2.0 beta · 12 since · 62b33ff` / `1.2.0 dev · 62b33ff`.
- No new dependency. Files under `scripts/` import each other with the `.ts` extension; everywhere else relative imports have none.
- The server has no runtime dependencies. `src/shared/` touches neither the DOM nor Node.
- TypeScript is strict with `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax`.
- UI copy is plain, in sentence case. Tests use made-up names.
- Commit messages: `Versions: <what>`, ending with the session's attribution lines.
- Each task ends with `npm test` and `npm run typecheck` clean.

## Review Focus

1. A checkout with no tags, a shallow checkout, or no git at all (a self-hoster's tarball): the build still succeeds and says `0.0.0`, with `unknown` for the commit outside a repository.
2. An older NAS that answers `GET me` without `server`: the player shows the NAS's name alone, with no "undefined".
3. A `CHANGELOG.md` whose Unreleased is empty, or with no Unreleased heading: the release command refuses with a reason and changes nothing.
4. A tag pushed by hand that doesn't match `package.json`, isn't the newest, or whose commit never passed CI: `release.yml` stops before deploying.
5. A manual CI run on `main` (`workflow_dispatch`): deploys beta, never production.

---

### Task 1: What a build knows

**Files:**
- Create: `src/shared/build-info.ts`, `src/shared/build-info.test.ts`
- Create: `scripts/build-info.ts`
- Modify: `vite.config.ts` (a `define`, and `scripts/**/*.test.ts` in the tests' `include`), `tsconfig.node.json` (include `scripts`), `src/vite-env.d.ts` or the nearest existing declarations file (declare the constant)
- Modify: `server/build.mjs` (the same `define`), `server/src/app.ts`, `server/src/main.ts`; delete `server/src/version.ts`
- Modify: `src/shared/api.ts` (`MeResponse`), `server/deploy/deploy.sh` (print the build)
- Test: `src/shared/build-info.test.ts`, `server/src/app.test.ts`

**Interfaces:**
- Produces, in `src/shared/build-info.ts` (ported from Seikou's `packages/nas/src/build-info.ts`):

```ts
export type BuildChannel = 'stable' | 'beta' | 'dev';
export interface BuildInfo { readonly version: string; readonly channel: BuildChannel; readonly commit: string; readonly commitsSince: number }
export function formatBuild(build: BuildInfo): string;
export function parseDescribe(describe: string | null, shortSha: string): { version: string; commit: string; commitsSince: number };
export function isBuildInfo(value: unknown): value is BuildInfo;
/** Where "What's new" leads: the release's page for a stable build, the changelog on main otherwise. */
export function changelogUrl(build: BuildInfo): string;
// stable: https://github.com/brianhvo02/taiko/releases/tag/v<version>
// otherwise: https://github.com/brianhvo02/taiko/blob/main/CHANGELOG.md
```

- `scripts/build-info.ts`: `readBuildInfo(opts?: { cwd?: string; env?: NodeJS.ProcessEnv }): BuildInfo`, as Seikou's, with `TAIKO_CHANNEL`.
- The build-time constant `__TAIKO_BUILD__: BuildInfo`, defined by both builds; under vitest (no define) code reads it through one helper that falls back to `{ version: '0.0.0', channel: 'dev', commit: 'unknown', commitsSince: 0 }`: `src/build.ts` exporting `BUILD` for the player, `server/src/build.ts` exporting `BUILD` for the server.
- `MeResponse.server?: { version: string; channel: BuildChannel; commit: string }`.
- `HealthResponse.version` stays a string: `BUILD.version`.

- [ ] **Step 1: Failing tests.** `build-info.test.ts`: `parseDescribe('v1.2.0-12-g62b33ff', 'x')` → `{ version: '1.2.0', commit: '62b33ff', commitsSince: 12 }`; with `-dirty` → commit `62b33ff-dirty`; `null` and `'nonsense'` → `{ version: '0.0.0', commit: 'x', commitsSince: 0 }`; `formatBuild` gives the three shapes in Global Constraints exactly; `changelogUrl` gives the two addresses above; `isBuildInfo` refuses a wrong channel. `app.test.ts`: `GET me` carries `server` with a `version`, `channel: 'dev'` and a `commit`; `GET health` answers `version: '0.0.0'` under test.
- [ ] **Step 2:** Run `npx vitest run src/shared/build-info.test.ts server/src/app.test.ts`; the new cases fail.
- [ ] **Step 3: Implement.** The server logs `formatBuild(BUILD)` at start in place of `VERSION`. `deploy.sh` prints the build it ships after bundling.
- [ ] **Step 4:** Run the tests, `npm run typecheck`, `npm run build` and `npm run server:build`; all pass. Run `node server/dist/server.mjs` far enough to see the start line name a `dev` build (or check the bundle holds the commit).
- [ ] **Step 5:** Commit: `Versions: a build knows its version, channel and commit`.

### Task 2: The version in the player

**Files:**
- Modify: `src/ui/TransportBar.tsx` (foot of Options), `src/ui/StartScreen.tsx` (foot), the place the player names its NAS (find it from `MeResponse`/`serverName` use in `src/ui/`), `src/nas/client.ts` and `src/player/store.ts` (carry `server` from `GET me` into the snapshot), `src/ui/styles.css`
- Test: `tests/e2e/state.spec.ts`

**Interfaces:**
- Consumes: `BUILD`, `formatBuild`, `changelogUrl`, `MeResponse.server` (Task 1).
- Produces: a shared `<BuildLine />` component (`src/ui/BuildLine.tsx`): `Taiko {formatBuild(BUILD)}` and a link `What's new` to `changelogUrl(BUILD)`, opening in a new tab. Beside the NAS's name: `, server {version}` with ` beta`/` dev` after it when the channel isn't stable; nothing when the NAS sent no `server`.

- [ ] **Step 1: Failing browser test**, "the player says which build it is, and which the NAS is": open Options and expect text matching `/^Taiko \d+\.\d+\.\d+ dev · /` and a link named `What's new` whose `href` is `https://github.com/brianhvo02/taiko/blob/main/CHANGELOG.md`; the start screen shows the same line; after pairing, the NAS's name is followed by text matching `/server \d+\.\d+\.\d+/`.
- [ ] **Step 2:** Run it in Chromium; it fails.
- [ ] **Step 3: Implement.** Quiet text (`var(--quiet)`, small), no new colour.
- [ ] **Step 4:** Run the test, `npm test`, `npm run typecheck`; all pass.
- [ ] **Step 5:** Commit: `Versions: the player shows its build and the NAS's`.

### Task 3: The release command

**Files:**
- Create: `scripts/release-lib.ts`, `scripts/release-lib.test.ts`, `scripts/release.ts`
- Modify: `package.json` (`"release": "node scripts/release.ts"`)

**Interfaces:**
- Produces, ported from Seikou's `scripts/release-lib.ts` with the same names and behaviour: `ReleaseError`, `compareVersions`, `newestVersion`, `unreleasedNotes`, `cutChangelog`, `sectionOf`, `backMergeChangelog`, `setVersion`, `checkFinishable`. `versionFiles` is dropped: the one file is the root `package.json`, and `VERSION_PATHS` is `['CHANGELOG.md', 'package.json', 'package-lock.json']`.
- `scripts/release.ts`: Seikou's, with the same flags (`--dry-run`, `--finish`, `--yes`), the same checks in the same order, the same messages.

- [ ] **Step 1: Failing tests** in `release-lib.test.ts`, ported from Seikou's `scripts/release-lib.test.ts` (find it beside the library), minus the `versionFiles` cases; all names made up. They must cover: version comparison and a non-version; the newest of mixed tags; Unreleased notes; cutting (the new section, the empty Unreleased left behind, refusing an empty Unreleased, a missing Unreleased and a version already present); a version's section; the patch back-merge; `setVersion` leaving the rest of the text alone.
- [ ] **Step 2:** Run `npx vitest run scripts/release-lib.test.ts`; it fails (no module).
- [ ] **Step 3: Implement** both files.
- [ ] **Step 4:** Run the tests and `npm run typecheck`. Run `npm run release -- 1.0.0 --dry-run` on this branch and read that it refuses with "release from main or release/<x.y>" and changes nothing (`git status` clean).
- [ ] **Step 5:** Commit: `Versions: the release command`.

### Task 4: The changelog and the notes

**Files:**
- Create: `CHANGELOG.md`
- Modify: `CLAUDE.md` (Commands: `npm run release`; Deploys: the two channels, the release, the `APP_URL` note; the changelog rule; the `scripts/` import exception; `src/shared/build-info.ts` in Architecture), `docs/self-hosting.md` (`APP_URL` with both sites; how to see which build a NAS runs)

**Interfaces:**
- Consumes: the changelog shape `release-lib.ts` reads (Task 3).

- [ ] **Step 1:** Write `CHANGELOG.md`: Seikou's preamble adapted (stable is `https://taiko-player.pages.dev`, beta is `https://beta.taiko-player.pages.dev`, the NAS server is built from a checkout), then `## Unreleased` holding the 1.0.0 notes: about a dozen lines under `### Added` saying what Taiko does today, by area (timed lyrics filling word by word, device files, the NAS library and search, playlists and sharing, favourites and history, remote control and listening together, casting, offline albums, volume levelling, crossfade and gapless, furigana and lyric size, the floating lyrics window), written from `CLAUDE.md` and the player itself; and `### For self-hosters` with one line on the Apple Music groundwork and one on `APP_URL` taking the beta site.
- [ ] **Step 2:** Check it against the library: `node -e` importing `scripts/release-lib.ts` and printing `unreleasedNotes` and `cutChangelog(text, '1.0.0', '2026-12-14')` gives the notes and a well-formed file.
- [ ] **Step 3:** Update `CLAUDE.md` and `docs/self-hosting.md`.
- [ ] **Step 4:** `npm test`, `npm run typecheck`.
- [ ] **Step 5:** Commit: `Versions: the changelog, with what Taiko does at 1.0.0`.

### Task 5: The workflows

**Files:**
- Modify: `.github/workflows/ci.yml`
- Create: `.github/workflows/release.yml`

**Interfaces:**
- Consumes: `TAIKO_CHANNEL` (Task 1), `sectionOf` through the changelog (Task 3).

- [ ] **Step 1: `ci.yml`.** Triggers: `push` to `main` and `release/**`, `pull_request`, `workflow_dispatch`. The deploy job runs only for `refs/heads/main` on a push or a manual run; it checks out with `fetch-depth: 0` (and `filter: blob:none`), builds with `TAIKO_CHANNEL: beta`, and deploys `--branch=beta`. Its concurrency group becomes `deploy-pages-beta`. Comments say what each channel is.
- [ ] **Step 2: `release.yml`**, from Seikou's, on tags `v*`, concurrency group `release` never cancelled: a `gate` job (tag equals `package.json`'s version; is the newest `v*` tag; the commit has a successful `ci.yml` run), a `site` job (full-history checkout, Node 24, npm 11.19.0, `npm ci`, `npm run build` with `TAIKO_CHANNEL: stable`, `test -f dist/index.html`, Wrangler 4.148.0 `pages deploy dist --project-name=taiko-player --branch=main`, concurrency group `deploy-pages-stable`), and a `github-release` job (`contents: write`; the version's changelog section as the notes, through `gh release create`).
- [ ] **Step 3:** Validate both files parse (`node -e` with a YAML check isn't available without a dependency: use `gh workflow view` after the push, and read each file against Seikou's side by side now). Confirm no step in `ci.yml` can deploy `--branch=main`.
- [ ] **Step 4:** `npm test`, `npm run typecheck`, `npm run test:e2e`.
- [ ] **Step 5:** Commit: `Versions: main deploys beta, a release tag deploys the live site`.

## After the last task

Not part of any task, and each needs the owner's word: push the branch to `main`; watch the beta deploy; run `npm run release -- 1.0.0 --dry-run` and show its output; run the real release.
