import { describe, expect, it } from 'vitest';
import { silentWav } from './engine';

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
