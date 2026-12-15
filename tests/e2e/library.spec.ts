import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { NAS, toneFlac } from './fixtures.ts';
import { clearSharedPlaylists, mockCatalog, pair, pick, shown } from './helpers.ts';

test.beforeEach(() => clearSharedPlaylists());

/** The library on the first screen: the NAS's albums and artists, its search, and this device's songs by album. */

const tiles = (page: import('@playwright/test').Page) => page.locator('.library .tile .tile-title');
const rows = (page: import('@playwright/test').Page) => page.locator('.library .songlist .song');
const albumUrl = '/album/Music/Midori%20Vale/Night%20Market';

// One pairing serves these tests: the NAS allows only so many pairings in ten minutes.
let pairing = '';
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await pair(page, 'Library test');
  pairing = await page.evaluate(() => localStorage.getItem('taiko:nas') ?? '');
  await page.close();
});
async function openPaired(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript((saved) => localStorage.setItem('taiko:nas', saved), pairing);
  await page.goto('/');
  await expect(page.getByText('Paired with Test NAS as Library test.')).toBeVisible();
}

test('lists the NAS albums, opens one at its own address and plays from it', async ({ page }) => {
  await mockCatalog(page);
  await openPaired(page);

  // By artist, as the NAS sends them. An album without a picture shows the first character of its name.
  await expect(tiles(page)).toHaveText(['Night Market', '引き潮']);
  await expect(page.locator('.library .tile .tile-detail')).toHaveText(['Midori Vale, 2026', 'Tin Harbor, 2024']);
  await expect(page.locator('.library .tile').nth(1).locator('.cover.blank')).toHaveText('引');
  await expect(page.locator('.library-foot')).toContainText('2 albums by 2 artists on Test NAS.');

  await page.getByLabel('Order of the albums').selectOption('year');
  await expect(tiles(page)).toHaveText(['Night Market', '引き潮']);
  await page.getByLabel('Order of the albums').selectOption('title');
  await expect(tiles(page)).toHaveText(['引き潮', 'Night Market']); // by its reading, Hikishio

  await tiles(page).filter({ hasText: 'Night Market' }).click();
  await expect(page).toHaveURL(albumUrl);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Night Market');
  await expect(page.locator('.sleeve-facts')).toHaveText('2026, 3 songs, 1 min, 16-bit 22.05 kHz');
  await expect(page.locator('.sleeve .cover')).toHaveJSProperty('complete', true);
  await expect(rows(page).locator('.song-title')).toHaveText(['Paper Lanterns', '港の灯', 'untagged']);
  // A song by someone other than the album's artist says so; a title in another script has its reading.
  await expect(rows(page).nth(1).locator('.song-detail')).toHaveText('Minato no Akari, Harbour Lights');

  // Choosing a song shows its lyrics; Library goes back to the album, and so does the browser's back button.
  await rows(page).first().click();
  await expect(page).toHaveURL('/nas/play/Music/Midori%20Vale/Night%20Market/2%20-%20lanterns.flac');
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  await expect(page.locator('.play')).toHaveText('Pause');
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Library' }).click();
  await expect(page).toHaveURL(albumUrl);
  await expect(rows(page).first()).toHaveAttribute('aria-current', 'true');
  await page.goBack();
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  await page.goBack();
  await expect(page).toHaveURL(albumUrl);

  // The next song comes on without leaving the library.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(page).toHaveURL(albumUrl);

  // An album's address opens it again, and its artist leads to their albums.
  await page.reload();
  await expect(rows(page)).toHaveCount(3);
  await page.locator('.sleeve-artist').getByRole('button', { name: 'Midori Vale' }).click();
  await expect(page).toHaveURL('/artist/Midori%20Vale');
  await expect(tiles(page)).toHaveText(['Night Market']);
  await page.getByRole('button', { name: 'Library', exact: true }).first().click();
  await expect(page).toHaveURL('/');
  await page.getByRole('tab', { name: 'Artists' }).click();
  await expect(page.locator('.names .name-row-title')).toHaveText(['Midori Vale', 'Tin Harbor']);
});

test('searches albums, artists and songs by any of their names, and adds an album to a playlist', async ({ page }) => {
  await openPaired(page);
  const search = page.getByLabel('Search your library');

  await search.fill('hikishio');
  await expect(tiles(page)).toHaveText(['引き潮']);
  await search.fill('low tide');
  await expect(tiles(page)).toHaveText(['引き潮']);
  await search.fill('harbour lights');
  await expect(rows(page).locator('.song-title')).toHaveText(['港の灯']);
  await search.fill('zzzz');
  await expect(page.getByText('Nothing in your library matches.')).toBeVisible();

  await search.fill('lanterns');
  await rows(page).first().click();
  await expect(page.locator('.now-title')).toContainText('Paper Lanterns');
  await expect(page.locator('.lyrics .line')).toHaveCount(3);

  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Library' }).click();
  await search.fill('');
  await tiles(page).filter({ hasText: '引き潮' }).click();
  await expect(page.locator('.sleeve-other')).toHaveText('Hikishio, Low Tide');
  await page.getByRole('button', { name: 'More for this album' }).click();
  await page.getByLabel('Name for a new playlist').fill('Shore');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Shore' })).toContainText('Made Shore with 1 song.');
  await page.locator('.crumbs').getByRole('button', { name: 'Library' }).click();
  await page.getByRole('tab', { name: 'Playlists' }).click();
  await expect(page.locator('.shelf .tile-title')).toContainText(['Shore']);
});

test('finds a song by a line of its lyrics, and plays it from that line', async ({ page }) => {
  await openPaired(page);
  const search = page.getByLabel('Search your library');
  const found = page.getByRole('region', { name: 'In the lyrics' });

  // By the translation: the line as it is sung, and the form the words were found in.
  await search.fill('see you tomorrow');
  await expect(found.locator('.song')).toHaveCount(1);
  await expect(found.locator('.song-title')).toContainText('Paper Lanterns');
  await expect(found.locator('.match-line')).toHaveText('また明日');
  await expect(found.locator('.match-form')).toHaveText('See you tomorrow');
  await expect(found.locator('.song-meta')).toHaveText('0:30');
  await expect(page.getByText('Nothing in your library matches.')).toHaveCount(0);
  // By the romanization, and by the words as written (which need no second form).
  await search.fill('wataru yoru');
  await expect(found.locator('.match-line')).toHaveText('夜を 渡る');
  await expect(found.locator('.match-form')).toHaveText('yoru o wataru');
  await search.fill('夜を渡る');
  await expect(found.locator('.match-line')).toHaveText('夜を 渡る');
  await expect(found.locator('.match-form')).toHaveCount(0);
  // A song found by its name isn't listed a second time for its lyrics.
  await search.fill('lanterns');
  await expect(rows(page).locator('.song-title')).toHaveText(['Paper Lanterns']);
  await expect(found).toHaveCount(0);
  await search.fill('zzzz');
  await expect(page.getByText('Nothing in your library matches. Search looks at the names of songs, albums and artists, in any of their spellings, and at lyrics.')).toBeVisible();

  // Pressing it plays the song from the line, with the lyrics showing.
  await search.fill('see you tomorrow');
  await found.locator('.song').click();
  await expect(page.locator('.now-title')).toContainText('Paper Lanterns');
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  await expect(page.locator('.play')).toHaveText('Pause');
  await expect.poll(() => shown(page)).toBeGreaterThan(29.4);
  expect(await shown(page)).toBeLessThan(34);
  await expect(page.locator('.lyrics .line[data-state="active"]')).toContainText('また明日');
});

test("an artist's page: their albums, most played, appearances and playlists, and playing them all", async ({ page }) => {
  await mockCatalog(page);
  await openPaired(page);
  const head = page.locator('.library-head');
  const region = (name: string) => page.locator('.library').getByRole('region', { name, exact: true });
  const title = page.locator('.now-title');

  // A playlist of the listener's with a song of theirs in it.
  await tiles(page).filter({ hasText: '引き潮' }).click();
  await page.getByRole('button', { name: 'More for this album' }).click();
  await page.getByLabel('Name for a new playlist').fill('Tides');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Tides' })).toContainText('Made Tides with 1 song.');

  await page.locator('.sleeve-artist').getByRole('button', { name: 'Tin Harbor' }).click();
  await expect(page).toHaveURL(/\/artist\/Tin%20Harbor$/);
  await expect(head.getByRole('heading', { name: 'Tin Harbor' })).toBeVisible();
  await expect(region('Albums').locator('.tile-title')).toHaveText(['引き潮']);
  await expect(region('In your playlists').locator('.name-row-title')).toHaveText(['Tides']);
  await expect(region('Appears on')).toHaveCount(0);

  // Play starts everything by them; heard past its half, the song is their most played.
  await head.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(title).toContainText('Shoals');
  await expect(page.locator('.play')).toHaveText('Pause');
  await expect.poll(() => shown(page), { timeout: 15_000 }).toBeGreaterThan(5);
  await page.locator('.play').click();
  await page.goto('/artist/Tin%20Harbor');
  await expect(region('Most played').locator('.song-title')).toHaveText(['Shoals']);
  await expect(region('Most played').locator('.song-meta')).toHaveText([/^\d+ plays?, 0:08$/]);
  // A song there plays, with the rest of theirs as its queue.
  await region('Most played').locator('.song').click();
  await expect(page.locator('.play')).toHaveText('Pause');
  await page.locator('.play').click();
  await page.goBack();

  // Shuffle turns shuffle on and starts.
  await expect(page.locator('.bar').getByRole('button', { name: 'Shuffle' })).toHaveAttribute('aria-pressed', 'false');
  await head.getByRole('button', { name: 'Shuffle', exact: true }).click();
  await expect(page.locator('.bar').getByRole('button', { name: 'Shuffle' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.play')).toHaveText('Pause');
  await page.locator('.play').click();
  await page.locator('.bar').getByRole('button', { name: 'Shuffle' }).click();

  // The playlist opens from the page.
  await page.goBack();
  await region('In your playlists').getByRole('button', { name: 'Tides' }).click();
  await expect(page.locator('.songs')).toContainText('Shoals');

  // An artist with songs only on someone else's album: the album is where they appear. Their name is in the
  // address as written.
  const guest = '緑の谷';
  await page.goto(`/artist/${encodeURIComponent(guest)}`);
  await expect(head.getByRole('heading', { name: guest })).toBeVisible();
  await expect(region('Appears on').locator('.tile-title')).toHaveText(['Night Market']);
  await expect(region('Albums')).toHaveCount(0);
  await expect(page.getByText('The library has no albums by this artist.')).toHaveCount(0);
  await head.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(title).toContainText('港の灯');
  await page.locator('.play').click();

  // Someone the library doesn't know.
  await page.goto('/artist/Nobody%20At%20All');
  await expect(page.getByText('The library has nothing by this artist.')).toBeVisible();
  await expect(head.getByRole('button', { name: 'Play', exact: true })).toHaveCount(0);
});

test('with a NAS from before lyrics were searched and artists listed, the library works as it did', async ({ page }) => {
  await page.route('**/library/artist?*', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not-found"}' }));
  await page.route('**/library/search?*', async (route) => {
    const reply = await route.fetch();
    const { lyrics: _lyrics, ...old } = await reply.json();
    await route.fulfill({ response: reply, json: old });
  });
  await openPaired(page);
  const search = page.getByLabel('Search your library');
  await search.fill('see you tomorrow');
  await expect(page.getByText('Nothing in your library matches.')).toBeVisible();
  await search.fill('lanterns');
  await expect(rows(page).locator('.song-title')).toHaveText(['Paper Lanterns']);
  await search.fill('');

  await page.getByRole('tab', { name: 'Artists' }).click();
  await page.getByRole('button', { name: 'Midori Vale' }).click();
  await expect(tiles(page)).toHaveText(['Night Market']);
  await expect(page.locator('.library-head').getByRole('button', { name: 'Play', exact: true })).toHaveCount(0);
  await expect(page.locator('.library').getByRole('region', { name: 'Most played' })).toHaveCount(0);
  await tiles(page).first().click();
  await expect(rows(page)).toHaveCount(3);
});

test('finds an album added to the NAS when asked to look for new music', async ({ page }) => {
  test.setTimeout(90_000);
  await openPaired(page);
  await expect(tiles(page)).toHaveCount(2);
  const added = path.join(NAS.library, 'Tin Harbor', 'Second Wind');
  try {
    mkdirSync(added, { recursive: true });
    writeFileSync(path.join(added, '1 - gust.flac'), toneFlac({ seconds: 4, title: 'Gust', artist: 'Tin Harbor', album: 'Second Wind', track: 1, tags: ['DATE=2025'] }));
    await page.getByRole('button', { name: 'Look for new music' }).click();
    await expect(tiles(page)).toHaveText(['Night Market', '引き潮', 'Second Wind']);
  } finally {
    rmSync(added, { recursive: true, force: true });
  }
  // The NAS takes one request to look again every ten seconds from a device. This one puts the library back.
  await page.waitForTimeout(10_500);
  await page.getByRole('button', { name: 'Look for new music' }).click();
  await expect(tiles(page)).toHaveText(['Night Market', '引き潮']);
});

test('groups the songs picked on this device by album', async ({ page }) => {
  const song = (n: number, album: string) => ({ name: `Song ${n}.flac`, content: toneFlac({ seconds: 5, title: `Song ${n}`, artist: 'Midori Vale', album, track: n }) });
  await page.goto('/');
  await pick(page, 'Choose files', [song(1, 'Short Songs'), song(2, 'Short Songs'), song(3, 'Long Nights')]);
  await expect(page).toHaveURL('/playing');
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Library' }).click();
  await expect(page.getByRole('heading', { name: 'On this device', exact: true })).toBeVisible();
  await expect(tiles(page)).toHaveText(['Long Nights', 'Short Songs']);
  await tiles(page).filter({ hasText: 'Short Songs' }).click();
  await expect(rows(page).locator('.song-title')).toHaveText(['Song 1', 'Song 2']);
  await rows(page).nth(1).click();
  await expect(page.locator('.now-title')).toHaveText('Song 2');
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
});

test('remembers which shelf was showing', async ({ page }) => {
  await openPaired(page);
  await page.getByRole('tab', { name: 'Artists' }).click();
  await expect(page.getByRole('tab', { name: 'Artists' })).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Artists' })).toHaveAttribute('aria-selected', 'true');
});
