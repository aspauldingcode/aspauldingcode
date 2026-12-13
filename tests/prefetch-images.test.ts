import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { connectionBudget } from '@/lib/prefetchImages';

const root = path.resolve(__dirname, '..');

describe('image loading budgets', () => {
  it('skips background work on save-data and 2g', () => {
    for (const hints of [{ saveData: true }, { effectiveType: '2g' }]) {
      expect(connectionBudget(hints)).toEqual({ decodeHeroes: false, concurrency: 1 });
    }
  });

  it('uses one at a time on 3g or tight hardware', () => {
    expect(connectionBudget({ effectiveType: '3g' }).concurrency).toBe(1);
    expect(connectionBudget({ hardwareConcurrency: 2 }).concurrency).toBe(1);
    expect(connectionBudget({ deviceMemory: 2 }).concurrency).toBe(1);
  });

  it('ships small thumbnails for every work cover', () => {
    const work = path.join(root, 'content/work');
    let bytes = 0;
    for (const file of readdirSync(work).filter((file) => file.endsWith('.md'))) {
      if (!/^images:\n  - .+/m.test(readFileSync(path.join(work, file), 'utf8'))) continue;
      const thumb = path.join(root, 'public/work-thumb', file.replace(/\.md$/, '.avif'));
      expect(existsSync(thumb), thumb).toBe(true);
      bytes += statSync(thumb).size;
    }
    expect(bytes).toBeLessThan(25 * 1024);
  });

  it('keeps gallery image URLs inert while preparing work panes', () => {
    const route = readFileSync(path.join(root, 'src/scripts/work-route.ts'), 'utf8');
    const prepare = route.slice(route.indexOf('async function prepareSlug('), route.indexOf('export function openPreparedWork('));
    expect(prepare).toContain("template.content.querySelectorAll<HTMLImageElement>('.carousel-img[src]:not(.carousel-peek)')");
    expect(prepare.indexOf("img.removeAttribute('src')")).toBeLessThan(prepare.indexOf('wrap.append(template.content)'));
    expect(prepare).not.toContain('enqueueImages(');
    expect(route).toMatch(/function queuePaneHydrate[\s\S]+img\.src = img\.dataset\.parkedSrc/);
  });
});
