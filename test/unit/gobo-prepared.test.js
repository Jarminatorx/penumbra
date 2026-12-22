import { describe, expect, it } from 'vitest';
import { keepRecent } from '../../scripts/core/gobo/image.js';

describe("the gobo card's prepared images", () => {
  it('holds its limit and no more, dropping the oldest to make room', () => {
    const cache = new Map();
    for (let n = 1; n <= 8; n++) keepRecent(cache, 8, `image ${n}`, { n });
    expect([...cache.keys()]).toHaveLength(8);
    const ninth = keepRecent(cache, 8, 'image 9', { n: 9 });
    expect(ninth).toEqual({ n: 9 });
    expect(cache.size).toBe(8);
    expect(cache.has('image 1')).toBe(false);
    expect(cache.get('image 9')).toBe(ninth);
  });
});
