import { findPreviewTemplate, loadPreviewFrame, previewPaneIcon } from '@/lib/preparedPreviewPane';
import { setPreviewTabIcon } from '@/lib/previewTabIcon';
import { parseViewTarget } from '@/lib/viewHref';

const target = parseViewTarget(new URLSearchParams(location.search).get('u'));
const mount = document.querySelector<HTMLElement>('[data-direct-preview]');
const template = target && findPreviewTemplate(target.openHref);
if (template && mount) {
  mount.append(template.content.cloneNode(true));
  document.querySelector<HTMLElement>('[data-direct-preview-fallback]')?.setAttribute('hidden', '');
  document.title = template.dataset.previewTitle || document.title;
  setPreviewTabIcon(previewPaneIcon(mount));
  requestAnimationFrame(() => {
    if (document.querySelector('[data-direct-preview]') === mount && !mount.closest('[hidden]')) {
      loadPreviewFrame(mount);
    }
  });
}
