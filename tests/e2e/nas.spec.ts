import { expect, test } from '@playwright/test';
import { expectInTime, invite, listen, mockCatalog, pair, seekTo, shown } from './helpers.ts';

/** The NAS server (started by playwright.config.ts with the library from start-nas.ts), through the player. */

test('pairs from an invite link, browses the folders and plays a song with its lyrics', async ({ page }) => {
  await mockCatalog(page);
  await pair(page);
  await listen(page);

  await page.getByRole('button', { name: 'Open from NAS' }).click();
  const panel = page.getByRole('complementary', { name: 'Songs' });
  const folders = panel.locator('.song.folder .song-title');
  const songs = panel.locator('.song:not(.folder)');
  const crumbs = panel.getByRole('navigation', { name: 'Folder' });

  await expect(folders).toHaveText(['Music']);
  await folders.first().click();
  await expect(folders).toHaveText(['Empty', 'Midori Vale', 'Tin Harbor']);
  await folders.nth(1).click();
  await expect(folders).toHaveText(['Night Market']);
  await folders.first().click();
  await expect(crumbs).toHaveText('All folders / Music / Midori Vale / Night Market');
  // Each folder has its own address.
  await expect(page).toHaveURL('/nas/folders/Music/Midori%20Vale/Night%20Market');

  // In file-name order ("2" before "10"), named by their tags; a file without tags keeps its file name, and
  // files that aren't songs are not listed.
  await expect(songs.locator('.song-title')).toHaveText(['Paper Lanterns', '港の灯', 'untagged']);
  // A title in another script has its reading and its English name under it.
  await expect(songs.nth(1).locator('.song-detail')).toHaveText('Minato no Akari, Harbour Lights');
  // The album's cover picture heads its folder.
  await expect(panel.locator('.album-name')).toHaveText('Night Market');
  await expect(panel.locator('.folder-cover')).toHaveJSProperty('complete', true);
  expect(await panel.locator('.folder-cover').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await expect(songs.locator('.song-lead')).toHaveText(['2', '10', '']);
  await expect(songs.first()).toContainText('Midori Vale, Night Market');
  await expect(songs.first()).toContainText('Lyrics, 0:50');
  await expect(songs.nth(1)).toContainText('0:20');

  await songs.first().click();
  const lines = page.locator('.lyrics .line');
  await expect(lines).toHaveCount(3);
  await expect(page.locator('.lyrics .roman')).toHaveCount(3);
  await expect(page.locator('.lyrics .translation')).toHaveCount(3);
  await expect(page.locator('.now-title')).toHaveText('紙の灯籠 (Paper Lanterns)');
  await expect(page.locator('.play')).toHaveText('Pause');
  await expect(page.locator('.seek-row output').last()).toHaveText('0:50');
  await expect(page.locator('.bar .art')).toHaveAttribute('src', /\/api\/cover\?path=Music%2FMidori%20Vale%2FNight%20Market&/);
  await expect(page).toHaveURL('/nas/play/Music/Midori%20Vale/Night%20Market/2%20-%20lanterns.flac');
  await expectInTime(page, 'streamed from the NAS');

  // A seek asks the server for audio that begins at that time.
  const fromAFrame = page.waitForRequest((request) => /\/audio\?.*[?&]at=\d+/.test(request.url()));
  await seekTo(page, 31);
  await fromAFrame;
  await expect.poll(() => shown(page)).toBeGreaterThan(30.7);
  await expectInTime(page, 'after seeking the stream to 31');
  await expect(lines.nth(2)).toHaveAttribute('data-state', 'active');
  await seekTo(page, 3);
  await expectInTime(page, 'after seeking the stream back to 3');

  // Next and Back walk the folder the song came from.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { name: '港の灯' })).toBeVisible();
  // Named from its tags: the Japanese name, then its reading and English name; and its Apple Music id links it.
  await expect(page.locator('.now-title')).toHaveText('港の灯 (Minato no Akari, Harbour Lights)');
  await expect(page.locator('.credit')).toHaveText('緑の谷 (Midori no Tani, Midori Vale)');
  await expect(page).toHaveURL('/nas/play/Music/Midori%20Vale/Night%20Market/10%20-%20harbour.flac');
  await page.getByRole('button', { name: 'Previous' }).click();
  await expect(page.locator('.now-title')).toContainText('紙の灯籠');
  await expect(page).toHaveURL('/nas/play/Music/Midori%20Vale/Night%20Market/2%20-%20lanterns.flac');

  // The browser's back button returns to the folder the song was chosen from, and the song plays on.
  await page.goBack();
  await expect(page).toHaveURL('/nas/folders/Music/Midori%20Vale/Night%20Market');
  await expect(crumbs).toHaveText('All folders / Music / Midori Vale / Night Market');
  await expect(page.locator('.play')).toHaveText('Pause');
  await page.goBack();
  await expect(page).toHaveURL('/nas/folders/Music/Midori%20Vale');
  await expect(folders).toHaveText(['Night Market']);
  await page.goForward();
  await expect(folders).toHaveCount(0);
  await expect(songs).toHaveCount(3);

  await crumbs.getByRole('button', { name: 'Music' }).click();
  await folders.first().click();
  await expect(panel.getByText('This folder has no songs or folders.')).toBeVisible();
});

test('says which build the NAS runs, once paired', async ({ page }) => {
  await pair(page, 'Build test');
  await expect(page.locator('.way.nas')).toContainText(/It runs Taiko server \d+\.\d+\.\d+ dev\./);
  await page.reload();
  await expect(page.locator('.way.nas')).toContainText(/It runs Taiko server \d+\.\d+\.\d+ dev\./);
});

test('keeps the pairing and the folder across a reload, and forgets the NAS when asked', async ({ page }) => {
  await pair(page, 'Reload test');
  await page.getByRole('button', { name: 'Open from NAS' }).click();
  const panel = page.getByRole('complementary', { name: 'Songs' });
  await panel.locator('.song.folder').first().click();
  await panel.locator('.song.folder', { hasText: 'Midori Vale' }).click();
  await expect(panel.getByRole('navigation', { name: 'Folder' })).toHaveText('All folders / Music / Midori Vale');

  // A reload opens the same address: the folder that was showing.
  await page.reload();
  await expect(panel.getByRole('navigation', { name: 'Folder' })).toHaveText('All folders / Music / Midori Vale');
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByText('Paired with Test NAS as Reload test.')).toBeVisible();
  // From the first screen, the panel reopens at the folder it showed last.
  await page.getByRole('button', { name: 'Open from NAS' }).click();
  await expect(page).toHaveURL('/nas/folders/Music/Midori%20Vale');
  await panel.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Forget this NAS' }).click();
  await expect(page.getByRole('button', { name: 'Pair', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('NAS address')).toBeVisible();
});

test('refuses a pairing code that was already used', async ({ page, browser }) => {
  const link = invite();
  await page.goto(link);
  await page.getByRole('dialog').getByRole('button', { name: 'Pair', exact: true }).click();
  await expect(page.getByText(/^Paired with Test NAS as /)).toBeVisible();

  const context = await browser.newContext();
  const second = await context.newPage();
  await second.goto(link);
  await second.getByRole('dialog').getByRole('button', { name: 'Pair', exact: true }).click();
  await expect(second.getByRole('alert')).toHaveText("That code didn't work. Ask the NAS owner for a new invite.");
  await context.close();
});

test('opens a link to a song, at the time it names, and a link to a folder', async ({ page }) => {
  await mockCatalog(page);
  await pair(page, 'Link test');

  await page.goto('/nas/play/Music/Midori%20Vale/Night%20Market/2%20-%20lanterns.flac?t=31');
  await listen(page);
  await expect(page.locator('.now-title')).toHaveText('紙の灯籠 (Paper Lanterns)');
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  // A page can't start sound by itself: the song waits, at the time the link names, for Play.
  const play = page.locator('.play');
  await expect(play).toHaveText('Play');
  await expect.poll(() => shown(page)).toBeGreaterThan(30.7);
  expect(await shown(page)).toBeLessThan(31.05);
  await play.click();
  await expectInTime(page, 'a link opened at 31 seconds');
  // Next walks the song's folder, as if it had been chosen there.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { name: '港の灯' })).toBeVisible();

  await page.goto('/nas/folders/Music/Midori%20Vale/Night%20Market');
  const panel = page.getByRole('complementary', { name: 'Songs' });
  await expect(panel.getByRole('navigation', { name: 'Folder' })).toHaveText('All folders / Music / Midori Vale / Night Market');
  await expect(panel.locator('.song:not(.folder)')).toHaveCount(3);
});

test('says so when a link names a folder or a song the NAS does not have', async ({ page }) => {
  await pair(page, 'Missing test');
  const panel = page.getByRole('complementary', { name: 'Songs' });

  await page.goto('/nas/folders/Music/No%20Such%20Folder');
  await expect(page.getByRole('status')).toContainText("The NAS doesn't have that folder any more.");
  await expect(panel.locator('.song.folder .song-title')).toHaveText(['Music']);
  await expect(page).toHaveURL('/nas/folders');

  // A song that is gone opens the folder it was in.
  await page.goto('/nas/play/Music/Midori%20Vale/Night%20Market/99%20-%20gone.flac');
  await expect(page.getByRole('status')).toContainText("The NAS doesn't have that song any more.");
  await expect(panel.getByRole('navigation', { name: 'Folder' })).toHaveText('All folders / Music / Midori Vale / Night Market');
  await expect(page).toHaveURL('/nas/folders/Music/Midori%20Vale/Night%20Market');
});

test('tells an unpaired device to ask for an invite when it opens a NAS link', async ({ page }) => {
  await page.goto('/nas/play/Music/Midori%20Vale/Night%20Market/2%20-%20lanterns.flac');
  await expect(page.getByRole('status')).toHaveText("This link is for a NAS this device isn't paired with. Ask its owner to send you an invite.");
  await expect(page).toHaveURL('/');
  await expect(page.getByLabel('NAS address')).toBeVisible();
});

test("a song without lyrics can use another song's lyrics, and stop", async ({ page }) => {
  await mockCatalog(page);
  await pair(page, 'Borrow test');
  await listen(page);
  const folder = '/nas/folders/Music/Midori%20Vale/Night%20Market';
  const panel = page.getByRole('complementary', { name: 'Songs' });
  const lines = page.locator('.lyrics .line');
  const songs = panel.locator('.song:not(.folder)');

  await page.goto(folder);
  await expect(songs).toHaveCount(3);
  await panel.getByRole('button', { name: 'More for 港の灯' }).click();
  await page.getByRole('button', { name: 'Use lyrics from…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Use lyrics from another song' });
  await expect(dialog).toContainText('港の灯');
  await dialog.getByRole('group', { name: 'In this folder' }).getByRole('button', { name: /Paper Lanterns/ }).click();
  await expect(dialog).toHaveCount(0);

  await songs.nth(1).click();
  await expect(lines).toHaveCount(3);

  // The link is kept on the NAS: after a reload the menu offers to undo it.
  await page.goto(folder);
  await expect(songs).toHaveCount(3);
  await panel.getByRole('button', { name: 'More for 港の灯' }).click();
  await page.getByRole('button', { name: 'Stop using borrowed lyrics' }).click();
  await songs.nth(1).click();
  await expect(page.getByText('This song has no lyrics yet.')).toBeVisible();
  await expect(lines).toHaveCount(0);
});

test('borrowed lyrics reach every list holding the song, not just the one it was changed from', async ({ page }) => {
  await mockCatalog(page);
  await pair(page, 'Borrow lists test');
  await listen(page);
  const panel = page.getByRole('complementary', { name: 'Songs' });
  const rows = page.locator('.library .songlist .song');
  const lines = page.locator('.lyrics .line');

  // The folder is the queue: its songs are Track objects of their own, apart from the album page's.
  await page.goto('/nas/folders/Music/Midori%20Vale/Night%20Market');
  await expect(panel.locator('.song:not(.folder)')).toHaveCount(3);
  await panel.locator('.song:not(.folder)').first().click();
  await expect(lines).toHaveCount(3);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();

  // The lyrics are changed from the album page.
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Library' }).click();
  await page.locator('.library .tile .tile-title').filter({ hasText: 'Night Market' }).click();
  await expect(rows).toHaveCount(3);
  await page.getByRole('button', { name: 'More for 港の灯' }).click();
  await page.getByRole('button', { name: 'Use lyrics from…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Use lyrics from another song' });
  await dialog.getByRole('group', { name: 'In this folder' }).getByRole('button', { name: /Paper Lanterns/ }).click();
  await expect(dialog).toHaveCount(0);

  // Next, through the queue, comes to the song with the lyrics it borrows.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Lyrics' }).click();
  await expect(page.locator('.now-title')).toContainText('港の灯');
  await expect(lines).toHaveCount(3);
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(page.locator('.now-title')).toContainText('Paper Lanterns');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.locator('.now-title')).toContainText('港の灯');
  await expect(lines).toHaveCount(3);

  // Stopping, from the album page, reaches the queue's song that is open.
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'More for 港の灯' }).click();
  await page.getByRole('button', { name: 'Stop using borrowed lyrics' }).click();
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Lyrics' }).click();
  await expect(page.getByText('This song has no lyrics yet.')).toBeVisible();
  await expect(lines).toHaveCount(0);
});

test('borrowing lyrics for a song kept on the device says to keep it again', async ({ page }) => {
  await mockCatalog(page);
  await pair(page, 'Borrow kept test');
  await page.goto('/album/Music/Midori%20Vale/Night%20Market');
  await expect(page.locator('.library .songlist .song')).toHaveCount(3);
  await page.getByRole('button', { name: 'Keep on this device' }).click();
  await expect(page.locator('.toast')).toContainText('Night Market is on this device', { timeout: 30_000 });
  await page.locator('.toast').getByRole('button', { name: 'Dismiss' }).click();

  await page.getByRole('button', { name: 'More for 港の灯' }).click();
  await page.getByRole('button', { name: 'Use lyrics from…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Use lyrics from another song' });
  await dialog.getByRole('group', { name: 'In this folder' }).getByRole('button', { name: /Paper Lanterns/ }).click();
  await expect(page.getByRole('status')).toContainText('Keep the album again to take these lyrics offline.');

  await page.getByRole('button', { name: 'More for 港の灯' }).click();
  await page.getByRole('button', { name: 'Stop using borrowed lyrics' }).click();
  await page.getByRole('button', { name: 'Remove from this device' }).click();
  await expect(page.getByRole('button', { name: 'Keep on this device' })).toBeVisible();
});

test("a NAS song's chosen lines come with a link to the first of them", async ({ page }) => {
  // Firefox won't let a test read the clipboard, so what the page copies is caught on its way there.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; } } });
  });
  await mockCatalog(page);
  await pair(page, 'Share test');
  await page.goto('/nas/play/Music/Midori%20Vale/Night%20Market/2%20-%20lanterns.flac');
  const lines = page.locator('.lyrics .line');
  await expect(lines).toHaveCount(3);

  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Share lines' }).click();
  await lines.nth(2).click();
  await lines.nth(1).click();
  await page.getByRole('button', { name: 'Make picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share lines' });
  await expect(dialog.locator('canvas')).toHaveAttribute('data-drawn', 'true');
  await expect(dialog).toContainText('The link opens for people paired with your NAS.');
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect(dialog.getByRole('button', { name: 'Link copied' })).toBeVisible();
  const copied = await page.evaluate(() => (window as unknown as { copied: string }).copied);
  // The second line begins six seconds in.
  expect(copied).toBe(`${new URL(page.url()).origin}/nas/play/Music/Midori%20Vale/Night%20Market/2%20-%20lanterns.flac?t=6`);

  // The link opens the song there.
  await page.goto(copied);
  await expect(lines).toHaveCount(3);
  await expect.poll(() => shown(page)).toBeGreaterThan(5.7);
  expect(await shown(page)).toBeLessThan(6.05);
});
