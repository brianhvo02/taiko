import { describe, expect, it } from 'vitest';
import { silentWav, stopsHiddenAudio } from './engine';

describe('silentWav', () => {
  it('is ten seconds of 8 kHz, 8-bit mono silence in a valid WAV header', async () => {
    const bytes = new Uint8Array(await silentWav().arrayBuffer());
    const view = new DataView(bytes.buffer);
    const text = (at: number, length: number) => String.fromCharCode(...bytes.slice(at, at + length));
    expect(bytes.length).toBe(44 + 80_000);
    expect([text(0, 4), text(8, 4), text(12, 4), text(36, 4)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(view.getUint32(4, true)).toBe(bytes.length - 8);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint16(34, true)).toBe(8);
    expect(view.getUint32(40, true)).toBe(80_000);
    // Unsigned 8-bit samples are silent at 128.
    expect(bytes.slice(44).every((sample) => sample === 128)).toBe(true);
  });
});

describe('stopsHiddenAudio', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';
  const ipadDesktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';
  const chromeMac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36';

  it('is true on an iPhone, even one that lets a page set the volume', () => {
    expect(stopsHiddenAudio(iphone, 5)).toBe(true);
  });

  it('is true on an iPad, which says it is a Mac but has a touch screen', () => {
    expect(stopsHiddenAudio(ipadDesktop, 5)).toBe(true);
  });

  it('is false on a Mac and on Android', () => {
    expect(stopsHiddenAudio(ipadDesktop, 0)).toBe(false);
    expect(stopsHiddenAudio(chromeMac, 0)).toBe(false);
    expect(stopsHiddenAudio(android, 5)).toBe(false);
  });
});
