import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { connectionBudget, warmPlan } from '@/lib/prefetchImages';

const root = path.resolve(__dirname, '..');

const projects = [
  { images: ['/a.avif', '/a2.avif'] },
  { images: ['/b.avif'] },
  { images: ['/a.avif', '/c.avif'] },
];

describe('image warm plan', () => {
  it('skips background work on save-data and 2g', () => {
    expect(connectionBudget({ saveData: true })).toEqual({
      decodeHeroes: false,
      concurrency: 1,
    });
    expect(connectionBudget({ effectiveType: '2g' })).toEqual({
      decodeHeroes: false,
      concurrency: 1,
    });
    expect(warmPlan(projects, connectionBudget({ saveData: true }))).toEqual([]);
  });

  it('warms only the unique covers', () => {
    const budget = connectionBudget({});
    expect(budget.decodeHeroes).toBe(true);
    expect(budget.concurrency).toBe(2);
    expect(warmPlan(projects, budget)).toEqual(['/a.avif', '/b.avif']);
  });

  it('uses one at a time on 3g or tight hardware', () => {
    expect(connectionBudget({ effectiveType: '3g' }).concurrency).toBe(1);
    expect(connectionBudget({ hardwareConcurrency: 2 }).concurrency).toBe(1);
    expect(connectionBudget({ deviceMemory: 2 }).concurrency).toBe(1);
  });

  it('never sends the homepage warmer a list of secondary slides', () => {
    const home = readFileSync(path.join(root, 'src/components/HomePage.astro'), 'utf8');
    expect(home).toContain('images: p.images.slice(0, 1)');
    const warm = readFileSync(path.join(root, 'src/scripts/image-warm.ts'), 'utf8');
    expect(warm).toContain('warmPlan');
    expect(warm).toContain('enqueueImages');
    const route = readFileSync(path.join(root, 'src/scripts/work-route.ts'), 'utf8');
    expect(route).toContain('paneImageSrcs');
    expect(route).toContain('warmPane');
    expect(route).not.toContain('enqueueImages(srcs.slice(1)');
    expect(route).not.toMatch(/querySelectorAll\('img'\)\.forEach/);
  });
});
