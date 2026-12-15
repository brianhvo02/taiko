import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { duetLyrics, lyrics, toneFlac } from './fixtures.ts';
import { mockCatalog, pick, seekTo, shown } from './helpers.ts';

const lanterns = () => ({ name: 'Lanterns.flac', content: toneFlac({ seconds: 50, title: 'Tagged Lanterns', artist: 'Midori Vale', album: 'Night Market', track: 1 }) });
const harbour = () => ({ name: 'Harbour.flac', content: toneFlac({ seconds: 20, title: 'Harbour Lights', artist: 'Midori Vale', album: 'Night Market', track: 2 }) });
const versions = [
  { name: 'Lanterns.json', content: lyrics.plain },
  { name: 'Lanterns.ja-Latn.json', content: lyrics.roman },
  { name: 'Lanterns_en.json', content: lyrics.english },
];

test.beforeEach(async ({ page }) => {
  await mockCatalog(page);
  await page.goto('/');
});

test('the player says which build it is, on the first screen and in the options', async ({ page }) => {
  const line = page.locator('.start .build-line');
  await expect(line).toHaveText(/^Taiko \d+\.\d+\.\d+ dev · [0-9a-f]{7}/);
  const news = line.getByRole('link', { name: "What's new" });
  await expect(news).toHaveAttribute('href', 'https://github.com/brianhvo02/taiko/blob/main/CHANGELOG.md');
  await expect(news).toHaveAttribute('target', '_blank');
  await pick(page, 'Choose files', [lanterns()]);
  await page.getByRole('button', { name: 'Options' }).click();
  await expect(page.locator('#extras .build-line')).toHaveText(/^Taiko \d+\.\d+\.\d+ dev · /);
});

test('furigana show over kanji when the switch is on', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  const rt = page.locator('.lyrics .line').first().locator('rt').first();
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  await expect(page.locator('.lyrics rt:visible')).toHaveCount(0);
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByLabel('Furigana').check();
  await expect(rt).toHaveText('かみ');
  await expect(rt).toBeVisible();
  await page.getByLabel('Furigana').uncheck();
  await expect(rt).toBeHidden();
});

test('plays a song with lyrics combined from three versions and named by the catalog', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), ...versions]);

  const lines = page.locator('.lyrics .line');
  await expect(lines).toHaveCount(3);
  await expect(page.locator('.lyrics .roman')).toHaveCount(3);
  await expect(page.locator('.lyrics .translation')).toHaveCount(3);
  await expect(page.locator('.part-name')).toHaveText(['Verse', 'Chorus']);
  // One singer, no backing vocals: nothing is set to the right and no smaller row is drawn.
  await expect(page.locator('.lyrics .bg')).toHaveCount(0);
  await expect(page.locator('.lyrics')).not.toHaveClass(/duet/);
  await expect(lines.nth(0)).toHaveAttribute('data-side', 'start');
  // These lyrics time each word, so there is nothing to say about their timing, and nothing to switch.
  await expect(page.getByText('These lyrics are timed by line, not by word')).toHaveCount(0);
  await page.getByRole('button', { name: 'Options' }).click();
  await expect(page.getByLabel('Romanization')).toBeVisible();
  await expect(page.getByLabel('Sweep across each line')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // The catalog's names, home storefront first, replace the file's tags.
  await expect(page.locator('.now-title')).toHaveText('紙の灯籠 (Paper Lanterns)');
  await expect(page.locator('.credit')).toHaveText('Midori Vale, written by Midori Vale');
  // How the file's audio is stored, read from the file.
  await expect(page.locator('.bar .quality')).toHaveText('16-bit 22.05 kHz');
  await expect(page).toHaveTitle('紙の灯籠 - Taiko');
  await expect(page.locator('.seek-row output').last()).toHaveText('0:50');

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(lines.first()).toHaveAttribute('data-state', 'active', { timeout: 10_000 });
  const fill = (line: number, word: number) => lines.nth(line).locator('.original .w').nth(word).evaluate((el: HTMLElement) => Number(el.style.getPropertyValue('--p')));
  await expect.poll(() => fill(0, 0)).toBeGreaterThan(0);
  // The romanization fills in step with the lyric above it.
  expect(await lines.first().locator('.roman .w').first().evaluate((el: HTMLElement) => Number(el.style.getPropertyValue('--p')))).toBeGreaterThan(0);

  // Choosing a line moves the song there.
  await lines.nth(2).click();
  await expect.poll(() => shown(page)).toBeGreaterThan(29.8);
  expect(await shown(page)).toBeLessThan(34);
  await expect(lines.nth(2)).toHaveAttribute('data-state', 'active');
  await expect(lines.first()).toHaveAttribute('data-state', 'past');
  expect(await fill(0, 1)).toBe(1);

  // The lyric options open from the bar and close on a click elsewhere.
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByLabel('Romanization').uncheck();
  await expect(page.locator('.lyrics .roman').first()).toBeHidden();
  await expect(page.locator('.lyrics .translation').first()).toBeVisible();
  await page.getByLabel('Translation').uncheck();
  await expect(page.locator('.lyrics .translation').first()).toBeHidden();

  await page.getByRole('button', { name: 'Later' }).click();
  await expect(page.getByText('0.05 s later')).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download lyrics' }).click()]);
  expect(download.suggestedFilename()).toBe('Midori Vale - 紙の灯籠 (combined lyrics).json');
  const saved = await readFile(await download.path(), 'utf8');
  expect(saved).toContain('ja-Latn');
  expect(saved).toContain('en-US');
});

test('lists the songs, walks them, and pairs lyrics with songs by name', async ({ page }) => {
  await pick(page, 'Choose files', [harbour(), lanterns(), { name: 'Lanterns.json', content: lyrics.plain }]);

  // In album order, with the tags' names; the first one opens.
  await page.getByRole('button', { name: 'Songs' }).first().click();
  const rows = page.locator('.songs .song');
  await expect(rows.locator('.song-title')).toHaveText(['Tagged Lanterns', 'Harbour Lights']);
  await expect(rows.locator('.song-lead')).toHaveText(['1', '2']);
  await expect(rows.first()).toContainText('Lyrics, 0:50');
  await expect(rows.nth(1)).toContainText('0:20');
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.lyrics .line')).toHaveCount(3);

  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Harbour Lights' })).toBeVisible();
  await expect(page.getByText('This song has no lyrics yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();

  // An LRC file named like the open song becomes its lyrics.
  await pick(page, 'Add a lyrics file', [{ name: 'Harbour.lrc', content: lyrics.lrc }]);
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  await expect(page.locator('.lyrics .line').first()).toHaveText('Paper lanterns');
  // A plain LRC file only times its lines: the player says so, and a line lights up whole, not word by word.
  await expect(page.getByText('These lyrics are timed by line, not by word')).toBeVisible();
  const fill = () => page.locator('.lyrics .line').first().locator('.w').first().evaluate((el: HTMLElement) => Number(el.style.getPropertyValue('--p') || 0));
  await seekTo(page, 1.5);
  await expect.poll(() => shown(page)).toBeGreaterThan(1.3);
  expect(await fill()).toBe(0);
  await seekTo(page, 2.5);
  await expect.poll(fill).toBe(1);
  // The listener can ask for such lines to be swept across anyway; the choice is kept.
  await page.getByRole('button', { name: 'Options' }).click();
  await expect(page.getByLabel('Sweep across each line')).not.toBeChecked();
  await page.getByLabel('Sweep across each line').check();
  await seekTo(page, 3.5);
  // Wait for a fill partway across: until a frame is drawn, the line still holds its whole fill from before.
  await expect.poll(async () => { const p = await fill(); return p > 0.2 && p < 0.9 ? 'swept' : p; }).toBe('swept');
  await page.keyboard.press('Escape');

  // Lyrics with other words are not mixed into a song's lyrics.
  await rows.first().click();
  await expect(page.locator('.now-title')).toContainText('紙の灯籠');
  await pick(page, 'Add files', [{ name: 'Lanterns.other.json', content: lyrics.other }]);
  await expect(page.locator('.toast')).toContainText('Lanterns.other.json has different lyrics from Lanterns.json, so it was left out.');
  await expect(page.locator('.lyrics .line').first()).toContainText('紙の灯籠');
});

test('sets the volume, mutes, and remembers the volume', async ({ page }) => {
  const volume = () => page.evaluate(() => {
    const audio = (window as unknown as { taikoStore: { audio: HTMLAudioElement } }).taikoStore.audio;
    return { volume: audio.volume, muted: audio.muted };
  });
  await pick(page, 'Choose files', [lanterns()]);
  const slider = page.getByLabel('Volume', { exact: true });
  await expect(slider).toHaveValue('1');

  await slider.fill('0.3');
  expect((await volume()).volume).toBeCloseTo(0.3);
  await page.getByRole('button', { name: 'Mute', exact: true }).click();
  expect(await volume()).toMatchObject({ muted: true });
  await expect(slider).toHaveValue('0');
  await page.getByRole('button', { name: 'Unmute' }).click();
  expect(await volume()).toMatchObject({ muted: false });
  await expect(slider).toHaveValue('0.3');

  await page.reload();
  await pick(page, 'Choose files', [lanterns()]);
  await expect(page.getByLabel('Volume', { exact: true })).toHaveValue('0.3');
  expect((await volume()).volume).toBeCloseTo(0.3);
});

test('says so when a file is neither audio nor lyrics', async ({ page }) => {
  await pick(page, 'Choose files', [{ name: 'cover.jpg', content: 'not a song' }]);
  await expect(page.locator('.start .notice')).toHaveText('cover.jpg is not audio or lyrics, so it was left out.');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test('fits the screen and folds the extra controls behind Options', async ({ page }) => {
    await pick(page, 'Choose files', [lanterns(), ...versions]);
    await expect(page.locator('.lyrics .line')).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    // The lines under the lyric stay readable.
    expect(await page.locator('.lyrics .roman').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(15);

    await expect(page.getByLabel('Romanization')).toBeHidden();
    await page.getByRole('button', { name: 'Options' }).click();
    await expect(page.getByLabel('Romanization')).toBeVisible();
    // On a phone the volume slider sits with the options, not on the bar.
    await expect(page.getByLabel('Volume', { exact: true })).toHaveCount(2);
    await expect(page.getByLabel('Volume', { exact: true }).first()).toBeVisible();
    // A tap in the gap between the top bar and Options closes them.
    const top = (await page.locator('.top').boundingBox())!;
    const extras = (await page.locator('.extras').boundingBox())!;
    expect(extras.y).toBeGreaterThan(top.y + top.height);
    await page.mouse.click(195, (top.y + top.height + extras.y) / 2);
    await expect(page.getByLabel('Romanization')).toBeHidden();

    // The Songs panel covers the screen, and choosing a song closes it.
    await page.getByRole('button', { name: 'Songs' }).click();
    await expect(page.getByRole('complementary', { name: 'Songs' })).toBeVisible();
    await page.locator('.songs .song').first().click();
    await expect(page.getByRole('complementary', { name: 'Songs' })).toBeHidden();
  });
});

test.describe('on a short phone', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('Options fit below the top bar, however many there are', async ({ page }) => {
    await pick(page, 'Choose files', [lanterns(), ...versions]);
    await expect(page.locator('.lyrics .line')).toHaveCount(3);
    await page.getByRole('button', { name: 'Options' }).click();
    const top = (await page.locator('.top').boundingBox())!;
    const extras = (await page.locator('.extras').boundingBox())!;
    expect(extras.y).toBeGreaterThanOrEqual(top.y + top.height);
    // The first and the last of them can be reached.
    await page.getByLabel('Romanization').scrollIntoViewIfNeeded();
    await expect(page.getByLabel('Romanization')).toBeInViewport();
  });
});

test.describe('on a phone, with the lyrics at their largest', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('a long word wraps instead of widening the page', async ({ page }) => {
    await pick(page, 'Choose files', [lanterns(), { name: 'Lanterns.lrc', content: '[00:01.00]Understandably unforgettable\n[00:05.00]Lanterns\n' }]);
    await expect(page.locator('.lyrics .line')).toHaveCount(2);
    await page.evaluate(() => (window as unknown as { taikoStore: { setLyricScale(n: number): void } }).taikoStore.setLyricScale(2));
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
});

test.describe('on a touch phone', () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true });

  test('Options fit across the screen, the lyrics size row included', async ({ page }) => {
    test.skip(test.info().project.name !== 'chromium', 'only Chromium reports a coarse pointer for touch');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    await pick(page, 'Choose files', [lanterns(), ...versions]);
    await expect(page.locator('.lyrics .line')).toHaveCount(3);
    await page.getByRole('button', { name: 'Options' }).click();
    const extras = page.locator('.extras');
    expect(await extras.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    // The label stays on one line.
    expect(await page.locator('.lyric-size-name').evaluate((el) => el.getClientRects().length === 1 && el.getBoundingClientRect().height < 30)).toBe(true);
  });
});

test('keeps the line being sung at the top on a phone and in the middle on a wide screen', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  const lines = page.locator('.lyrics .line');
  await expect(lines).toHaveCount(3);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  // Where the middle of the last line sits, as a share of the window's height, once the song is there.
  const place = async () => {
    await seekTo(page, 31);
    await expect(lines.nth(2)).toHaveAttribute('data-state', 'active');
    let last = -1;
    await expect.poll(async () => {
      const before = last;
      last = await lines.nth(2).evaluate((el) => { const box = el.getBoundingClientRect(); return (box.top + box.height / 2) / innerHeight; });
      return Math.abs(last - before);
    }).toBeLessThan(0.001);
    return last;
  };
  const wide = await place();
  expect(wide).toBeGreaterThan(0.4);
  expect(wide).toBeLessThan(0.6);

  await page.setViewportSize({ width: 390, height: 780 });
  await seekTo(page, 3);
  await expect(lines.first()).toHaveAttribute('data-state', 'active');
  const narrow = await place();
  expect(narrow).toBeLessThan(0.3);
  // Below the top strip, not under it.
  expect(await lines.nth(2).evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(56);
});

test('pressing a line moves the song there unless the listener turns that off', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  const lines = page.locator('.lyrics .line');
  await expect(lines).toHaveCount(3);
  await page.getByRole('button', { name: 'Options' }).click();
  await expect(page.getByLabel('Press a line to go to it')).toBeChecked();
  await page.getByLabel('Press a line to go to it').uncheck();
  await page.keyboard.press('Escape');

  // The line says it can't be pressed, so the test has to insist, as a stray touch would.
  await expect(lines.nth(2)).toHaveAttribute('aria-disabled', 'true');
  await lines.nth(2).click({ force: true });
  await page.waitForTimeout(500);
  expect(await shown(page)).toBeLessThan(5);

  // The choice is kept between visits, and can be taken back.
  await page.reload();
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  await page.getByRole('button', { name: 'Options' }).click();
  await expect(page.getByLabel('Press a line to go to it')).not.toBeChecked();
  await page.getByLabel('Press a line to go to it').check();
  await page.keyboard.press('Escape');
  await lines.nth(2).click();
  await expect.poll(() => shown(page)).toBeGreaterThan(29.8);
});

test('keeps the songs picked here for the next visit, with their lyrics, until they are forgotten', async ({ page }) => {
  // The lyrics file is named for no song, so it goes to the one that is open.
  await pick(page, 'Choose files', [harbour()]);
  await expect(page.locator('.now-title')).toHaveText('Harbour Lights');
  await pick(page, 'Add a lyrics file', [{ name: 'words.lrc', content: lyrics.lrc }]);
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  await page.getByRole('button', { name: 'Options' }).click();
  await pick(page, 'Add lyrics or music', [lanterns(), ...versions]);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Songs' }).first().click();
  await expect(page.locator('.songs .song')).toHaveCount(2);

  await page.reload();
  // Nothing is open, but the songs are in the library, and play with the lyrics they had.
  await expect(page.locator('.now-title')).toHaveCount(0);
  await page.locator('.library .tile').filter({ hasText: 'Night Market' }).click();
  const rows = page.locator('.library .songlist .song');
  await expect(rows.locator('.song-title')).toHaveText(['Tagged Lanterns', 'Harbour Lights']);
  await rows.nth(1).click();
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  await expect(page.locator('.lyrics .line').first()).toHaveText('Paper lanterns');
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(page.locator('.lyrics .roman')).toHaveCount(3);

  // Forgetting them empties the list, now and on the next visit.
  await page.getByRole('button', { name: 'Songs' }).first().click();
  await page.getByRole('button', { name: 'Forget these songs' }).click();
  await page.getByRole('button', { name: 'Forget them' }).click();
  await expect(page.locator('.now-title')).toHaveCount(0);
  await expect(page.getByText('Music on this device')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Music on this device')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Songs' })).toHaveCount(0);
});

test('lyrics with no timing are shown to read, and timed lyrics for the same song are preferred', async ({ page }) => {
  // As Apple sends unsynced lyrics: the usual wrapper, lines with no times.
  const untimed = JSON.stringify({ data: [{ id: '1', type: 'syllable-lyrics', attributes: { ttmlLocalizations:
    '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="None" xml:lang="en"><head><metadata/></head>'
    + '<body><div><p>First line to read</p><p>Second line to read</p></div><div><p>A line of the next stanza</p></div></body></tt>' } }] });
  await pick(page, 'Choose files', [harbour(), { name: 'Harbour.json', content: untimed }]);
  const lines = page.locator('.lyrics .line');
  await expect(lines).toHaveText(['First line to read', 'Second line to read', 'A line of the next stanza']);
  await expect(page.getByText("These lyrics have no timing, so they don't follow the song")).toBeVisible();
  // Every line is lit, none is a button, and there is no timing to adjust.
  await expect(lines.first()).toHaveAttribute('data-state', 'active');
  await expect(lines.nth(2)).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('button', { name: 'Options' }).click();
  await expect(page.getByRole('group', { name: 'Lyric timing' })).toHaveCount(0);
  await expect(page.getByLabel('Press a line to go to it')).toHaveCount(0);
  // They can still be chosen to share, and go back to being plain text afterwards.
  await page.getByRole('button', { name: 'Share lines' }).click();
  await lines.nth(1).click();
  await expect(lines.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('region', { name: 'Share lines' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(lines.nth(1)).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('button', { name: 'Options' }).click();

  // A timed file for the same song takes its place, without a complaint about the untimed one.
  await pick(page, 'Add lyrics or music', [{ name: 'Harbour.lrc', content: lyrics.lrc }]);
  await expect(lines.first()).toHaveText('Paper lanterns');
  await expect(page.getByText("These lyrics have no timing, so they don't follow the song")).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('lyrics on the full screen: only the lyrics, with the controls while the listener stirs', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  await page.getByRole('button', { name: 'Lyrics on the full screen' }).click();
  await expect(page.locator('.app')).toHaveClass(/\bfocus\b/);
  await expect(page.locator('.top')).toBeHidden();
  // While the pointer moves, the song is named and the controls are there.
  await page.mouse.move(300, 300);
  await page.mouse.move(320, 320);
  await expect(page.locator('.focus-head')).toHaveCSS('opacity', '1');
  await expect(page.locator('.focus-title')).toHaveText('紙の灯籠');
  await expect(page.locator('.bar')).toHaveCSS('opacity', '1');
  // Left alone, they go, and the lyrics are all there is.
  await expect(page.locator('.bar')).toHaveCSS('opacity', '0', { timeout: 8000 });
  await expect(page.locator('.focus-head')).toHaveCSS('opacity', '0');
  await expect(page.locator('.lyrics .line').first()).toBeVisible();
  // Space still plays; Escape, F or the button leaves.
  await page.keyboard.press('Escape');
  await expect(page.locator('.app')).not.toHaveClass(/\bfocus\b/);
  await expect(page.locator('.top')).toBeVisible();
  await page.keyboard.press('f');
  await expect(page.locator('.app')).toHaveClass(/\bfocus\b/);
  await page.mouse.move(200, 200);
  await page.getByRole('button', { name: 'Leave full screen' }).click();
  await expect(page.locator('.app')).not.toHaveClass(/\bfocus\b/);
});

test('the lyrics float in a window of their own, where the browser has one', async ({ page }) => {
  test.skip(!(await page.evaluate(() => 'documentPictureInPicture' in window)), 'this browser has no floating windows for pages');
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  const opened = page.context().waitForEvent('page');
  await page.getByRole('button', { name: 'Float the lyrics in a window' }).click();
  const floating = await opened;
  // The same lyrics, with the song's name over them, following the song from there.
  await expect(floating.locator('.floating-title')).toHaveText('紙の灯籠');
  await expect(floating.locator('.lyrics .line')).toHaveCount(3);
  // The window has its own controls: play, pause, seek and volume, all driving the page's player.
  await floating.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(floating.locator('.lyrics .line').first()).toHaveAttribute('data-state', 'active', { timeout: 10_000 });
  await floating.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await floating.getByLabel('Position in song').fill('30');
  await expect.poll(() => shown(page)).toBeGreaterThan(29.5);
  await floating.getByLabel('Volume').fill('0.2');
  await expect.poll(() => page.evaluate(() => (window as unknown as { taikoStore: { getSnapshot(): { volume: number } } }).taikoStore.getSnapshot().volume)).toBeCloseTo(0.2);
  // One song and no repeat: there is nothing next, as in the bar.
  await expect(floating.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  // Pressing a line there moves the song.
  await floating.locator('.lyrics .line').nth(2).click();
  await expect.poll(() => shown(page)).toBeGreaterThan(29.8);
  // The page's switches reach it, and the button closes it.
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByLabel('Romanization').uncheck();
  await expect(floating.locator('.lyrics .roman').first()).toBeHidden();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Close the floating lyrics' }).click();
  await expect.poll(() => floating.isClosed()).toBe(true);
});

test('the lyrics can be made larger and smaller, and the size is kept', async ({ page }) => {
  const size = () => page.locator('.lyrics .line .original').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const percent = page.getByRole('button', { name: 'Reset lyrics size' });
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  const usual = await size();

  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Larger' }).click();
  await page.getByRole('button', { name: 'Larger' }).click();
  await expect(percent).toHaveText('120%');
  expect(await size()).toBeCloseTo(usual * 1.2, 0);

  // The size is kept for the next visit.
  await page.reload();
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  expect(await size()).toBeCloseTo(usual * 1.2, 0);

  await page.getByRole('button', { name: 'Options' }).click();
  await percent.click();
  await expect(percent).toHaveText('100%');
  expect(await size()).toBeCloseTo(usual, 0);

  // It stops at 70%.
  const smaller = page.getByRole('button', { name: 'Smaller' });
  while (await smaller.isEnabled()) await smaller.click();
  await expect(percent).toHaveText('70%');
  expect(await size()).toBeCloseTo(usual * 0.7, 0);
});

test('a duet puts the second singer on the right, and backing vocals fill under their line', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), { name: 'Lanterns.ttml', content: duetLyrics }]);
  const lines = page.locator('.lyrics .line');
  await expect(lines).toHaveCount(8);
  await expect(page.locator('.lyrics')).toHaveClass(/duet/);
  await expect(lines.nth(0)).toHaveAttribute('data-side', 'start');
  await expect(lines.nth(1)).toHaveAttribute('data-side', 'end');
  const align = (index: number) => lines.nth(index).evaluate((el) => getComputedStyle(el).textAlign);
  expect(['left', 'start']).toContain(await align(0));
  expect(['right', 'end']).toContain(await align(1));

  // The backing vocals have a row of their own under the line, smaller than it, with their romanization.
  // (The line's own row carries furigana, so its text is more than its words.)
  await expect(lines.nth(0).locator('> .original')).toContainText('灯籠');
  await expect(lines.nth(0).locator('> .original')).not.toContainText('ああ');
  await expect(lines.nth(0).locator('.bg .original')).toHaveText('(ああ)');
  await expect(lines.nth(0).locator('.bg .roman')).toHaveText('(aa)');
  const size = (selector: string) => lines.nth(0).locator(selector).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(await size('.bg .original')).toBeLessThan(await size(':scope > .original'));

  // The romanization switch hides the backing vocals' reading with the rest.
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByLabel('Romanization').uncheck();
  await page.keyboard.press('Escape');
  await expect(lines.nth(0).locator('.bg .roman')).toBeHidden();
  await expect(lines.nth(0).locator('.bg .original')).toBeVisible();

  // They fill on their own timing, and the line stays lit until they are over.
  await seekTo(page, 6.3);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const fill = lines.nth(0).locator('.bg .original .w');
  await expect.poll(async () => Number(await fill.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--p'))), { timeout: 5000 }).toBeGreaterThan(0.5);
  expect(await shown(page)).toBeLessThan(7.5);
  await expect(lines.nth(0)).toHaveAttribute('data-state', 'active');
});

const chosenLines = (page: import('@playwright/test').Page): Promise<number[]> =>
  page.evaluate(() => (window as unknown as { taikoStore: { getSnapshot(): { chosenLines: number[] } } }).taikoStore.getSnapshot().chosenLines);

test('lines can be chosen to share, five at most', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), { name: 'Lanterns.ttml', content: duetLyrics }, harbour()]);
  const lines = page.locator('.lyrics .line');
  await expect(lines).toHaveCount(8);
  // Even with presses on a line switched off, a line can be chosen.
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByLabel('Press a line to go to it').uncheck();
  await page.getByRole('button', { name: 'Share lines' }).click();
  await expect(page.getByLabel('Press a line to go to it')).toHaveCount(0);

  const bar = page.getByRole('region', { name: 'Share lines' });
  await expect(bar).toContainText('Choose up to 5 lines');
  await expect(bar.getByRole('button', { name: 'Make picture' })).toBeDisabled();

  // Choosing a line marks it and doesn't move the song; pressing it again lets it go.
  await lines.nth(3).click();
  await expect(lines.nth(3)).toHaveAttribute('aria-pressed', 'true');
  await expect(bar).toContainText('1 line chosen');
  await expect(bar.getByRole('button', { name: 'Make picture' })).toBeEnabled();
  expect(await shown(page)).toBeLessThan(5);
  await lines.nth(3).click();
  await expect(lines.nth(3)).toHaveAttribute('aria-pressed', 'false');
  await expect(bar).toContainText('Choose up to 5 lines');

  // Five at most: a sixth press changes nothing.
  for (const index of [6, 2, 3, 4, 5]) await lines.nth(index).click();
  await expect(bar).toContainText('5 lines chosen, the most a picture holds');
  await lines.nth(7).click();
  await expect(lines.nth(7)).toHaveAttribute('aria-pressed', 'false');
  expect(await chosenLines(page)).toEqual([2, 3, 4, 5, 6]);

  // Escape that closes the options doesn't also throw the chosen lines away.
  await page.getByRole('button', { name: 'Options' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Press a line to go to it')).toHaveCount(0);
  expect(await chosenLines(page)).toEqual([2, 3, 4, 5, 6]);

  // Cancel leaves choosing, and so does Escape.
  await bar.getByRole('button', { name: 'Cancel' }).click();
  await expect(bar).toHaveCount(0);
  await expect(page.locator('.lyrics .line[aria-pressed]')).toHaveCount(0);
  expect(await chosenLines(page)).toEqual([]);
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByLabel('Press a line to go to it').check();
  await page.getByRole('button', { name: 'Share lines' }).click();
  await lines.nth(2).click();
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  // A press moves the song again.
  await lines.nth(2).click();
  await expect.poll(() => shown(page)).toBeGreaterThan(13);

  // Another song ends the choosing, and nothing chosen survives into it.
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Share lines' }).click();
  await lines.nth(1).click();
  expect(await chosenLines(page)).toEqual([1]);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(bar).toHaveCount(0);
  expect(await chosenLines(page)).toEqual([]);
});

test('chosen lines become a picture to save', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  const lines = page.locator('.lyrics .line');
  await expect(lines).toHaveCount(3);
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Share lines' }).click();
  await lines.nth(0).click();
  await lines.nth(2).click();
  await page.getByRole('region', { name: 'Share lines' }).getByRole('button', { name: 'Make picture' }).click();

  const dialog = page.getByRole('dialog', { name: 'Share lines' });
  const canvas = dialog.locator('canvas');
  await expect(canvas).toHaveAttribute('data-drawn', 'true');
  expect(await canvas.evaluate((el: HTMLCanvasElement) => [el.width, el.height])).toEqual([1080, 1350]);
  // Something is written on it: the middle of the card is not one flat colour.
  const colours = () => canvas.evaluate((el: HTMLCanvasElement) => {
    const data = el.getContext('2d')!.getImageData(96, 300, 888, 700).data;
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4 * 7) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return seen.size;
  });
  const plain = await colours();
  expect(plain).toBeGreaterThan(8);

  // The translation can be added under each line, and is off at first.
  const withTranslation = dialog.getByLabel('With translation');
  await expect(withTranslation).not.toBeChecked();
  await withTranslation.check();
  await expect(canvas).toHaveAttribute('data-translated', 'true');

  // A song from this device has no address to link to.
  await expect(dialog.getByRole('button', { name: 'Copy link' })).toHaveCount(0);

  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Save picture' }).click()]);
  expect(download.suggestedFilename()).toBe('紙の灯籠 lyrics.png');
  const bytes = await readFile(await download.path());
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  // Done closes the picture and ends the choosing.
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Share lines' })).toHaveCount(0);
  await expect(page.locator('.lyrics .line[aria-pressed]')).toHaveCount(0);
});

test('lyrics with no translation offer none for the picture', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), { name: 'Lanterns.json', content: lyrics.plain }]);
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Share lines' }).click();
  await page.locator('.lyrics .line').nth(1).click();
  await page.getByRole('button', { name: 'Make picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share lines' });
  await expect(dialog.locator('canvas')).toHaveAttribute('data-drawn', 'true');
  await expect(dialog.getByLabel('With translation')).toHaveCount(0);
  // Escape closes the picture too.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test("the picture is still made when the cover can't be read back", async ({ page }) => {
  // As a cover served without leave for a page to read it: the first try at exporting the picture is refused.
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.toBlob;
    let refused = false;
    HTMLCanvasElement.prototype.toBlob = function (...args: Parameters<typeof real>) {
      if (!refused && this.width === 1080) { refused = true; throw new DOMException('tainted', 'SecurityError'); }
      return real.apply(this, args);
    };
  });
  await page.reload();
  await pick(page, 'Choose files', [lanterns(), { name: 'Lanterns.json', content: lyrics.plain }]);
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Share lines' }).click();
  await page.locator('.lyrics .line').nth(0).click();
  await page.getByRole('button', { name: 'Make picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share lines' });
  await expect(dialog.locator('canvas')).toHaveAttribute('data-drawn', 'true');
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Save picture' }).click()]);
  const bytes = await readFile(await download.path());
  expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
});

test('choosing lines from the library goes to the lyrics, at their address', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Library' }).click();
  await expect(page).toHaveURL('/');
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Share lines' }).click();
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  await expect(page).toHaveURL('/playing');
  await expect(page.getByRole('region', { name: 'Share lines' })).toBeVisible();
});

test('the choosing bar keeps clear of the controls on the full screen, and fits a phone', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  await expect(page.locator('.lyrics .line')).toHaveCount(3);
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Share lines' }).click();
  await page.locator('.lyrics .line').nth(0).click();
  const bar = page.getByRole('region', { name: 'Share lines' });
  await page.getByRole('button', { name: 'Lyrics on the full screen' }).click();
  await expect(page.locator('.app')).toHaveClass(/\bfocus\b/);
  await page.mouse.move(300, 300);
  await page.mouse.move(320, 320);
  await expect(page.locator('.bar')).toHaveCSS('opacity', '1');
  const box = async (selector: ReturnType<typeof page.locator>) => (await selector.boundingBox())!;
  const share = await box(bar);
  const transport = await box(page.locator('.bar'));
  expect(share.y + share.height).toBeLessThanOrEqual(transport.y);
  await page.keyboard.press('f');

  // On a phone the bar has the width of the screen to lay its words and buttons out in.
  await page.setViewportSize({ width: 390, height: 800 });
  expect((await box(bar)).height).toBeLessThan(70);
});

test('the picture is of what the switch says, however quickly it is switched', async ({ page }) => {
  // The translation's letters take a while to arrive, as a font piece not yet fetched would.
  await page.addInitScript(() => {
    const real = document.fonts.load.bind(document.fonts);
    document.fonts.load = (font: string, text?: string) => (text?.includes('Paper') ? new Promise((resolve) => setTimeout(() => resolve(real(font, text)), 600)) : real(font, text));
  });
  await page.reload();
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Share lines' }).click();
  await page.locator('.lyrics .line').nth(0).click();
  await page.getByRole('button', { name: 'Make picture' }).click();
  const canvas = page.getByRole('dialog', { name: 'Share lines' }).locator('canvas');
  await expect(canvas).toHaveAttribute('data-drawn', 'true');
  // The picture names the song as the catalog does, once the catalog has answered.
  await expect(canvas).toHaveAccessibleName('A picture of the chosen line of 紙の灯籠');
  await expect(canvas).toHaveAttribute('data-drawn', 'true');
  const picture = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  const plain = await picture();
  await page.getByLabel('With translation').check();
  await page.getByLabel('With translation').uncheck();
  await expect(canvas).toHaveAttribute('data-drawn', 'true');
  await page.waitForTimeout(1200);
  expect(await picture()).toBe(plain);
});

test('where the browser can share a picture, the lines go to its share sheet', async ({ page }) => {
  await page.addInitScript(() => {
    const seen = window as unknown as { shared: { name: string; type: string; size: number; text: string } | null };
    seen.shared = null;
    navigator.canShare = () => true;
    navigator.share = async (data?: ShareData) => {
      const file = data?.files?.[0];
      seen.shared = file ? { name: file.name, type: file.type, size: file.size, text: data?.text ?? '' } : null;
    };
  });
  await page.reload();
  await pick(page, 'Choose files', [lanterns(), ...versions]);
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Share lines' }).click();
  await page.locator('.lyrics .line').nth(1).click();
  await page.getByRole('button', { name: 'Make picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share lines' });
  await expect(dialog.locator('canvas')).toHaveAccessibleName('A picture of the chosen line of 紙の灯籠');
  await expect(dialog.locator('canvas')).toHaveAttribute('data-drawn', 'true');
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  const shared = await page.evaluate(() => (window as unknown as { shared: { name: string; type: string; size: number; text: string } | null }).shared);
  expect(shared).toMatchObject({ name: '紙の灯籠 lyrics.png', type: 'image/png', text: '紙の灯籠, Midori Vale' });
  expect(shared!.size).toBeGreaterThan(1000);
});

test('the keyboard steers the player', async ({ page }) => {
  await pick(page, 'Choose files', [lanterns(), harbour(), { name: 'Lanterns.json', content: lyrics.plain }]);
  const title = page.locator('.now-title');
  const volume = () => page.evaluate(() => (window as unknown as { taikoStore: { getSnapshot(): { volume: number } } }).taikoStore.getSnapshot().volume);
  await expect(title).toContainText('紙の灯籠');

  // Next and previous, by letter and by Shift with an arrow.
  await page.keyboard.press('n');
  await expect(title).toHaveText('Harbour Lights');
  await page.keyboard.press('p');
  await expect(title).toContainText('紙の灯籠');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(title).toHaveText('Harbour Lights');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(title).toContainText('紙の灯籠');
  // A key held down asks once.
  await page.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { key: 'n', repeat: true, bubbles: true })));
  await page.waitForTimeout(300);
  await expect(title).toContainText('紙の灯籠');

  // Mute, and the volume.
  await page.keyboard.press('m');
  await expect(page.getByRole('button', { name: 'Unmute' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('m');
  await expect(page.getByRole('button', { name: 'Mute', exact: true })).toHaveAttribute('aria-pressed', 'false');
  const before = await volume();
  await page.keyboard.press('Shift+ArrowDown');
  expect(await volume()).toBeCloseTo(before - 0.05);
  await page.keyboard.press('Shift+ArrowUp');
  expect(await volume()).toBeCloseTo(before);

  // The keys still answer after the volume slider was the last thing touched, and it keeps its own arrows.
  await page.locator('.volume input[type="range"]').focus();
  await page.keyboard.press('n');
  await expect(title).toHaveText('Harbour Lights');
  await page.keyboard.press('p');
  await expect(title).toContainText('紙の灯籠');
  await page.locator('.volume input[type="range"]').blur();
  // Turning a muted player down keeps the volume it had, less the step.
  await page.keyboard.press('m');
  await page.keyboard.press('Shift+ArrowDown');
  expect(await volume()).toBeCloseTo(before - 0.05);
  await expect(page.getByRole('button', { name: 'Mute', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Shift+ArrowUp');
  // A held Space plays or pauses once, and doesn't page the screen down.
  expect(await page.evaluate(() => {
    const held = new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(held);
    return held.defaultPrevented;
  })).toBe(true);

  // Shuffle and repeat.
  await page.keyboard.press('s');
  await expect(page.getByRole('button', { name: 'Shuffle' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('s');
  await expect(page.getByRole('button', { name: 'Shuffle' })).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('r');
  await expect(page.getByRole('button', { name: 'Repeat: all songs' })).toBeVisible();
  await page.keyboard.press('r');
  await page.keyboard.press('r');
  await expect(page.getByRole('button', { name: 'Repeat: off' })).toBeVisible();

  // "/" goes to the search, and a letter typed there is only a letter.
  await page.keyboard.press('/');
  const search = page.getByLabel('Search your library');
  await expect(search).toBeFocused();
  await page.keyboard.type('n');
  await expect(search).toHaveValue('n');
  await expect(title).toContainText('紙の灯籠');
  await search.fill('');
  await search.blur();

  // "?" lists the keys; under the list the keys rest; Escape or "?" puts it away.
  await page.keyboard.press('?');
  const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(list).toContainText('Next song');
  await page.keyboard.press('n');
  await page.waitForTimeout(300);
  await expect(title).toContainText('紙の灯籠');
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await page.keyboard.press('?');
  await expect(list).toBeVisible();
  await page.keyboard.press('?');
  await expect(list).toHaveCount(0);

  // The list is in the options too.
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await expect(list).toBeVisible();
  await list.getByRole('button', { name: 'Done' }).click();
  await expect(list).toHaveCount(0);
});
