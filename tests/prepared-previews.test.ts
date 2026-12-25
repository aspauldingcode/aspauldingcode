import { describe, expect, it } from 'vitest';
import { musicServiceArtwork, musicServiceIcons } from '@/lib/musicServiceIcons';
import { getProject } from '@/content/projects';
import { authoredPreviewCard } from '@/lib/authoredPreviewCard';
import { portfolioPreviewLinks, projectPreviewLinks, uniquePreviewLinks } from '@/lib/preparedPreviews';
import { parseViewTarget, viewHref } from '@/lib/viewHref';
import { shouldInterceptViewClick, shouldInterceptWorkClick } from '@/lib/workRoute';

describe('prepared portfolio previews', () => {
  it('prepares both experience destinations exactly once and covers configured project links', () => {
    const links = uniquePreviewLinks(portfolioPreviewLinks());
    expect(links.filter(({ href }) => href === 'https://www.umt.edu/it/')).toHaveLength(1);
    expect(links).toEqual(expect.arrayContaining([
      expect.objectContaining({ href: 'https://www.ewu.edu/', section: 'Education' }),
      expect.objectContaining({ href: 'https://sunburstsensors.com/', section: 'Experience' }),
      expect.objectContaining({ href: 'https://github.com/Wawona/Ports', section: 'Selected work' }),
    ]));
    expect(links.some(({ href }) => href.includes('wawona.io'))).toBe(false);
  });

  it('keeps ModernOrange music services as direct external links, not speculative previews', () => {
    const project = getProject('modernorange-band')!;
    expect(project.links).toEqual([
      { label: 'Spotify', href: 'https://open.spotify.com/artist/1E32wLOibjqY9busMJu8qD', external: true, icon: 'spotify' },
      { label: 'Apple Music', href: 'https://music.apple.com/us/artist/modernorange/1653675874', external: true, icon: 'applemusic' },
      { label: 'TIDAL', href: 'https://tidal.com/artist/modernorange/53689256', external: true, icon: 'tidal' },
      { label: 'Deezer', href: 'https://www.deezer.com/artist/189665957', external: true, icon: 'deezer' },
      { label: 'Pandora', href: 'https://www.pandora.com/artist/modernorange/ARh6hK9pXmhZpKg', external: true, icon: 'pandora' },
      { label: 'Amazon Music', href: 'https://music.amazon.com/artists/B0BLV3PCSN/modernorange', external: true, icon: 'amazonmusic' },
      { label: 'YouTube', href: 'https://www.youtube.com/channel/UCYBV5McH1UKrvOOC4PciOwA', external: true, icon: 'youtube' },
      { label: 'iHeartRadio', href: 'https://www.iheart.com/artist/modernorange-39132965/', external: true, icon: 'iheartradio' },
    ]);
    expect(projectPreviewLinks(project)).toEqual([]);
    const prepared = uniquePreviewLinks(portfolioPreviewLinks());
    for (const link of project.links) {
      expect(prepared.some(({ href }) => href === link.href)).toBe(false);
      if (link.icon === 'amazonmusic' || link.icon === 'iheartradio') {
        expect(musicServiceArtwork[link.icon]).toMatch(/\.(svg|jpg)(\?.*)?$/);
      } else {
        expect(musicServiceIcons[link.icon!]).toMatch(/^M/);
      }
      const url = new URL(link.href);
      const click = { defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false,
        shiftKey: false, altKey: false, targetBlank: true, download: false, origin: url.origin,
        pageOrigin: 'https://www.aspauldingcode.com', pathname: url.pathname, href: link.href };
      for (const modifiers of [{}, { metaKey: true }, { ctrlKey: true }, { shiftKey: true },
        { altKey: true }, { button: 1 }]) {
        expect(shouldInterceptWorkClick({ ...click, ...modifiers })).toBe(false);
        expect(shouldInterceptViewClick({ ...click, ...modifiers })).toBe(false);
      }
    }
  });

  it('bundles local institution icons, without claiming other pages have the same metadata', () => {
    for (const [href, title] of [
      ['https://www.umt.edu/it/', 'University of Montana IT'],
      ['https://sunburstsensors.com/', 'Sunburst Sensors'],
      ['https://www.ewu.edu/', 'Eastern Washington University'],
    ]) {
      const card = authoredPreviewCard(parseViewTarget(href)!, 'Fallback');
      expect(card).toMatchObject({ displayName: title, url: href });
      expect(card.favicon).toMatch(/^data:image\/png;base64,/);
      expect(card.avatar).toBe(card.favicon);
    }
    const other = parseViewTarget('https://www.umt.edu/it/different/')!;
    expect(authoredPreviewCard(other, 'Different')).toMatchObject({
      displayName: 'Different', url: other.openHref, favicon: null, bio: null,
    });
  });

  it('does not mix routes and does not deduplicate distinct pages on the same domain', () => {
    const links = ['/work/wawona', 'https://example.com/one', 'https://example.com/two'].map(
      (href) => ({ href: viewHref(href), label: 'Link', section: 'Selected work' })
    );
    expect(uniquePreviewLinks([...links, links[1]]).map(({ href }) => href)).toEqual([
      'https://example.com/one', 'https://example.com/two',
    ]);
  });
});
