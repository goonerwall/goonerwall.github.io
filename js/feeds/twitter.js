import { Feed } from './feed.js';
import { getJSON } from '../util.js';

/** Extract a numeric tweet id from an x.com / twitter.com URL. */
export function tweetId(input) {
  const s = String(input || '').trim();
  const m = s.match(/(?:status|statuses)\/(\d{5,25})/);
  if (m) return m[1];
  if (/^\d{5,25}$/.test(s)) return s;
  return null;
}

/** The syndication endpoint wants a token derived from the id. */
function tokenFor(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
}

function bestVideo(videoInfo) {
  const variants = (videoInfo?.variants || []).filter(
    (v) => v.content_type === 'video/mp4' && v.url
  );
  if (!variants.length) return null;
  variants.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
  return variants[0].url;
}

/**
 * Public tweet resolver. Uses X's syndication CDN — no login, no API key.
 * Returns image/video items for a single post. Throws if unavailable.
 */
export async function resolveTweet(id) {
  const url = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${tokenFor(id)}`;
  const data = await getJSON(url);
  if (!data) return [];

  const out = [];
  const base = {
    source: 'x',
    title: (data.text || '').slice(0, 160),
    permalink: `https://x.com/i/status/${id}`,
    author: data.user?.screen_name ? `@${data.user.screen_name}` : null,
  };

  const media = data.mediaDetails || data.media || [];
  for (const m of media) {
    if (m.type === 'photo' && m.media_url_https) {
      out.push({ ...base, kind: 'image', url: `${m.media_url_https}?name=orig`, width: m.sizes?.large?.w, height: m.sizes?.large?.h });
      continue;
    }
    if (m.type === 'video' || m.type === 'animated_gif') {
      const url = bestVideo(m.video_info);
      if (url) out.push({ ...base, kind: 'video', url, duration: m.video_info?.duration_millis ? m.video_info.duration_millis / 1000 : undefined });
    }
  }

  // Older payload shape: photos array.
  if (!out.length && Array.isArray(data.photos)) {
    for (const p of data.photos) {
      if (p.url) out.push({ ...base, kind: 'image', url: `${p.url}?name=orig` });
    }
  }

  return out;
}

export class TwitterFeed extends Feed {
  constructor(id, config) {
    const urls = (config?.urls || []).filter((u) => tweetId(u));
    super(id, `x · ${urls.length} post${urls.length === 1 ? '' : 's'}`);
    this.urls = urls;
    this.index = 0;
    this.batch = 12;
  }

  async page() {
    if (this.index >= this.urls.length) return { items: [], cursor: null };

    const slice = this.urls.slice(this.index, this.index + this.batch);
    this.index += slice.length;

    const items = [];
    const failures = [];

    for (const url of slice) {
      const id = tweetId(url);
      if (!id) continue;
      try {
        const found = await resolveTweet(id);
        if (!found.length) failures.push(`${id}: no media`);
        items.push(...found);
      } catch (e) {
        failures.push(`${id}: ${e.message || e}`);
      }
    }

    if (!items.length && failures.length) {
      throw new Error(failures[0]);
    }

    const next = this.index < this.urls.length ? String(this.index) : null;
    return { items, cursor: next };
  }
}
