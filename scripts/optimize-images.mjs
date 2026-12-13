#!/usr/bin/env node
/**
 * Convert public JPEG/PNG (except the Open Graph portrait) to AVIF.
 * Caps the long edge at 1920 so gallery "previews" are web-sized.
 */
import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');
const MAX_EDGE = 1920;
const SKIP = new Set(['profile_square.jpg']);

async function walk(dir) {
  const out = [];
  for (const ent of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'github' || ent.name === 'fonts') continue;
      out.push(...(await walk(full)));
      continue;
    }
    if (!/\.(jpe?g|png)$/i.test(ent.name)) continue;
    if (SKIP.has(ent.name)) continue;
    out.push(full);
  }
  return out;
}

async function convert(src) {
  const dest = src.replace(/\.(jpe?g|png)$/i, '.avif');
  const png = /\.png$/i.test(src);
  const img = sharp(src);
  const meta = await img.metadata();
  let pipeline = img.rotate();
  const w = meta.width || 0;
  const h = meta.height || 0;
  if (w > MAX_EDGE || h > MAX_EDGE) {
    pipeline = pipeline.resize({
      width: MAX_EDGE,
      height: MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }
  const before = (await stat(src)).size;
  await pipeline
    .avif({
      quality: png ? 72 : 50,
      effort: 6,
      chromaSubsampling: png ? '4:4:4' : '4:2:0',
    })
    .toFile(dest);
  const after = (await stat(dest)).size;
  await unlink(src);
  return { src, dest, before, after };
}

const files = await walk(pub);
let before = 0;
let after = 0;
for (const file of files) {
  const row = await convert(file);
  before += row.before;
  after += row.after;
  const rel = path.relative(pub, row.dest);
  const pct = row.before ? Math.round((100 * row.after) / row.before) : 0;
  console.log(`${rel}  ${row.before} -> ${row.after} (${pct}%)`);
}
console.log(
  `done ${files.length} files  ${before} -> ${after} (${
    before ? Math.round((100 * after) / before) : 0
  }%)`
);

// Reuse one display-sized image for the homepage thumb and the live overlay fallback.
const work = path.join(root, 'content/work');
const thumbDir = path.join(pub, 'work-thumb');
await mkdir(thumbDir, { recursive: true });
for (const file of (await readdir(work)).filter((name) => name.endsWith('.md'))) {
  const source = (await readFile(path.join(work, file), 'utf8')).match(/^images:\n  - \/(.+)$/m)?.[1];
  if (!source) continue;
  await sharp(path.join(pub, source)).resize({ width: 280, withoutEnlargement: true })
    .avif({ quality: 48, effort: 7 }).toFile(path.join(thumbDir, file.replace(/\.md$/, '.avif')));
}
