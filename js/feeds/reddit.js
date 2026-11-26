import { Feed } from './feed.js';
import { getJSON, decodeEntities } from '../util.js';
import { resolveRedgifsIds, slugOf, itemFromGif } from './redgifs.js';

const HOST = 'https://www.reddit.com';
const ARCHIVE = 'https://arctic-shift.photon-reddit.com/api/posts/search';
const BLOCK_KEY = 'wall:reddit:json-blocked';
const WINDOW = { hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 };

function jsonBlockedRecently() {
  try {
    const t = Number(localStorage.getItem(BLOCK_KEY) || 0);
    return t > 0 && Date.now() - t < 12 * 3600 * 1000;
  } catch {
    return false;
  }
}

function markJsonBlocked() {
  try {
    localStorage.setItem(BLOCK_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}

/**
 * Reddit source.
 *
 * Primary: reddit's own JSON listing — richest metadata (galleries, reddit
 * video, preview sizes) and live.
 * Fallback: the public Arctic Shift archive, which serves the same post schema
 * with open CORS. Reddit returns 403 to the JSON endpoint on plenty of
 * networks; the archive keeps the source useful there.
 */
export class RedditFeed extends Feed {
  constructor(id, config) {
    const cfg = { subs: '', sort: 'hot', time: 'day', ...config };
    super(id, `reddit · ${cfg.subs}`);
    this.cfg = cfg;
    this.cursor = null;
    this.rotor = 0;
    this.pageIndex = 0;
    this.jsonBlocked = jsonBlockedRecently();
  }

  subsList() {
    return this.cfg.subs.split(/[+,\s]+/).filter(Boolean);
  }

  async page() {
    const subs = this.subsList();
    if (!subs.length) return { items: [], cursor: null };

    if (!this.jsonBlocked) {
      try {
        return await this.jsonPage(subs.join('+'));
      } catch (e) {
        const msg = String(e?.message || e);
        if (/\b403\b/.test(msg) || /forbidden/i.test(msg)) {
          this.jsonBlocked = true;
          markJsonBlocked();
          this.cursor = null; // the archive uses an epoch cursor, not `after`
        } else {
          throw e;
        }
      }
    }

    return await this.archivePage(subs);
  }

  /* --------------------------------------------------------- live listing */

  async jsonPage(subs) {
    const qs = new URLSearchParams({ limit: '100', raw_json: '1', include_over_18: 'on' });
    if (this.cfg.sort === 'top' || this.cfg.sort === 'controversial') {
      qs.set('t', this.cfg.time || 'day');
    }
    if (this.cursor) qs.set('after', this.cursor);

    const json = await getJSON(`${HOST}/r/${subs}/${this.cfg.sort}.json?${qs}`);
    const children = json?.data?.children ?? [];

    const items = [];
    const redgifsSlugs = [];
    for (const child of children) {
      if (child?.data) items.push(...extractPost(child.data, redgifsSlugs));
    }
    if (redgifsSlugs.length) items.push(...(await resolveSlugs(redgifsSlugs)));

    this.pageIndex += 1;
    const next = json?.data?.after && this.pageIndex < 30 ? json.data.after : null;
    return { items, cursor: next };
  }

  /* ------------------------------------------------------------- archive */

  async archivePage(subs) {
    const sub = subs[this.rotor % subs.length];
    this.rotor += 1;

    // The archive only sorts by created_utc. For "top" we clamp to the chosen
    // time window instead, then page backwards inside it.
    const qs = new URLSearchParams({
      subreddit: sub,
      limit: '100',
      sort: 'desc',
      sort_type: 'created_utc',
    });

    if (this.cfg.sort === 'top' || this.cfg.sort === 'controversial') {
      const span = WINDOW[this.cfg.time];
      if (span) qs.set('after', String(Math.floor(Date.now() / 1000) - span));
    }

    if (this.cursor) qs.set('before', this.cursor);

    const json = await getJSON(`${ARCHIVE}?${qs}`);
    const posts = json?.data ?? [];
    if (!posts.length) return { items: [], cursor: null };

    const items = [];
    const redgifsSlugs = [];
    for (const d of posts) items.push(...extractPost(d, redgifsSlugs));
    if (redgifsSlugs.length) items.push(...(await resolveSlugs(redgifsSlugs)));

    const oldest = posts[posts.length - 1]?.created_utc;
    this.pageIndex += 1;

    const next =
      posts.length >= 100 && oldest && this.pageIndex < 250 ? String(oldest - 1) : null;

    return { items, cursor: next };
  }
}

async function resolveSlugs(slugs) {
  const resolved = await resolveRedgifsIds(slugs);
  const out = [];
  for (const slug of slugs) {
    const item = resolved.get(slug);
    if (item) out.push(item);
  }
  return out;
}

function base(d) {
  return {
    source: 'reddit',
    sub: d.subreddit,
    title: d.title || '',
    permalink: d.permalink ? `${HOST}${d.permalink}` : null,
    score: d.score,
  };
}

export function extractPost(d, redgifsSlugs = []) {
  if (!d || d.stickied || d.removed_by_category) return [];
  const b = base(d);
  const out = [];
  const push = (obj) => {
    if (obj && obj.url) out.push({ ...b, ...obj });
  };

  // --- galleries -------------------------------------------------------
  if (d.gallery_data?.items?.length && d.media_metadata) {
    for (const gi of d.gallery_data.items) {
      const m = d.media_metadata[gi.media_id];
      if (!m || (m.status && m.status !== 'valid')) continue;

      if (m.e === 'AnimatedImage' && m.s?.mp4) {
        push({ kind: 'video', url: decodeEntities(m.s.mp4) });
        continue;
      }
      if (m.e === 'AnimatedImage' && m.s?.gif) {
        push({ kind: 'image', url: decodeEntities(m.s.gif), width: m.s.x, height: m.s.y });
        continue;
      }
      if ((m.m || '').startsWith('image/')) {
        const ext = (m.m.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
        const url = m.s?.u ? decodeEntities(m.s.u) : `https://i.redd.it/${m.id}.${ext}`;
        push({ kind: 'image', url, width: m.s?.x, height: m.s?.y });
      }
    }
    if (out.length) return out;
  }

  // --- reddit-hosted video --------------------------------------------
  const rv =
    d.secure_media?.reddit_video ||
    d.media?.reddit_video ||
    d.preview?.reddit_video_preview;
  if (rv?.fallback_url) {
    push({
      kind: 'video',
      url: decodeEntities(rv.fallback_url),
      width: rv.width,
      height: rv.height,
      duration: rv.duration,
      muted: true, // v.redd.it fallback streams carry no audio track
    });
    if (out.length) return out;
  }

  // --- crossposts ------------------------------------------------------
  if (d.crosspost_parent_list?.length) {
    const inner = extractPost(d.crosspost_parent_list[0], redgifsSlugs);
    if (inner.length) return inner;
  }

  // --- plain links -----------------------------------------------------
  const url = decodeEntities(d.url_overridden_by_dest || d.url || '');

  const slug = slugOf(url);
  if (slug) {
    redgifsSlugs.push(slug);
    return out;
  }

  if (/\.(jpe?g|png|gif|webp|avif)(\?|#|$)/i.test(url)) {
    const p = d.preview?.images?.[0]?.source;
    // A few posts point at thumbnails rather than the full image; those look
    // like mud stretched across a tile, so drop anything tiny.
    if (p?.width && p.width < 320) return out;
    push({ kind: 'image', url, width: p?.width, height: p?.height });
  } else if (/\.(mp4|webm|m4v)(\?|#|$)/i.test(url)) {
    push({ kind: 'video', url });
  }

  return out;
}

export { itemFromGif };
