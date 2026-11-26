import { getJSON } from '../util.js';
import { Feed } from './feed.js';

const API = 'https://api.redgifs.com';

let token = null;
let tokenAt = 0;

async function auth() {
  if (token && Date.now() - tokenAt < 1000 * 60 * 50) return token;
  const json = await getJSON(`${API}/v2/auth/temporary`);
  if (!json || !json.token) throw new Error('redgifs auth failed');
  token = json.token;
  tokenAt = Date.now();
  return token;
}

async function api(path, params) {
  const t = await auth();
  const qs = new URLSearchParams(params || {});
  const url = `${API}${path}?${qs}`;
  return getJSON(url, { headers: { Authorization: `Bearer ${t}` } });
}

export function slugOf(url = '') {
  const m = String(url).match(/redgifs\.com\/(?:watch|ifr|i)\/([A-Za-z0-9]+)/i);
  return m ? m[1] : null;
}

export function itemFromGif(gif) {
  if (!gif) return null;
  const url = gif.urls?.hd || gif.urls?.sd || gif.urls?.gif;
  if (!url) return null;
  return {
    kind: 'video',
    url,
    width: gif.width,
    height: gif.height,
    proxy: true,
    source: 'redgifs',
    title: gif.description || gif.tags?.join(' ') || '',
    permalink: `https://www.redgifs.com/watch/${gif.id}`,
    duration: gif.duration,
  };
}

/** Raw gif search — lets lightweight surfaces (the gate backdrop) reuse the
 *  auth token + proxy path without building a full feed. */
export async function searchGifs(params) {
  return api('/v2/gifs/search', params || {});
}

/** Resolve many redgifs ids in one shot. Returns Map<id, item>. */
export async function resolveRedgifsIds(ids) {
  const out = new Map();
  const list = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < list.length; i += 50) {
    const chunk = list.slice(i, i + 50);
    try {
      const json = await api('/v2/gifs', { ids: chunk.join(','), order: 'top' });
      for (const g of json.gifs || []) {
        const item = itemFromGif(g);
        if (item) out.set(g.id, item);
      }
    } catch {
      // a failed batch just means those posts are skipped
    }
  }
  return out;
}

export class RedGifsFeed extends Feed {
  constructor(id, config) {
    const cfg = { query: '', order: 'trending', count: 80, ...config };
    super(id, `redgifs · ${cfg.query || cfg.order}`);
    this.cfg = cfg;
    this.pageIndex = 1;
    this.usedQueryFallback = false;
  }

  /**
   * RedGifs ignores `search_text` entirely (it silently returns the generic
   * trending feed). Exact single-word searches belong on `tags`, which is
   * near-100% relevant. Multi-word searches have no tag to match, so they go
   * through the fuzzier `query` parameter.
   */
  async page() {
    const term = String(this.cfg.query || '').trim();
    const params = {
      order: this.cfg.order,
      count: String(this.cfg.count),
      page: String(this.pageIndex),
    };

    if (term) {
      if (/\s/.test(term)) params.query = term;
      else params.tags = term.toLowerCase();
    }

    let json = await api('/v2/gifs/search', params);
    let gifs = json.gifs || [];

    // A tag with no hits shouldn't dead-end the source.
    if (!gifs.length && term && params.tags && !this.usedQueryFallback) {
      this.usedQueryFallback = true;
      delete params.tags;
      params.query = term;
      json = await api('/v2/gifs/search', params);
      gifs = json.gifs || [];
    }

    if (!gifs.length) return { items: [], cursor: null };

    const items = gifs.map(itemFromGif).filter(Boolean);
    this.pageIndex += 1;

    // Stop paging after a reasonable depth; search results thin out fast.
    const next = this.pageIndex <= 12 ? String(this.pageIndex) : null;
    return { items, cursor: next };
  }
}
