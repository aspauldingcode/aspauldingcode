#!/usr/bin/env node
/**
 * Parse resume.json, check JSON Resume v1.0.0 shape, and apply house rules.
 * Exit 1 with one issue per line. Used by `npm run resume:check` and the Resume badge.
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RESUME_CALVER_RE,
  publicResumePdfPath,
  readResumePdfMeta,
} from './resumeCalver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RESUME_PATH = path.join(ROOT, 'resume.json');
const SCHEMA_HREF =
  'https://raw.githubusercontent.com/jsonresume/resume-schema/v1.0.0/schema.json';

const ROOT_KEYS = new Set([
  '$schema',
  'basics',
  'work',
  'volunteer',
  'education',
  'awards',
  'certificates',
  'publications',
  'skills',
  'languages',
  'interests',
  'references',
  'projects',
  'meta',
]);

const ISO8601 =
  /^([1-2][0-9]{3}-[0-1][0-9]-[0-3][0-9]|[1-2][0-9]{3}-[0-1][0-9]|[1-2][0-9]{3})$/;

export function parseResumeFile(filePath = RESUME_PATH) {
  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return { ok: false, resume: null, issues: [`cannot read ${filePath}`] };
  }
  try {
    return { ok: true, resume: JSON.parse(raw), issues: [] };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'invalid JSON';
    return { ok: false, resume: null, issues: [`resume.json parse failure: ${detail}`] };
  }
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function walkStrings(value, visit, trail = '$') {
  if (typeof value === 'string') {
    visit(value, trail);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => walkStrings(item, visit, `${trail}[${i}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      walkStrings(child, visit, `${trail}.${key}`);
    }
  }
}

function checkDate(value, trail, issues) {
  if (value == null) return;
  if (value === '') {
    issues.push(`${trail}: omit empty date (JSON Resume iso8601; missing means present)`);
    return;
  }
  if (!ISO8601.test(value)) {
    issues.push(`${trail}: not JSON Resume iso8601 (${value})`);
  }
}

function checkUrl(value, trail, issues) {
  if (value == null) return;
  if (value === '') {
    issues.push(`${trail}: omit empty url (JSON Resume uri)`);
    return;
  }
  if (!isHttpUrl(value)) {
    issues.push(`${trail}: not an http(s) uri (${value})`);
  }
}

export function validateResume(resume, opts = {}) {
  const issues = [];
  let pdfMeta;
  try {
    pdfMeta = opts.pdfMeta ?? readResumePdfMeta(ROOT);
  } catch {
    issues.push('src/lib/resumePdf.json is missing (run npm run resume:pdf)');
  }
  if (pdfMeta && !RESUME_CALVER_RE.test(pdfMeta.version)) {
    issues.push(`resume CalVer must be vYYYY.MM.DD (got ${pdfMeta.version})`);
  }
  const pdfPath = opts.pdfPath ?? (pdfMeta ? publicResumePdfPath(ROOT, pdfMeta) : '');

  if (!resume || typeof resume !== 'object' || Array.isArray(resume)) {
    return ['resume.json must be a JSON object'];
  }

  for (const key of Object.keys(resume)) {
    if (!ROOT_KEYS.has(key)) {
      issues.push(`$.${key}: not a JSON Resume v1.0.0 root key`);
    }
  }

  if (resume.$schema !== SCHEMA_HREF) {
    issues.push(`$.$schema must be ${SCHEMA_HREF}`);
  }

  const basics = resume.basics;
  if (!basics || typeof basics !== 'object') {
    issues.push('$.basics is required');
  } else {
    if (!basics.name) issues.push('$.basics.name is required');
    if (!basics.label) issues.push('$.basics.label is required');
    checkUrl(basics.url, '$.basics.url', issues);
    if (basics.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(basics.email)) {
      issues.push('$.basics.email is not an email');
    }
  }

  const education = resume.education;
  if (!Array.isArray(education) || education.length !== 1) {
    issues.push('$.education must list Eastern Washington University only');
  } else {
    const school = education[0];
    if (school.institution !== 'Eastern Washington University') {
      issues.push('$.education[0].institution must be Eastern Washington University');
    }
    if (school.area !== 'Computer Science') {
      issues.push('$.education[0].area must be Computer Science');
    }
    if (Object.hasOwn(school, 'startDate')) {
      issues.push('$.education[0].startDate must be omitted from the public resume');
    }
    if (!String(school.endDate || '').startsWith('2028-05-')) {
      issues.push('$.education[0].endDate must be in May 2028');
    }
    if (school.studyType !== 'Bachelor of Science') {
      issues.push('$.education[0].studyType must contain only the degree');
    }
    checkUrl(school.url, '$.education[0].url', issues);
    checkDate(school.endDate, '$.education[0].endDate', issues);
  }

  const endsWithStop = (text) => /[.!?]$/.test(String(text).trim());

  if (basics?.summary && !endsWithStop(basics.summary)) {
    issues.push('$.basics.summary must end with a period');
  }

  for (const [i, job] of (resume.work ?? []).entries()) {
    if (!job?.name) issues.push(`$.work[${i}].name is required`);
    if (!job?.position) issues.push(`$.work[${i}].position is required`);
    checkDate(job?.startDate, `$.work[${i}].startDate`, issues);
    checkDate(job?.endDate, `$.work[${i}].endDate`, issues);
    checkUrl(job?.url, `$.work[${i}].url`, issues);
    for (const [j, line] of (job.highlights ?? []).entries()) {
      if (line && !endsWithStop(line)) {
        issues.push(`$.work[${i}].highlights[${j}] must end with a period`);
      }
    }
  }

  for (const [i, award] of (resume.awards ?? []).entries()) {
    if (!award?.title) issues.push(`$.awards[${i}].title is required`);
    checkDate(award?.date, `$.awards[${i}].date`, issues);
    checkUrl(award?.url, `$.awards[${i}].url`, issues);
  }

  for (const [i, pub] of (resume.publications ?? []).entries()) {
    if (!pub?.name) issues.push(`$.publications[${i}].name is required`);
    checkDate(pub?.releaseDate, `$.publications[${i}].releaseDate`, issues);
    checkUrl(pub?.url, `$.publications[${i}].url`, issues);
    if (pub?.summary && !endsWithStop(pub.summary)) {
      issues.push(`$.publications[${i}].summary must end with a period`);
    }
  }

  for (const [i, project] of (resume.projects ?? []).entries()) {
    if (!project?.name) issues.push(`$.projects[${i}].name is required`);
    checkDate(project?.startDate, `$.projects[${i}].startDate`, issues);
    checkDate(project?.endDate, `$.projects[${i}].endDate`, issues);
    checkUrl(project?.url, `$.projects[${i}].url`, issues);
    if (project?.description && !endsWithStop(project.description)) {
      issues.push(`$.projects[${i}].descrip…20388 tokens truncated…pacity: 1;
    pointer-events: auto;
  }

  .split-shell[data-open] .split-detail > .split-detail-slot {
    min-height: 0;
  }

  .split-shell[data-open] .split-detail .wrap {
    padding: 0.45rem 1rem 2rem;
  }

  .footer.site-chrome-foot {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .split-shell[data-open] .footer.site-chrome-foot {
    display: none;
  }

  .split-shell[data-open][data-active='view'] .split-detail:has([data-work-pane][data-show] .embed-viewer.is-frame, .split-detail-slot:not([hidden], [data-work-cache]) .embed-viewer.is-frame) {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .split-shell[data-open][data-active='view']
    .split-detail:has([data-work-pane][data-show] .embed-viewer.is-frame, .split-detail-slot:not([hidden], [data-work-cache]) .embed-viewer.is-frame)
    .split-detail-slot:not([data-work-cache]) {
    display: flex;
    flex-direction: column;
    flex: 1 1 0;
    min-height: 0;
    height: 100%;
  }

  .split-shell[data-open][data-active='view'] .embed-viewer.is-frame {
    display: flex;
    flex-direction: column;
    flex: 1 1 0;
    width: 100%;
    min-height: 0;
    height: 100%;
  }
}

@media (max-width: 63.999rem) and (prefers-reduced-motion: reduce) {
  .split-shell,
  .split-detail {
    transition: none;
  }
}

@media (min-width: 64rem) {
  body:has(.split-shell:not([data-home-shell])) {
    overflow: hidden;
  }

  .split-shell:not([data-home-shell]) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 0fr);
    width: 100%;
    height: 100dvh;
    max-height: 100dvh;
    transition: grid-template-columns 0.42s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .split-shell[data-open] {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }

  .split-shell[data-open][data-active='view'] {
    grid-template-columns: minmax(0, 0fr) minmax(0, 1fr);
  }

  .split-shell:not([data-home-shell]) .split-main {
    display: block !important;
    height: 100%;
    scrollbar-gutter: stable;
    overflow-x: hidden;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
  }

  .split-shell[data-open] .split-main {
    display: block !important;
  }

  .split-shell:not([data-home-shell]) .split-detail {
    display: block !important;
    height: 100%;
    overflow: hidden;
    border-left: 1px solid transparent;
    background: var(--bg);
    opacity: 0;
    transition:
      opacity 0.28s ease,
      border-color 0.28s ease;
  }

  /* Home overlay is viewport-fixed. Do not use the MPA 100% + overflow
     hidden box or GitHub cards and project pages cannot scroll. */
  .split-shell[data-home-shell][data-open] > .split-detail {
    display: block !important;
    height: auto;
    max-height: none;
    overflow: auto;
    -webkit-overflow-scrolling: touch;
    border-left: none;
    background: var(--bg);
    opacity: 1;
  }

  .split-shell[data-open] .split-detail {
    overflow-x: hidden;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    border-left-color: var(--line);
    opacity: 1;
  }

  /* Framed /view only: lock pane height so the iframe fills the rest. */
  .split-shell[data-open][data-active='view'] .split-detail:has([data-work-pane][data-show] .embed-viewer.is-frame, .split-detail-slot:not([hidden], [data-work-cache]) .embed-viewer.is-frame) {
    display: flex !important;
    flex-direction: column;
    overflow: hidden;
    height: 100%;
    max-height: 100%;
  }

  .split-shell[data-open][data-active='view']
    .split-detail:has([data-work-pane][data-show] .embed-viewer.is-frame, .split-detail-slot:not([hidden], [data-work-cache]) .embed-viewer.is-frame)
    .split-detail-slot:not([data-work-cache]) {
    display: flex;
    flex-direction: column;
    flex: 1 1 0;
    min-height: 0;
    height: 100%;
  }

  .split-shell[data-open][data-active='view'] .embed-viewer.is-frame {
    display: flex;
    flex-direction: column;
    flex: 1 1 0;
    width: 100%;
    min-height: 0;
    height: 100%;
  }

  .split-shell:not([data-home-shell]) .wrap {
    width: min(40rem, 100%);
    padding-top: 1.75rem;
    padding-bottom: 2.5rem;
    padding-inline: 1.25rem;
  }

  .split-shell .project-home {
    display: block;
  }
}

@media (min-width: 64rem) and (prefers-reduced-motion: reduce) {
  .split-shell,
  .split-detail {
    transition: none;
  }
}

/* Keyed remount wrapper. Avoid display:contents — Safari drops flex height
   for framed /view iframes when the slot is contents-only. */
.split-detail-slot {
  display: block;
  min-height: 100%;
}

/* Home-born overlay geometry is in globals.css. Kill grid lerp and opacity. */
.split-shell[data-home-shell],
.split-shell[data-home-shell] .split-detail {
  transition: none;
}

.split-shell[data-home-shell] {
  display: block;
  height: auto;
  max-height: none;
  overflow: visible;
  grid-template-columns: none;
}

.split-shell[data-home-shell] .split-main {
  display: block !important;
  height: auto;
  overflow: visible;
}

.split-shell[data-home-shell] > .split-detail,
.split-shell[data-home-shell][data-open] > .split-detail {
  opacity: 1 !important;
  will-change: auto;
  border-left: none;
}

@media (min-width: 64rem) {
  .split-shell[data-home-shell] .split-detail .wrap {
    width: min(40rem, 100%);
    padding-top: 0.45rem;
    padding-bottom: 2.5rem;
    padding-inline: 1.25rem;
  }

  .split-shell[data-home-shell] .project-home {
    display: block;
  }
}

[data-work-cache] {
  display: grid;
}

[data-work-pane] {
  grid-area: 1 / 1;
  visibility: hidden;
  content-visibility: hidden;
  pointer-events: none;
}

[data-work-pane][data-show] {
  visibility: visible;
  content-visibility: visible;
  pointer-events: auto;
}

@media (max-width: 63.999rem) {
  .split-shell:not([data-open]) [data-work-cache] {
    width: 100vw;
  }
}

@media (min-width: 64rem) {
  .split-shell:not([data-open]) [data-work-cache] {
    width: min(40rem, 50vw);
  }
}

/* Detail column: project / resume / link preview / embed chrome share one shell. */
.detail-pane {
  width: 100%;
  background: var(--bg);
}

.detail-nav {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.35rem 1rem;
  margin: 0 0 1.15rem;
}

.detail-nav .crumb {
  margin: 0;
}

.detail-open {
  flex: 0 0 auto;
  font-size: 0.9rem;
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 0.15em;
  text-decoration-thickness: 1.5px;
}

.detail-actions {
  margin: -0.55rem 0 1.15rem;
  font-size: 0.9rem;
}

.detail-actions a {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 0.15em;
  text-decoration-thickness: 1.5px;
}

@media (hover: hover) {
  .detail-actions a:hover {
    text-decoration-thickness: 2px;
  }
}

[data-direct-preview]:not(:empty),
[data-direct-preview-fallback]:not([hidden]) {
  display: contents;
}

.preview-embed-pending {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  pointer-events: none;
}

[data-preview-embed] iframe:not([data-loaded]) { visibility: hidden; }
[data-preview-embed]:has(iframe[data-loaded]) .preview-embed-pending { display: none; }

/* In-portfolio framed site (right pane). */
.embed-viewer {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-height: 100%;
  background: var(--bg);
}

.embed-viewer.is-frame > .wrap {
  flex: 0 0 auto;
  padding-bottom: 0.85rem;
}

.embed-stage {
  position: relative;
  flex: 1 1 0;
  min-height: 16rem;
  /* Flex child (not only absolute) so WebKit gives the iframe a real height. */
  display: flex;
  flex-direction: column;
  background: color-mix(in srgb, var(--bg) 88%, var(--line));
  border-top: 1px solid var(--line);
}

.embed-frame {
  display: block;
  flex: 1 1 0;
  width: 100%;
  min-width: 0;
  min-height: 16rem;
  height: 100%;
  border: 0;
  background: var(--bg);
  /* WebKit: avoid collapsing replaced flex items */
  align-self: stretch;
}

.embed-home {
  margin: 0.75rem 1rem 1rem;
  flex: 0 0 auto;
}

@media (min-width: 64rem) {
  .embed-viewer {
    min-height: 0;
  }

  .embed-home {
    display: none;
  }
}

/* Uniform profile cards for non-embeddable social links. */
.profile-card {
  display: grid;
  gap: 1rem;
  align-content: start;
  margin: 0 0 0.25rem;
  min-width: 0;
  padding: 1rem 1.05rem 1.1rem;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--bg) 92%, var(--line));
}

.profile-card-head {
  display: flex;
  align-items: flex-start;
  gap: 0.9rem;
  min-width: 0;
  text-decoration: none;
  color: inherit;
  border-radius: calc(var(--radius) - 2px);
}

a.profile-card-head:hover .profile-card-name,
a.profile-card-head:focus-visible .profile-card-name {
  color: var(--accent);
}

a.profile-card-head:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}

.profile-card-avatar {
  flex: 0 0 auto;
  width: 5.5rem;
  height: 5.5rem;
  border-radius: var(--radius);
  overflow: hidden;
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--bg) 70%, var(--line));
}

.profile-card-avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.profile-card-avatar-fallback {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  font-size: 1.35rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--muted);
}

.profile-card-identity {
  display: grid;
  gap: 0.2rem;
  min-width: 0;
  flex: 1 1 auto;
  padding-top: 0.1rem;
}

.profile-card-network {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin: 0;
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
  min-width: 0;
}

.profile-card-network span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.profile-card-favicon {
  width: 0.875rem;
  height: 0.875rem;
  border-radius: 2px;
  object-fit: contain;
  flex: 0 0 auto;
}

.profile-card-name {
  margin: 0;
  font-size: clamp(1.25rem, 3vw, 1.55rem);
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.02em;
  color: var(--fg);
  overflow-wrap: break-word;
}

.profile-card-username {
  margin: 0;
  font-size: 0.95rem;
  color: var(--accent);
  overflow-wrap: anywhere;
}

.profile-card-status {
  margin: 0.15rem 0 0;
  justify-self: start;
  padding: 0.15rem 0.45rem;
  border-radius: 4px;
  border: 1px solid var(--line);
  background: var(--accent-soft);
  color: var(--fg);
  font-size: 0.78rem;
  font-weight: 400;
}

.profile-card-bio {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.45;
  color: var(--fg);
  overflow-wrap: break-word;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 5;
  line-clamp: 5;
  overflow: hidden;
  white-space: pre-line;
}

.profile-card-bio.is-empty {
  color: var(--muted);
  font-style: italic;
}

.profile-card-bio.is-skeleton,
.profile-card-username.is-skeleton {
  min-height: 1.2em;
  border-radius: 4px;
  background: color-mix(in srgb, var(--line) 55%, var(--bg));
  color: transparent;
}

.profile-card-bio.is-skeleton {
  min-height: 3.2em;
}

.profile-card-stats {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.5rem;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  padding: 0.75rem 0;
}

.profile-card-stats[data-cols='2'] {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.profile-card-stats li {
  display: grid;
  gap: 0.15rem;
  min-width: 0;
  text-align: center;
}

.profile-card-stats a,
.profile-card-stats button {
  display: grid;
  gap: 0.15rem;
  min-width: 0;
  width: 100%;
  text-align: center;
  text-decoration: none;
  color: inherit;
  appearance: none;
  background: none;
  border: 0;
  padding: 0;
  margin: 0;
  font: inherit;
  cursor: pointer;
}

.profile-card-stats a:hover .profile-card-stat-value,
.profile-card-stats a:focus-visible .profile-card-stat-value,
.profile-card-stats button:hover .profile-card-stat-value,
.profile-card-stats button:focus-visible .profile-card-stat-value,
.profile-card-stats button[aria-expanded='true'] .profile-card-stat-value {
  color: var(--accent);
}

.profile-card-stat-value {
  font-size: 1.15rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
  color: var(--fg);
}

.profile-card-stat-label {
  font-size: 0.72rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.profile-card-extras {
  display: grid;
  gap: 0.45rem;
  margin: 0;
}

.profile-card-extra {
  display: grid;
  grid-template-columns: 6.5rem minmax(0, 1fr);
  gap: 0.5rem 0.75rem;
  align-items: baseline;
  font-size: 0.9rem;
}

.profile-card-extra dt {
  margin: 0;
  color: var(--muted);
  font-size: 0.78rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.profile-card-extra dd {
  margin: 0;
  color: var(--fg);
  overflow-wrap: anywhere;
}

.profile-card-note {
  margin: 0;
  font-size: 0.85rem;
  line-height: 1.45;
  color: var(--muted);
}

.profile-papers {
  margin: 0;
  padding: 0.85rem 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.profile-papers-heading,
.profile-card-section-heading {
  margin: 0 0 0.65rem;
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted);
}

.profile-card-gh {
  margin: 0;
  padding: 0.85rem 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  min-width: 0;
}

.profile-card-gh .gh-stats {
  max-width: none;
}

.profile-pins {
  margin: 0;
  padding: 0.15rem 0 0;
}

.profile-pins-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 0.65rem;
}

@media (min-width: 560px) {
  .profile-pins-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.profile-pin {
  display: grid;
  gap: 0.35rem;
  min-width: 0;
  height: 100%;
  padding: 0.75rem 0.8rem;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  text-decoration: none;
  color: inherit;
  background: color-mix(in srgb, var(--bg) 80%, var(--line));
}

.profile-pin:hover,
.profile-pin:focus-visible {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
}

.profile-pin:hover .profile-pin-name,
.profile-pin:focus-visible .profile-pin-name {
  color: var(--accent);
}

.profile-pin-name {
  font-weight: 600;
  font-size: 0.95rem;
  overflow-wrap: anywhere;
}

.profile-pin-desc {
  font-size: 0.85rem;
  line-height: 1.4;
  color: var(--muted);
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  overflow: hidden;
}

.profile-pin-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem 0.85rem;
  font-size: 0.75rem;
  color: var(--muted);
}

.profile-pin-lang {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.profile-pin-swatch {
  width: 0.65rem;
  height: 0.65rem;
  border-radius: 50%;
  flex: 0 0 auto;
}

.profile-papers-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 1rem;
}

.profile-papers-list > li {
  display: grid;
  gap: 0.45rem;
  min-width: 0;
}

.profile-papers-photo {
  display: block;
  width: 100%;
  height: auto;
  max-height: 22rem;
  object-fit: cover;
  object-position: center 30%;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--bg) 70%, var(--line));
}

.profile-papers-author {
  margin: 0.15rem 0 0;
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--fg);
}

.profile-papers-title {
  color: var(--fg);
  font-weight: 600;
  font-size: 1.02rem;
  line-height: 1.35;
  overflow-wrap: break-word;
}

.profile-papers-list a:hover,
.profile-papers-list a:focus-visible {
  color: var(--accent);
}

.profile-papers-meta {
  display: grid;
  gap: 0.28rem;
  margin: 0.15rem 0 0;
}

.profile-papers-meta > div {
  display: grid;
  grid-template-columns: 7.25rem minmax(0, 1fr);
  gap: 0.5rem 0.75rem;
  align-items: baseline;
}

.profile-papers-meta dt {
  margin: 0;
  color: var(--muted);
  font-size: 0.72rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.profile-papers-meta dd {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.4;
  color: var(--fg);
  overflow-wrap: break-word;
}

.profile-papers-summary,
.profile-papers-href,
.profile-papers-symposium {
  margin: 0;
  font-size: 0.85rem;
  line-height: 1.45;
  color: var(--muted);
}

.profile-papers-summary {
  color: var(--fg);
}

.profile-papers-href a,
.profile-papers-symposium a {
  font-weight: 400;
  overflow-wrap: anywhere;
}

.profile-papers-symposium {
  margin: 0.85rem 0 0;
  padding-top: 0.75rem;
  border-top: 1px solid var(--line);
}

.profile-card.is-loading .profile-card-name {
  color: var(--muted);
}

.crumb {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.35rem 0.45rem;
  margin: 0 0 1.25rem;
  font-size: 0.9rem;
  color: var(--muted);
}

.crumb a {
  color: var(--accent);
}

.crumb-home {
  font-weight: 600;
}

.crumb-sep {
  color: var(--line);
  user-select: none;
}

.crumb [aria-current='page'] {
  color: var(--fg);
}

.project-foot {
  width: 100%;
  margin-top: 2.5rem;
}

.project-foot .footer {
  margin-top: 0.75rem;
}

.project-cta {
  margin: 0 0 1rem;
}

.project-home {
  margin: 0 0 1.25rem;
  font-size: 0.95rem;
}

.project-home a {
  font-weight: 600;
}

.project-detail {
  width: 100%;
}

.project-detail h1 {
  font-size: clamp(1.6rem, 4vw, 2.1rem);
  font-weight: 600;
  letter-spacing: -0.02em;
  margin: 0 0 0.35rem;
  width: auto;
  max-width: 100%;
}

.project-detail .years {
  width: auto;
  max-width: 100%;
}

.project-body {
  margin: 1.25rem 0;
  display: grid;
  gap: 0.9rem;
  width: 100%;
  max-width: none;
  color: color-mix(in srgb, var(--fg) 92%, var(--muted));
  font-kerning: normal;
  font-feature-settings: "kern" 1, "liga" 1, "calt" 1;
}

.project-body p {
  margin: 0;
}

.project-body a {
  color: var(--accent);
}

.project-body ul,
.project-body ol {
  margin: 0;
  padding-left: 1.2rem;
  text-align: start;
  text-align-last: start;
  hyphens: none;
}

.project-body li {
  text-align: start;
  text-align-last: start;
}

.project-body code {
  font-size: 0.92em;
  hyphens: none;
}

.carousel-block {
  display: grid;
  gap: 0.55rem;
  margin: 1rem 0 0;
  width: 100%;
}

.carousel {
  display: grid;
  justify-items: center;
  width: 100%;
}

.carousel-frame {
  --carousel-h: min(70vh, 34rem);
  --aw: 4;
  --ah: 3;
  position: relative;
  box-sizing: border-box;
  /* Cap by height and width while keeping stage landscape. */
  width: min(100%, calc(var(--carousel-h) * var(--aw) / var(--ah)));
  max-width: 100%;
  aspect-ratio: var(--aw) / var(--ah);
  max-height: var(--carousel-h);
  margin-inline: auto;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--bg) 82%, var(--line));
  overflow: hidden;
}

.carousel-track {
  position: absolute;
  inset: 0;
  display: flex;
  overflow-x: auto;
  overflow-y: hidden;
  scroll-snap-type: x mandatory;
  scroll-behavior: auto;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  outline: none;
  touch-action: pan-x pan-y;
}

.carousel-track::-webkit-scrollbar {
  display: none;
}

.carousel-slide {
  position: relative;
  flex: 0 0 100%;
  width: 100%;
  height: 100%;
  scroll-snap-align: center;
  scroll-snap-stop: always;
  min-width: 0;
  min-height: 0;
  display: grid;
  place-items: center;
  overflow: hidden;
}

/* Letterbox in the fixed stage. */
.carousel-img {
  width: 100% !important;
  height: 100% !important;
  max-width: 100% !important;
  max-height: 100% !important;
  object-fit: contain !important;
  object-position: center !important;
  -webkit-user-drag: none;
  user-select: none;
  pointer-events: none;
}

/* Gallery transport uses shared .ctrl / .ctrl-row / .ctrl-meta */
.carousel-block > .ctrl-row {
  margin-top: 0.15rem;
  position: relative;
  z-index: 2;
}

.carousel-block .ctrl-meta {
  min-width: 4rem;
  flex: 0 0 auto;
}

.player {
  margin-top: 1rem;
  padding: 0.9rem;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  display: grid;
  gap: 0.65rem;
}

.player-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.player-label {
  margin: 0;
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}

.player-cover {
  width: 3rem;
  height: 3rem;
  border-radius: 4px;
  object-fit: cover;
  border: 1px solid var(--line);
}

/* Player transport uses shared .ctrl / .ctrl-row */

.player-now {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 600;
}

.player-seek {
  width: 100%;
}

.player-tracks {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 0.25rem;
  max-height: 11rem;
  overflow: auto;
}

.player-tracks button {
  width: 100%;
  text-align: left;
  font: inherit;
  font-size: 0.9rem;
  border: none;
  background: transparent;
  color: var(--muted);
  padding: 0.3rem 0.15rem;
  cursor: pointer;
  border-radius: var(--radius);
  text-underline-offset: 0.15em;
}

.player-tracks button:hover:not(:disabled) {
  color: var(--accent);
  text-decoration: underline;
}

.player-tracks button.active {
  color: var(--fg);
  font-weight: 400;
  background: var(--accent-soft);
  text-decoration: none;
}

.player-tracks button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.player .err {
  color: var(--danger);
  margin: 0;
  font-size: 0.85rem;
}

