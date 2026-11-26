import { $, $$, el, uid, errText, srcOf, detectServer, hasServer } from './util.js';
import { loadSettings, saveSettings } from './store.js';
import { putHandle, getHandle, delHandle } from './idb.js';
import { Pool } from './pool.js';
import { Wall } from './wall.js';
import { buildFeed } from './feeds/index.js';
import { openModal, toast } from './ui.js';
import { mountMenuBackdrop } from './menubg.js';

const settings = loadSettings();
const pool = new Pool();
const sources = [];
let wall = null;
let menuBackdrop = null;

const emptyEl = $('#empty');
const panel = $('#panel');
const scrim = $('#scrim');
const modalHost = $('#modal-host');

/* ------------------------------------------------------------------ wall */

wall = new Wall($('#wall'), {
  pool,
  settings,
  onStatus: renderStatus,
  onExpand: openLightbox,
});

/* --------------------------------------------------------------- sources */

const FORMS = {
  reddit: () => ({
    title: 'add reddit',
    hint: 'one or more subreddits, joined with + or commas. nsfw listings are requested. reddit serves the json listing for any public sub.',
    submit: 'add',
    fields: [
      { name: 'subs', label: 'subreddits', type: 'text', placeholder: 'subreddit_one+subreddit_two' },
      {
        name: 'sort', label: 'sort', type: 'select', value: 'hot',
        options: ['hot', 'new', 'top', 'rising', 'controversial'],
      },
      {
        name: 'time', label: 'range for top / controversial', type: 'select', value: 'week',
        options: ['hour', 'day', 'week', 'month', 'year', 'all'],
      },
    ],
    validate: (v) => (v.subs.trim() ? null : 'give at least one subreddit'),
    name: (v) => `reddit · ${v.subs.replace(/\s+/g, '').slice(0, 44)}`,
    normalize: (v) => ({ subs: v.subs.trim(), sort: v.sort, time: v.time }),
  }),

  twitter: () => ({
    title: 'add x posts',
    hint: 'paste post urls, one per line. works on public posts that still resolve through x’s syndication cdn — no login or api key. media from quote-posts is not followed.',
    submit: 'add',
    fields: [
      {
        name: 'urls', label: 'post urls', type: 'textarea',
        placeholder: 'https://x.com/user/status/1234567890\nhttps://twitter.com/user/status/0987654321',
      },
    ],
    validate: (v) => (v.urls.split('\n').some((l) => /status\/\d{5,25}/.test(l)) ? null : 'no valid post urls found'),
    name: (v) => `x · ${v.urls.split('\n').filter((l) => /status\/\d{5,25}/.test(l)).length} posts`,
    normalize: (v) => ({
      urls: v.urls.split('\n').map((s) => s.trim()).filter((s) => /status\/\d{5,25}/.test(s)),
    }),
  }),

  redgifs: () => ({
    title: 'add redgifs',
    hint: 'leave the query empty for the trending firehose, or type a tag / creator name.',
    submit: 'add',
    fields: [
      { name: 'query', label: 'search (optional)', type: 'text', placeholder: '' },
      {
        name: 'order', label: 'order', type: 'select', value: 'trending',
        options: ['trending', 'top', 'latest'],
      },
    ],
    name: (v) => `redgifs · ${v.query.trim() || v.order}`,
    normalize: (v) => ({ query: v.query.trim(), order: v.order, count: 80 }),
  }),

  direct: () => ({
    title: 'add urls',
    hint: 'direct image or video links, one per line. redgifs watch links are resolved automatically.',
    submit: 'add',
    fields: [
      { name: 'urls', label: 'urls', type: 'textarea', placeholder: 'https://i.redd.it/....jpg\nhttps://cdn.example/....mp4' },
    ],
    validate: (v) => (v.urls.trim() ? null : 'paste at least one url'),
    name: (v) => `urls · ${v.urls.split('\n').filter((l) => l.trim()).length}`,
    normalize: (v) => ({ urls: v.urls.split('\n').map((s) => s.trim()).filter(Boolean) }),
  }),
};

async function addSource(kind) {
  if (kind === 'local') return addLocalSource();

  if (!hasServer() && (kind === 'twitter' || kind === 'redgifs')) {
    toast('x and redgifs need the local server — run start.bat or node server.mjs', 6000);
    return;
  }

  const spec = FORMS[kind]?.();
  if (!spec) return;

  const values = await openModal(spec);
  if (!values) return;

  const cfg = {
    id: uid(),
    kind,
    name: spec.name(values),
    config: spec.normalize(values),
  };

  try {
    attach(cfg);
    syncSources();
    renderEmpty();
    if (!wall.started) wall.start();
    toast(`added ${cfg.name}`);
    closePanel();
  } catch (e) {
    toast(errText(e));
  }
}

function attach(cfg, handle) {
  const feed = buildFeed(cfg, { handle });
  pool.add(feed);
  const record = { cfg, feed, handle, locked: false };
  sources.push(record);
  renderChips();
  renderEmpty();
  renderStatus();
  return record;
}

async function addLocalSource() {
  if (!window.showDirectoryPicker) {
    toast('this browser has no folder picker — try chrome, edge or brave');
    return;
  }
  let handle;
  try {
    handle = await window.showDirectoryPicker({ id: 'wall-media', mode: 'read' });
  } catch {
    return; // cancelled
  }

  const cfg = { id: uid(), kind: 'local', name: `folder · ${handle.name}`, config: {} };
  try {
    await putHandle(cfg.id, handle);
  } catch {
    /* private mode — folder still works this session */
  }
  attach(cfg, handle);
  syncSources();
  if (!wall.started) wall.start();
  renderEmpty();
  closePanel();
  toast(`added ${cfg.name}`);
}

async function authorizeLocal(rec) {
  try {
    const perm = await rec.handle.requestPermission({ mode: 'read' });
    if (perm !== 'granted') {
      toast('folder permission denied');
      return;
    }
    rec.locked = false;
    rec.feed = buildFeed(rec.cfg, { handle: rec.handle });
    pool.add(rec.feed);
    syncSources();
    renderChips();
    if (!wall.started) wall.start();
    wall.fillEmpty();
  } catch (e) {
    toast(errText(e));
  }
}

async function removeSource(rec) {
  pool.remove(rec.cfg.id);
  const i = sources.indexOf(rec);
  if (i >= 0) sources.splice(i, 1);
  if (rec.cfg.kind === 'local') {
    try {
      await delHandle(rec.cfg.id);
    } catch {
      /* ignore */
    }
  }
  syncSources();
  renderChips();
  renderEmpty();
  renderStatus();
}

function syncSources() {
  settings.sources = sources.map((r) => r.cfg);
  saveSettings(settings);
}

function prettyError(msg) {
  if (!msg) return '';
  if (/\b429\b/.test(msg)) return 'rate limited · cooling down';
  if (/\b403\b/.test(msg)) return 'blocked (403)';
  if (/Failed to fetch|NetworkError|load failed/i.test(msg)) return 'network blocked';
  return msg.slice(0, 58);
}

function renderChips() {
  const host = $('#source-list');
  host.innerHTML = '';

  if (!sources.length) {
    host.append(el('div', { class: 'empty-note' }, 'nothing yet — pick a source below.'));
    return;
  }

  for (const rec of sources) {
    const chip = el('div', { class: 'chip' });
    if (rec.locked) chip.classList.add('locked');

    const body = el('div', { class: 'chip-body' },
      el('span', { class: 'chip-name' }, rec.cfg.name || rec.cfg.kind),
      el('span', { class: 'chip-meta' }, rec.locked ? 'click to authorize folder' : 'loading…')
    );

    chip.append(el('span', { class: 'chip-dot' }), body);

    if (!rec.locked) {
      const retry = el('button', { class: 'chip-x', type: 'button', title: 'restart this source' }, '↻');
      retry.addEventListener('click', (e) => {
        e.stopPropagation();
        rec.feed?.reset();
        rec.feed?.ensure(4).catch(() => {});
        wall.fillEmpty();
        toast(`${rec.cfg.name}: refreshed`);
      });
      chip.append(retry);
    }

    const x = el('button', { class: 'chip-x', type: 'button', title: 'remove' }, '✕');
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      removeSource(rec);
    });
    chip.append(x);

    if (rec.locked) {
      chip.addEventListener('click', () => authorizeLocal(rec));
    }

    rec.chipEl = chip;
    rec.metaEl = body.querySelector('.chip-meta');
    host.append(chip);
  }
}

async function restoreSources() {
  for (const cfg of settings.sources) {
    if (cfg.kind === 'local') {
      let handle = null;
      try {
        handle = await getHandle(cfg.id);
      } catch {
        handle = null;
      }
      if (!handle) continue;

      let perm = 'prompt';
      try {
        perm = await handle.queryPermission({ mode: 'read' });
      } catch {
        perm = 'prompt';
      }

      if (perm === 'granted') {
        try {
          attach(cfg, handle);
        } catch (e) {
          toast(`${cfg.name}: ${errText(e)}`);
        }
      } else {
        const rec = { cfg, feed: null, handle, locked: true };
        sources.push(rec);
        renderChips();
      }
      continue;
    }

    try {
      attach(cfg);
    } catch (e) {
      toast(`${cfg.name}: ${errText(e)}`);
    }
  }
}

/* ----------------------------------------------------------------- panel */

function openPanel() {
  panel.classList.add('open');
  scrim.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');
  document.body.classList.remove('idle');
}

function closePanel() {
  panel.classList.remove('open');
  scrim.classList.remove('open');
  panel.setAttribute('aria-hidden', 'true');
}

function bindRange(selector, key, format, onChange) {
  const input = $(selector);
  const out = $(`${selector}-v`);
  if (!input || !out) return;

  settings[key] = Number(settings[key]);
  input.value = settings[key];
  out.textContent = format(settings[key]);

  input.addEventListener('input', () => {
    settings[key] = Number(input.value);
    out.textContent = format(settings[key]);
    saveSettings(settings);
    onChange?.(settings[key]);
  });
}

function setPreset(cols, rows) {
  settings.cols = cols;
  settings.rows = rows;
  $('#cols').value = cols;
  $('#rows').value = rows;
  $('#cols-v').textContent = cols;
  $('#rows-v').textContent = rows;
  markPresets();
  wall.sync();
  saveSettings(settings);
}

function markPresets() {
  for (const btn of $$('#presets button')) {
    const on = Number(btn.dataset.cols) === Number(settings.cols) && Number(btn.dataset.rows) === Number(settings.rows);
    btn.classList.toggle('on', on);
  }
}

function buildPresets() {
  const host = $('#presets');
  const presets = [[1, 1], [2, 2], [2, 3], [3, 3], [4, 3], [4, 4], [5, 4], [6, 3]];
  for (const [cols, rows] of presets) {
    const btn = el('button', { type: 'button' }, `${cols}×${rows}`);
    btn.dataset.cols = cols;
    btn.dataset.rows = rows;
    btn.addEventListener('click', () => setPreset(cols, rows));
    host.append(btn);
  }
  markPresets();
}

function wireControls() {
  buildPresets();

  bindRange('#cols', 'cols', (v) => v, () => {
    markPresets();
    wall.sync();
  });
  bindRange('#rows', 'rows', (v) => v, () => {
    markPresets();
    wall.sync();
  });
  bindRange('#interval', 'interval', (v) => `${v}s`, () => wall.rearm());
  bindRange('#vmax', 'videoMax', (v) => `${v}s`, () => wall.rearm());
  bindRange('#volume', 'volume', (v) => `${v}`, (v) => wall.setVolume(v));

  for (const btn of $$('#fit button')) {
    btn.classList.toggle('on', btn.dataset.fit === settings.fit);
    btn.addEventListener('click', () => {
      settings.fit = btn.dataset.fit;
      for (const b of $$('#fit button')) b.classList.toggle('on', b === btn);
      wall.sync();
      saveSettings(settings);
    });
  }

  const hover = $('#hover-sound');
  hover.checked = !!settings.hoverSound;
  hover.addEventListener('change', () => {
    settings.hoverSound = hover.checked;
    saveSettings(settings);
  });

  const dim = $('#dim');
  dim.checked = !!settings.dim;
  dim.addEventListener('change', () => {
    settings.dim = dim.checked;
    for (const cell of wall.cells) cell.el.classList.toggle('dimmed', settings.dim);
    saveSettings(settings);
  });

  for (const btn of $$('[data-add]')) {
    btn.addEventListener('click', () => addSource(btn.dataset.add));
  }

  $('#open-panel').addEventListener('click', openPanel);
  $('#panel-close').addEventListener('click', closePanel);
  scrim.addEventListener('click', closePanel);

  $('#empty-add').addEventListener('click', openPanel);
  $('#gate-enter').addEventListener('click', () => {
    settings.entered = true;
    saveSettings(settings);
    renderEmpty();
    poke();
  });

  $('#toggle-play').addEventListener('click', () => {
    wall.togglePause();
    renderStatus();
  });
  $('#next-all').addEventListener('click', () => wall.advanceAll());

  $('#clear-sources').addEventListener('click', async () => {
    for (const rec of [...sources]) await removeSource(rec);
    wall.advanceAll();
    toast('sources cleared');
  });

  $('#reset-seen').addEventListener('click', () => {
    pool.resetHistory();
    toast('history reset');
  });

  $('#lb-close').addEventListener('click', closeLightbox);
  $('#lightbox').addEventListener('click', (e) => {
    if (e.target === $('#lightbox') || e.target === $('#lb-media')) closeLightbox();
  });
}

/* ---------------------------------------------------------------- status */

function renderStatus() {
  if (!wall) return;
  $('#st-tiles').textContent = `${wall.count} tile${wall.count === 1 ? '' : 's'}`;
  $('#st-sources').textContent = pool.size
    ? `${pool.size} source${pool.size === 1 ? '' : 's'}`
    : 'no sources';
  $('#st-seen').textContent = `${pool.served} seen`;
  $('#st-paused').hidden = !wall.paused;
  $('#toggle-play').textContent = wall.started ? (wall.paused ? 'resume' : 'pause') : 'start';
}

function renderEmpty() {
  const show = pool.size === 0 || !settings.entered;
  emptyEl.classList.toggle('gone', !show);
  $('#gate').hidden = !!settings.entered;
  $('#empty-actions').hidden = !settings.entered;
  // The goon backdrop is the default menu; it yields to the user's own tags.
  menuBackdrop?.setActive(sources.length === 0 && !settings.sources.length);
}

setInterval(() => {
  for (const rec of sources) {
    if (!rec.feed || !rec.metaEl) continue;
    const f = rec.feed;
    const bits = [`${f.count} queued`];
    if (f.error) bits.push(prettyError(f.error));
    else if (f.failures > 0 && Date.now() < f.cooldownUntil) bits.push('cooling down');
    else if (f.done) bits.push('feed end');
    rec.metaEl.textContent = bits.join(' · ');
    rec.chipEl?.classList.toggle('err', !!f.error);
  }
  renderStatus();
}, 1500);

/* -------------------------------------------------------------- lightbox */

let lbWasPaused = false;

function openLightbox(item) {
  if (!item) return;
  lbWasPaused = !!wall.paused;
  const lb = $('#lightbox');
  const host = $('#lb-media');
  host.innerHTML = '';

  const src = srcOf(item);
  let node;
  if (item.kind === 'video') {
    node = document.createElement('video');
    node.controls = true;
    node.autoplay = true;
    node.loop = true;
    node.playsInline = true;
    node.volume = Math.max(0, Math.min(1, settings.volume / 100));
    node.src = src;
    node.play().catch(() => {});
  } else {
    node = document.createElement('img');
    node.referrerPolicy = 'no-referrer';
    node.src = src;
  }
  host.append(node);

  $('#lb-title').textContent = item.title || item.author || item.source || '';
  const link = $('#lb-link');
  if (item.permalink) {
    link.href = item.permalink;
    link.hidden = false;
  } else {
    link.hidden = true;
  }
  lb.hidden = false;
  wall.pause();
}

function closeLightbox() {
  const lb = $('#lightbox');
  if (lb.hidden) return;
  lb.hidden = true;
  $('#lb-media').innerHTML = '';
  if (wall.started && wall.paused && !lbWasPaused) wall.resume();
  lbWasPaused = false;
}

/* --------------------------------------------------------------- chrome  */

let idleTimer = null;

function poke() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    const busy =
      panel.classList.contains('open') ||
      modalHost.classList.contains('open') ||
      !$('#lightbox').hidden;
    if (busy) return;
    document.body.classList.add('idle');
  }, 3500);
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
}

/* ------------------------------------------------------------------ keys */

document.addEventListener('keydown', (e) => {
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  const key = e.key.toLowerCase();

  if (e.code === 'Space') {
    e.preventDefault();
    wall.togglePause();
    renderStatus();
    return;
  }

  switch (key) {
    case 's':
      panel.classList.contains('open') ? closePanel() : openPanel();
      break;
    case 'f':
      toggleFullscreen();
      break;
    case 'h':
      document.body.classList.add('idle');
      break;
    case 'r':
      wall.advanceAll();
      break;
    case 'escape':
      closePanel();
      closeLightbox();
      break;
    case 'arrowright':
      settings.interval = Math.min(120, Number(settings.interval) + 2);
      $('#interval').value = settings.interval;
      $('#interval-v').textContent = `${settings.interval}s`;
      wall.rearm();
      saveSettings(settings);
      break;
    case 'arrowleft':
      settings.interval = Math.max(2, Number(settings.interval) - 2);
      $('#interval').value = settings.interval;
      $('#interval-v').textContent = `${settings.interval}s`;
      wall.rearm();
      saveSettings(settings);
      break;
    default:
      break;
  }
});

document.addEventListener('mousemove', poke);
document.addEventListener('touchstart', poke, { passive: true });

/* ------------------------------------------------------------------ boot */

wireControls();
renderEmpty();
renderChips();
renderStatus();
poke();

(async () => {
  await detectServer();
  $('#hosted-note').hidden = hasServer();

  await restoreSources();

  menuBackdrop = mountMenuBackdrop();
  renderEmpty();
  renderChips();
  if (pool.size) wall.start();
  renderStatus();
})();
