import { describe, expect, it } from 'vitest';
import { carveCommentCount } from '../src/carve-import';

describe('carveCommentCount', () => {
  it('counts comments but not the separators the kit writes', () => {
    expect(carveCommentCount('a #tag{%%}s b\n')).toBe(0);
    expect(carveCommentCount('a {% one %} b %% two\n\n%% three\n')).toBe(3);
  });
});
