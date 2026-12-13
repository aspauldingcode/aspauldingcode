/** Local snapshots for public destinations, with a usable card for every configured link. */
// Bundled icons are from the exact sites' link rel declarations (UM's high-res touch icon).
import umtIcon from '@/assets/umt-favicon.png?inline';
import sunburstIcon from '@/assets/sunburst-favicon.png?inline';
import { knownEwuCard, type ProfileCard } from '@/lib/profileCardView';
import type { ViewTarget } from '@/lib/viewHref';

export function authoredPreviewCard(target: ViewTarget, label: string, description?: string): ProfileCard {
  const ewu = knownEwuCard(target.openHref);
  if (ewu) return ewu;
  const url = new URL(target.openHref);
  const network = url.hostname.replace(/^www\./, '');
  const exact = !url.port && !url.username && !url.password && !url.search && !url.hash;
  const montana = exact && network === 'umt.edu' && /^\/it\/?$/.test(url.pathname);
  const sunburst = exact && network === 'sunburstsensors.com' && url.pathname === '/';
  const favicon = montana ? umtIcon : sunburst ? sunburstIcon : null;
  return {
    network,
    displayName: montana ? 'University of Montana IT' : sunburst ? 'Sunburst Sensors' : label,
    bio: montana
      ? 'Technology services and support for the University of Montana.'
      : sunburst
        ? 'Makes instruments that measure pH and carbon dioxide in oceans and freshwater.'
        : description || null,
    url: target.openHref,
    avatar: favicon,
    favicon,
    username: null,
    status: null,
    stats: { followers: null, following: null, posts: null },
    labels: { followers: 'Followers', following: 'Following', posts: 'Posts' },
    extras: [],
    papers: [],
    pins: [],
  };
}
