import { detectServer, hasServer, proxied, shuffle } from './util.js';
import { itemFromGif, searchGifs } from './feeds/redgifs.js';

const TAG = 'goon';
const SLOT_COUNT = 6;
const QUEUE_LOW = 4;
const RETRY_MS = 25000;

/**
 * The gate screen's live backdrop: a muted, self-rotating collage of the
 * current top RedGifs clips for #goon. Purely decorative — it never touches
 * settings or the user's feeds, and stands down the moment the user has a
 * source of their own.
 */
export function mountMenuBackdrop() {
  const host = document.getElementById('menu-bg');
  if (!host) return { setActive() {} };

  let active = false;
  let started = false;
  let run = 0;
  let slots = [];
  let queue = [];
  let seen = new Set();
  let page = 1;
  let fetching = null;
  let lastFetch = 0;
  let retryTimer = null;

  function clearRetry() {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  async function fetchQueue() {
    if (!active || fetching) return fetching;
    if (Date.now() - lastFetch < 4000) return null;

    fetching = (async () => {
      try {
        const json = await searchGifs({
          tags: TAG,
          order: 'top',
          count: '40',
          page: String(page),
        });
        const items = (json.gifs || []).map(itemFromGif).filter(Boolean);
        const fresh = [];
        for (const item of items) {
          if (seen.has(item.url)) continue;
          seen.add(item.url);
          fresh.push(item);
        }
        if (fresh.length) {
          queue.push(...shuffle(fresh));
          page = page >= 3 ? 1 : page + 1;
          if (page === 1) seen.clear();
          lastFetch = Date.now();
        } else if (page !== 1) {
          page = 1;
        }
        clearRetry();
      } catch {
        if (active && !retryTimer) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            fill();
          }, RETRY_MS);
        }
      } finally {
        fetching = null;
      }
    })();

    return fetching;
  }

  function arm(slot) {
    clearTimeout(slot.timer);
    if (!active || document.hidden) return;
    const secs = Math.min(25, Math.max(9, Number(slot.item?.duration) || 12));
    slot.timer = setTimeout(() => cycle(slot), secs * 1000 + Math.random() * 4000);
  }

  function cycle(slot) {
    if (!active || !slot.el.isConnected) return;
    const item = queue.shift();
    if (item) {
      load(slot, item);
      return;
    }
    // Queue ran dry — refill, then swap. If the fetch fails the current clip
    // just keeps looping; the retry timer will try again later.
    fetchQueue().then(() => {
      if (!active) return;
      const next = queue.shift();
      if (next) load(slot, next);
      else arm(slot);
    });
  }

  function load(slot, item) {
    if (!active) return;
    const prev = slot.video;
    const video = document.createElement('video');
    video.className = 'menu-media';
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.autoplay = true;
    video.preload = 'auto';
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('aria-hidden', 'true');
    video.src = proxied(item.url, 'media');

    const stuck = setTimeout(() => {
      video.remove();
      if (active) slot.timer = setTimeout(() => cycle(slot), 8000);
    }, 12000);

    video.addEventListener('loadeddata', () => {
      clearTimeout(stuck);
      if (!active) {
        video.remove();
        return;
      }
      slot.el.append(video);
      slot.video = video;
      slot.item = item;
      video.play().catch(() => {});
      requestAnimationFrame(() => video.classList.add('on'));
      if (prev && prev !== video) {
        prev.classList.remove('on');
        setTimeout(() => prev.remove(), 1000);
      }
      arm(slot);
    }, { once: true });

    video.addEventListener('error', () => {
      clearTimeout(stuck);
      video.remove();
      if (!active) return;
      // Don't burn the whole queue on a bad proxy/CDN streak — wait it out.
      slot.timer = setTimeout(() => cycle(slot), 10000);
    }, { once: true });

    if (queue.length < QUEUE_LOW) fetchQueue();
  }

  function build() {
    host.textContent = '';
    slots = [];
    for (let i = 0; i < SLOT_COUNT; i++) {
      const el = document.createElement('div');
      el.className = 'menu-slot';
      host.append(el);
      slots.push({ el, video: null, item: null, timer: null });
    }
  }

  async function fill() {
    if (!active) return;
    if (!queue.length) await fetchQueue();
    if (!active) return;
    for (const slot of slots) {
      if (!queue.length) break;
      load(slot, queue.shift());
    }
  }

  async function start() {
    if (started) return;
    const my = ++run;
    started = true;

    await detectServer();
    if (!active || my !== run) return;

    if (!hasServer()) {
      started = false;
      host.hidden = true;
      return;
    }

    host.hidden = false;
    build();
    fill();
  }

  function stop() {
    run += 1;
    started = false;
    clearRetry();
    for (const slot of slots) {
      clearTimeout(slot.timer);
      slot.timer = null;
      if (slot.video) {
        slot.video.pause();
        slot.video.removeAttribute('src');
        slot.video.load?.();
      }
    }
    slots = [];
    queue = [];
    seen = new Set();
    host.textContent = '';
    host.hidden = true;
  }

  function setActive(on) {
    if (on === active) return;
    active = on;
    if (on) start();
    else stop();
  }

  document.addEventListener('visibilitychange', () => {
    if (!active) return;
    if (document.hidden) {
      for (const slot of slots) {
        clearTimeout(slot.timer);
        slot.timer = null;
        slot.video?.pause();
      }
    } else {
      for (const slot of slots) {
        slot.video?.play().catch(() => {});
        if (slot.item) arm(slot);
      }
    }
  });

  // Muted autoplay is normally fine, but some browsers need a nudge after a
  // cold start. The first interaction is a safe moment to retry.
  const kick = () => {
    if (!active) return;
    for (const slot of slots) slot.video?.play().catch(() => {});
  };
  window.addEventListener('pointerdown', kick, { passive: true });
  window.addEventListener('touchstart', kick, { passive: true });

  return { setActive };
}
