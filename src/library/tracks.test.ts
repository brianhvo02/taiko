import { describe, expect, it } from 'vitest';
import { pathOfTrackId, trackIdOf } from '../shared/api';
import type { NasTrack } from '../shared/api';
import { albumPathOf, artistOrder, catalogIdFor } from './tracks';

describe('catalogIdFor', () => {
  it("uses the song's own Apple id when all its lyrics are borrowed", () => {
    expect(catalogIdFor([{ borrowed: true }], 'L', 'T')).toBe('T');
    expect(catalogIdFor([{ borrowed: true }, {}], 'L', 'T')).toBe('L');
    expect(catalogIdFor([], 'L', 'T')).toBe('L');
    expect(catalogIdFor([{ borrowed: true }], 'L', '')).toBe('');
  });
});

describe('everything by an artist, in the order it plays', () => {
  const song = (path: string, date?: string): NasTrack => ({ id: trackIdOf(path), title: path.split('/').pop()!, artist: 'Midori Vale', album: '', trackNumber: null, discNumber: null, durationSeconds: 10, lyrics: [], ...(date ? { date } : {}) });

  it('says which album folder a song is in', () => {
    expect(albumPathOf(song('Music/Midori Vale/Night Market/1.flac'))).toBe('Music/Midori Vale/Night Market');
    expect(albumPathOf({ ...song('x'), id: '!!' })).toBe('');
  });

  it('puts the albums oldest first, each in the order it came in, and the undated ones last', () => {
    const listed = [
      song('Music/A/Later/1.flac', '2024-05-01'), song('Music/A/Later/2.flac', '2024-05-01'),
      song('Music/A/Undated/1.flac'),
      song('Music/A/First/1.flac', '2019'), song('Music/A/First/2.flac', '2019'),
      // A song whose own date differs from its album's first song stays with its album.
      song('Music/A/Later/3.flac', '2001'),
      song('Music/V/Mixed/7.flac', '2021-01-01'),
    ];
    expect(artistOrder(listed).map((track) => pathOfTrackId(track.id))).toEqual([
      'Music/A/First/1.flac', 'Music/A/First/2.flac', 'Music/V/Mixed/7.flac',
      'Music/A/Later/1.flac', 'Music/A/Later/2.flac', 'Music/A/Later/3.flac', 'Music/A/Undated/1.flac',
    ]);
    expect(artistOrder([])).toEqual([]);
  });
});
