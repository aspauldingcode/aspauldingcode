import type { MusicServiceIcon } from '@/lib/musicServiceIcons';

export type ProjectLink = { label: string; href: string; external?: boolean; icon?: MusicServiceIcon };

export type MusicTrack = {
  id: string;
  title: string;
  starred?: boolean;
  coverSlot?: 0 | 1 | 2 | 3;
};

export type ProjectMeta = {
  slug: string;
  title: string;
  blurb: string;
  years: string;
  images: string[];
  /** Parallel to `images` — descriptive alt text for SEO / a11y. */
  imageAlts?: string[];
  links: ProjectLink[];
  order: number;
  music?: boolean;
  tracks?: MusicTrack[];
};

export type Project = ProjectMeta & {
  bodyHtml: string;
};
