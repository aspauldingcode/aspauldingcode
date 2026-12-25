/** Build-time inventory of the links the portfolio deliberately opens in /view. */
import { projects, type ProjectMeta } from '@/content/projects';
import { homeModel } from '@/lib/homeData';
import { viewHref, viewQueryFromHref } from '@/lib/viewHref';

export type PreviewLink = { href: string; label: string; section: string; description?: string };

export function projectPreviewLinks(project: Pick<ProjectMeta, 'links' | 'title' | 'blurb'>): PreviewLink[] {
  return project.links.filter((link) => link.external !== true).map((link) => ({
    href: viewHref(link.href),
    label: link.label === 'GitHub' ? project.title : link.label,
    description: link.label === 'GitHub' ? project.blurb : undefined,
    section: 'Selected work',
  }));
}

export function portfolioPreviewLinks(home = homeModel()): PreviewLink[] {
  return [
    ...home.education.flatMap((row) => row.href
      ? [{ href: row.href, label: row.institution, section: 'Education' }] : []),
    ...home.experience.flatMap((row) => row.href
      ? [{ href: row.href, label: row.organization, section: 'Experience' }] : []),
    ...home.alsoLinks.flatMap((row) => row.href
      ? [{ href: row.href, label: row.label, section: 'Selected work' }] : []),
    ...projects.flatMap(projectPreviewLinks),
  ];
}

export function uniquePreviewLinks(links: PreviewLink[]): PreviewLink[] {
  const seen = new Set<string>();
  return links.flatMap(({ href, ...link }) => {
    const raw = viewQueryFromHref(href);
    const target = raw && new URL(raw).href;
    if (!target || seen.has(target)) return [];
    seen.add(target);
    return [{ href: target, ...link }];
  });
}
