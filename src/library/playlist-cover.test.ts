import { describe, expect, it } from 'vitest';
import { trackIdOf } from '../shared/api';
import { playlistCovers, playlistsByFolder } from './playlist-cover';

const song = (album: string, n = 1) => ({ id: trackIdOf(`Music/Midori Vale/${album}/${n}.flac`) });
const albums = ['One', 'Two', 'Three', 'Four', 'Five'].map((name) => ({ path: `Music/Midori Vale/${name}`, cover: `cover/${name}` }));

describe('a playlist\'s cover', () => {
  it('is the pictures of its first four different albums, in the order they come', () => {
    expect(playlistCovers([song('Two'), song('One'), song('Two', 2), song('Five'), song('Three'), song('Four')], albums)).toEqual(['cover/Two', 'cover/One', 'cover/Five', 'cover/Three']);
  });

  it('is its first album\'s picture alone when it has fewer than four', () => {
    expect(playlistCovers([song('Two'), song('Two', 2)], albums)).toEqual(['cover/Two']);
    expect(playlistCovers([song('Three'), song('One'), song('Two')], albums)).toEqual(['cover/Three']);
  });

  it('passes over songs whose album has no picture or isn\'t in the library, and is nothing without any', () => {
    const some = [...albums.slice(0, 2), { path: 'Music/Midori Vale/Bare', cover: null }];
    expect(playlistCovers([song('Bare'), song('Elsewhere'), { id: '!!' }, { id: '' }, song('Two')], some)).toEqual(['cover/Two']);
    expect(playlistCovers([song('Bare'), song('Elsewhere')], some)).toEqual([]);
    expect(playlistCovers([], albums)).toEqual([]);
  });
});

describe('a playlist\'s cover, asked for again', () => {
  it('is not worked out twice for the same songs and albums', () => {
    const tracks = [song('Two'), song('One')];
    const first = playlistCovers(tracks, albums);
    expect(playlistCovers(tracks, albums)).toBe(first);
    // Other songs, or a library read again, are worked out afresh.
    expect(playlistCovers([...tracks], albums)).not.toBe(first);
    expect(playlistCovers(tracks, [...albums])).not.toBe(first);
    expect(playlistCovers(tracks, [{ path: 'Music/Midori Vale/Two', cover: 'cover/new' }])).toEqual(['cover/new']);
  });
});

describe('playlists by folder', () => {
  const list = (name: string, folder?: string) => ({ name, ...(folder === undefined ? {} : { folder }) });

  it('puts those without a folder first, then each folder by name, playlists in the order they were in', () => {
    const groups = playlistsByFolder([list('B', 'evenings'), list('Loose'), list('A', 'Mornings'), list('C', 'evenings'), list('Cleared', ''), list('D', 'Évora')]);
    expect(groups.map((group) => [group.folder, group.playlists.map((playlist) => playlist.name)])).toEqual([
      ['', ['Loose', 'Cleared']], ['evenings', ['B', 'C']], ['Évora', ['D']], ['Mornings', ['A']],
    ]);
  });

  it('is one group without a name when nothing is filed, and nothing for no playlists', () => {
    expect(playlistsByFolder([list('A'), list('B')])).toEqual([{ folder: '', playlists: [list('A'), list('B')] }]);
    expect(playlistsByFolder([list('A', 'Only')])).toEqual([{ folder: 'Only', playlists: [list('A', 'Only')] }]);
    expect(playlistsByFolder([])).toEqual([]);
  });
});
