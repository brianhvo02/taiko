import { describe, expect, it } from 'vitest';
import { catalogIdFor } from './tracks';

describe('catalogIdFor', () => {
  it("uses the song's own Apple id when all its lyrics are borrowed", () => {
    expect(catalogIdFor([{ borrowed: true }], 'L', 'T')).toBe('T');
    expect(catalogIdFor([{ borrowed: true }, {}], 'L', 'T')).toBe('L');
    expect(catalogIdFor([], 'L', 'T')).toBe('L');
    expect(catalogIdFor([{ borrowed: true }], 'L', '')).toBe('');
  });
});
