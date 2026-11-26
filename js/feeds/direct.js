import { Feed } from './feed.js';
import { kindFromUrl } from '../util.js';
import { slugOf, resolveRedgifsIds } from './redgifs.js';

export class DirectFeed extends Feed {
  constructor(id, config) {
    const urls = (config?.urls || []).map((u) => String(u).trim()).filter(Boolean);
    super(id, `urls · ${urls.length}`);
    this.urls = urls;
    this.index = 0;
  }

  async page() {
    if (this.index >= this.urls.length) return { items: [], cursor: null };

    const slice = this.urls.slice(this.index, this.index + 50);
    this.index += slice.length;

    const items = [];
    const slugs = [];

    for (const raw of slice) {
      const slug = slugOf(raw);
      if (slug) {
        slugs.push(slug);
        continue;
      }
      const kind = kindFromUrl(raw) || (/(^|\/\/)(i\.)?imgur\.com\//i.test(raw) ? 'image' : null);
      if (!kind) continue;
      items.push({
        kind,
        url: raw,
        source: 'url',
        title: raw,
        proxy: /redgifs\.com|imgur\.com/i.test(raw),
      });
    }

    if (slugs.length) {
      const resolved = await resolveRedgifsIds(slugs);
      for (const slug of slugs) {
        const item = resolved.get(slug);
        if (item) items.push(item);
      }
    }

    const next = this.index < this.urls.length ? String(this.index) : null;
    return { items, cursor: next };
  }
}
