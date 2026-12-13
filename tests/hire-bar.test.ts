import { describe, expect, it } from 'vitest';
import { navProgress, previewDockDuration } from '@/lib/hireMeRuntime';

describe('navigation motion progress', () => {
  it('uses the same pose when crossing a position in either direction', () => {
    expect([0, 12, 24, 36, 48, 36, 24, 12, 0].map(y => navProgress(y, 48, false)))
      .toEqual([0, .25, .5, .75, 1, .75, .5, .25, 0]);
  });

  it('clamps rubber-band overscroll and jumps past the hero', () => {
    expect([-30, 0, 48, 200].map(y => navProgress(y, 48, false))).toEqual([0, 0, 1, 1]);
  });

  it('shows endpoints only when reduced motion is on', () => {
    expect([0, 12, 47.75, 48, 200, 47, 0].map(y => navProgress(y, 48, true)))
      .toEqual([0, 0, 0, 1, 1, 0, 0]);
  });
  it('finishes the untraveled part without a sub-frame snap near the end', () => {
    expect([-1, 0, .1, .25, .5, .9, .95, .98, 1, 2].map(previewDockDuration)).toEqual([220, 220, 198, 165, 110, 110, 110, 110, 0, 0]);
  });

});
