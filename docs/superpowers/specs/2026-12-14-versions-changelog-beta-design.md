# Versions, a changelog and the beta channel

Modelled on Seikou's (`../seikou/docs/superpowers/specs/2026-12-02-versioning-and-beta-design.md`, and its `scripts/release.ts`, `scripts/release-lib.ts`, `scripts/build-info.ts`, `.github/workflows/release.yml`). Where this document is silent, do as Seikou does.

## Why

Every push to `main` goes straight to the live player that the owner's family and friends use. Nothing has a version: `package.json` and `server/src/version.ts` say `0.1.0` and are kept in step by hand, there are no tags, and nobody can tell which build a device or the NAS runs. The owner wants what Seikou has: a place to try changes before everyone gets them, versions, and a changelog.

## Goals

- A push to `main` that passes CI reaches only the beta site. The live site changes only when the owner releases.
- One command cuts a release.
- The player and the NAS server each say which version and channel they run.
- `CHANGELOG.md` collects user-facing changes as they land; a release turns its Unreleased section into that version's notes and a GitHub Release.

## Non-goals

- Version bumps computed from commit messages. The owner picks the number.
- A published server image. The NAS server is still built from a checkout (`npm run server:deploy`, or `docker compose` for a self-hoster); it only learns its version.
- Update prompts, or the app asking GitHub whether a newer version exists.
- A changelog page inside the player. The player links to the changelog on GitHub (the repository is public).

## Anti-goals

- The live site getting a beta build by accident.
- A release whose commit never passed CI.
- Losing data: browser storage and pairings stay where they are on both sites, and the NAS's `DATA_DIR` is untouched.

## Approaches

- **A. `main` is beta; a release is a tag (chosen).** Day-to-day work is unchanged; `npm run release` cuts stable. It is what Seikou does, so the owner has one way of working across both projects.
- **B. A changelog and tags only, with `main` still deploying the live site (rejected by the owner).** Nothing to try a change on first.
- **C. A long-lived `beta` branch with `main` as stable (rejected).** Two branches to keep in step; Seikou tried it and the branch drifted.

## Decided with the owner

- The full Seikou model: beta and stable channels, versions, a changelog.
- The first release is **1.0.0**.

## Design

### Channels

| | Beta | Stable |
|---|---|---|
| Comes from | each push to `main` that passes CI | a tag `v<version>` cut by the release command |
| Site | `https://beta.taiko-player.pages.dev` (Pages branch alias `beta`) | `https://taiko-player.pages.dev` (Pages production, `--branch=main`) |

- The beta site is its own origin, so it has its own browser storage and its own pairing. A NAS answers only the sites in its `APP_URL`, which already takes several, comma-separated; pairing links open the first. The owner adds the beta address there to use beta with their library: `APP_URL=https://taiko-player.pages.dev/,https://beta.taiko-player.pages.dev/`. `docs/self-hosting.md` and `CLAUDE.md` say so.
- `ci.yml` stops running and deploying for a `beta` branch (there is none on the remote). It runs, without deploying, on `release/*` branches too (see A patch to stable).
- `preview.yml` (any other branch, by hand) is unchanged.

### Version numbers

- One version for the repository: the root `package.json`. `server/src/version.ts` goes; nothing is kept in step by hand.
- Semantic versioning. The owner picks major, minor or patch at each release from the Unreleased notes the command shows.
- A build knows `version` (the newest `v*` tag's number), `channel` (`stable`, `beta`, or `dev` for a local build and for `server:deploy`), `commit` (short sha, `-dirty` with uncommitted changes) and `commitsSince` (commits since that tag). They come from `git describe --tags --long --match 'v*'` at build time, and the channel from `TAIKO_CHANNEL`. Before the first tag exists the version is `0.0.0`. CI checks out full history for it.
- The release commit's own beta build is made before its tag exists, so beta reads the previous version (`0.0.0` after the first release) until the next push to `main`. As in Seikou; accepted.
- Shown as `1.2.0` (stable), `1.2.0 beta · 12 since · 62b33ff` (beta), `1.2.0 dev · 62b33ff` (dev).
- `src/shared/build-info.ts` holds the `BuildInfo` type, `parseDescribe` and the formatting (pure, tested; used by the player and the server). `scripts/build-info.ts` runs git. The player gets the values through a Vite `define`, the server through an esbuild `define` in `server/build.mjs`.

### Where versions show

- **Player:** a line at the foot of Options (`ui/TransportBar.tsx`): the version as above, and a "What's new" link to the changelog on GitHub (the release's page on stable, `CHANGELOG.md` on `main` otherwise). The start screen shows the same line at its foot.
- **NAS server:** `GET me` (paired) adds `server: { version, channel, commit }`; a player treats its absence as an older server. `GET health` keeps its `version` field, now the build's version number. The server logs its version and channel at start. `server:deploy` prints which build it is shipping.
- **Player → NAS:** where the player shows which NAS it is paired with, it adds the server's version, for example "Test NAS, server 1.2.0". No note about mismatches: the two are released together and the contract already handles older servers route by route.

### The changelog

- `CHANGELOG.md` at the root, in the Keep a Changelog shape Seikou uses: a short preamble naming the two channels, `## Unreleased` on top, then `## <x.y.z> — <date>` per release, newest first, with **Added**, **Changed**, **Fixed** and **Removed** groups, and **For self-hosters** for a new setting or a step someone running a NAS must take.
- Written for people who use Taiko, in their terms: no refactors, tests or CI.
- Each user-facing change adds its line under Unreleased in the same commit. `CLAUDE.md` gains this rule, and the rule that a fix people need now needs a release.
- The first release's notes summarise what Taiko does at that version, by area, in a dozen or so lines. It is the first version anyone can refer to, not a history. The Apple Music work merged today (the ISRC tag, the lookup route, the link a playlist can carry, the guard, the "Linked to Apple Music" label) gets one line under For self-hosters and none under Added: a listener sees nothing of it until Ringobushi's side ships and writes a link (the controller's call).

### The release command

`npm run release -- <x.y.z>`, a port of Seikou's `scripts/release.ts` and `scripts/release-lib.ts` (same checks, same order, same `--dry-run`), run with Node's own TypeScript support so no dependency is added:

1. Refuses unless the tree is clean, on `main` (or `release/<x.y>` for a patch), up to date with `origin`, the version is greater than the newest `v*` tag, and Unreleased is not empty.
2. Refuses unless the CI run for `HEAD` concluded `success` (through `gh`).
3. Prints the Unreleased notes and the version, and asks for confirmation.
4. Moves Unreleased into `## <x.y.z> — <date>`, sets the version in `package.json` and the lockfile, and commits `release: <x.y.z>`.
5. Pushes that commit and waits for its CI run. Only when it succeeds does it tag `v<x.y.z>` (annotated, the notes as its message) and push the tag.
6. For a patch, brings the release back to `main` as Seikou's does.

The pure parts (comparing versions, moving Unreleased, finding a version's section) get unit tests, as in Seikou.

Node 24 runs `.ts` files itself but not extensionless relative imports, so files under `scripts/` import each other with the `.ts` extension, as `tests/e2e` already does: an exception to the repo's import rule, noted in `CLAUDE.md`. `scripts/` joins `tsconfig.node.json` and vitest's `include`.

### The release workflow

`.github/workflows/release.yml`, on a pushed tag `v*`:

1. Checks that the tag equals `package.json`'s version, is the newest `v*` tag, and that its commit had a successful CI run.
2. Builds the site with `TAIKO_CHANNEL=stable` and deploys it as Pages production (`--branch=main`), with the same pinned Wrangler as `ci.yml`.
3. Creates the GitHub Release from the changelog section.

It runs no tests. The NAS server is not deployed by it: the owner runs `npm run server:deploy` when a release needs the server, and the notes' For self-hosters group says when one does.

### Changes to `ci.yml`

- A push to `main` builds with `TAIKO_CHANNEL=beta` and deploys with `--branch=beta`. It no longer deploys production.
- Checkouts that build fetch full history and tags.
- The `beta` trigger goes; `release/*` is added (checks only).

### A patch to stable

As Seikou: only the newest release line is patched. The fix lands on `main` first with its changelog line; then `release/<x.y>` is branched from the tag, the fix cherry-picked, and `npm run release -- <x.y.z+1>` run there.

## Order of work, and the first release

1. On a branch: build info, the version lines in the player and on the NAS, `CHANGELOG.md` with the first release's notes under Unreleased, the release command and its tests, `release.yml`, and the `ci.yml` change.
2. The branch lands on `main` in one push, so the live site never shows a `0.0.0 dev` version line or a link to an unreleased changelog (the controller's call). From then on `main` reaches only beta, and the live site stays as it was until a release.
3. Straight after, with the owner's go-ahead: `npm run release -- 1.0.0`, which deploys stable. The owner adds the beta address to the NAS's `APP_URL` and runs `npm run server:deploy` when convenient.

## Testing

- Unit: `parseDescribe` and the formatting (a tag, commits since, dirty, no tag), the release library (as Seikou's tests), `GET me` carrying the server's build.
- Browser: the version line shows in Options and names the dev channel.
- The workflows can't be tested before they run. `npm run release -- 1.0.0 --dry-run` is run and read before the real one.

## Left to the builder

- The wording of the version line and where exactly it sits in Options and on the start screen, under the repo's copy and look rules.
- How `release.ts` talks to `gh`, and whether `gh release create` or an action makes the GitHub Release.
- Whether the browser test or a unit test covers the "What's new" link's address.
