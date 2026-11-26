import { el, jitter, srcOf } from './util.js';

class Cell {
  constructor(wall, node) {
    this.wall = wall;
    this.el = node;
    this.media = null;
    this.item = null;
    this.timer = null;
    this.guard = null;
    this.retry = null;
    this.deadline = 0;
    this.remaining = 0;
    this.busy = false;

    this.el.addEventListener('click', () => this.advance());
    this.el.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (this.item) this.wall.onExpand?.(this.item);
    });

    this.el.addEventListener('mouseenter', () => {
      if (!wall.settings.hoverSound) return;
      if (this.media?.tagName === 'VIDEO') {
        this.media.muted = false;
        this.media.volume = Math.max(0, Math.min(1, wall.settings.volume / 100));
      }
    });
    this.el.addEventListener('mouseleave', () => {
      if (this.media?.tagName === 'VIDEO') this.media.muted = true;
    });

    const expand = el('button', {
      class: 'cell-expand',
      title: 'open',
      onclick: (e) => {
        e.stopPropagation();
        if (this.item) wall.onExpand?.(this.item);
      },
    }, '⤢');
    this.el.append(expand);
  }

  get settings() {
    return this.wall.settings;
  }

  async advance() {
    if (this.busy) return;
    this.busy = true;
    let item = null;
    try {
      item = await this.wall.pool.next();
    } catch {
      item = null;
    } finally {
      this.busy = false;
    }
    if (!this.el.isConnected) return;

    if (!item) {
      this.showEmpty();
      return;
    }
    this.item = item;
    this.render(item);
  }

  showEmpty() {
    this.clearTimers();
    if (!this.media) {
      this.el.querySelector('.cell-empty')?.remove();
      this.el.append(
        el('div', { class: 'cell-empty' },
          this.wall.pool.size ? 'nothing queued\nrefilling…' : 'no sources\nopen the panel')
      );
    }
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.advance(), 2600);
  }

  render(item) {
    this.el.querySelector('.cell-empty')?.remove();
    this.clearTimers();
    clearTimeout(this.retry);

    const src = srcOf(item);
    if (!src) {
      this.advance();
      return;
    }

    let node;
    if (item.kind === 'video') {
      node = document.createElement('video');
      node.muted = true;
      node.defaultMuted = true;
      node.setAttribute('muted', '');
      node.setAttribute('playsinline', '');
      node.playsInline = true;
      node.preload = 'auto';
      node.loop = false;
      node.volume = Math.max(0, Math.min(1, this.settings.volume / 100));
      node.src = src;

      node.addEventListener('loadedmetadata', () => {
        const cap = this.videoCap();
        if (Number.isFinite(node.duration) && node.duration > cap + 2) {
          node.currentTime = Math.random() * Math.max(0, node.duration - cap);
        }
      });
      node.addEventListener('ended', () => this.advance());
      node.addEventListener('error', () => this.advance());
      node.play().catch(() => {
        /* autoplay blocked until interaction — the guard timer still advances */
      });
    } else {
      node = document.createElement('img');
      node.decoding = 'async';
      node.loading = 'eager';
      node.referrerPolicy = 'no-referrer';
      node.alt = item.title || '';
      node.src = src;
      node.addEventListener('error', () => this.advance());
    }

    node.className = 'media';
    node.style.opacity = '0';
    if (item.object) node.dataset.object = '1';

    this.el.append(node);
    const old = this.media;
    this.media = node;

    requestAnimationFrame(() => {
      if (node.isConnected) node.style.opacity = '1';
    });

    if (old) {
      old.style.opacity = '0';
      setTimeout(() => this.release(old), 560);
    }

    this.arm();
  }

  videoCap() {
    return Math.max(3, Number(this.settings.videoMax) || 45);
  }

  arm() {
    this.clearTimers();
    if (this.wall.paused) return;

    const isVideo = this.media?.tagName === 'VIDEO';
    if (isVideo) {
      const cap = this.videoCap();
      this.deadline = Date.now() + cap * 1000;
      this.guard = setTimeout(() => this.advance(), cap * 1000);
    } else {
      const ms = Math.max(1500, jitter(this.wall.intervalMs, 0.22));
      this.deadline = Date.now() + ms;
      this.timer = setTimeout(() => this.advance(), ms);
    }
  }

  clearTimers() {
    clearTimeout(this.timer);
    clearTimeout(this.guard);
    this.timer = null;
    this.guard = null;
  }

  pause() {
    if (this.timer || this.guard) {
      this.remaining = Math.max(600, this.deadline - Date.now());
    }
    this.clearTimers();
    clearTimeout(this.retry);
    if (this.media?.tagName === 'VIDEO') this.media.pause();
  }

  resume() {
    if (this.media?.tagName === 'VIDEO') {
      this.media.play().catch(() => {});
    }
    if (this.remaining > 0) {
      const ms = this.remaining;
      this.remaining = 0;
      this.deadline = Date.now() + ms;
      if (this.media?.tagName === 'VIDEO') {
        this.guard = setTimeout(() => this.advance(), ms);
      } else {
        this.timer = setTimeout(() => this.advance(), ms);
      }
    } else {
      this.arm();
    }
  }

  release(node) {
    if (!node) return;
    if (node.dataset.object) {
      try {
        URL.revokeObjectURL(node.src);
      } catch {
        /* already revoked */
      }
    }
    if (node.tagName === 'VIDEO') {
      node.pause();
      node.removeAttribute('src');
      node.load();
    }
    node.remove();
  }

  destroy() {
    this.clearTimers();
    clearTimeout(this.retry);
    if (this.media) this.release(this.media);
    this.media = null;
    this.el.remove();
  }
}

export class Wall {
  constructor(root, { pool, settings, onStatus, onExpand }) {
    this.root = root;
    this.pool = pool;
    this.settings = settings;
    this.onStatus = onStatus;
    this.onExpand = onExpand;
    this.cells = [];
    this.paused = false;
    this.started = false;
    this.sync();
  }

  /** Seconds per image, from the panel setting. */
  get intervalMs() {
    return Math.max(1.5, Number(this.settings.interval) || 14) * 1000;
  }

  sync() {
    this.root.style.setProperty('--cols', Math.max(1, this.settings.cols));
    this.root.style.setProperty('--rows', Math.max(1, this.settings.rows));
    this.root.style.setProperty('--fit', this.settings.fit === 'contain' ? 'contain' : 'cover');
    this.resize();
    this.onStatus?.();
  }

  resize() {
    const want = Math.max(1, Number(this.settings.cols) * Number(this.settings.rows));
    while (this.cells.length < want) {
      const node = el('div', { class: 'cell' });
      this.root.append(node);
      const cell = new Cell(this, node);
      this.cells.push(cell);
      if (this.started) cell.advance();
    }
    while (this.cells.length > want) {
      const cell = this.cells.pop();
      cell.destroy();
    }
    for (const cell of this.cells) {
      cell.el.classList.toggle('dimmed', !!this.settings.dim);
    }
    this.onStatus?.();
  }

  get count() {
    return this.cells.length;
  }

  start() {
    this.started = true;
    this.paused = false;
    for (const cell of this.cells) cell.advance();
    this.onStatus?.();
  }

  stop() {
    this.started = false;
    for (const cell of this.cells) cell.destroy();
    this.cells = [];
    this.onStatus?.();
  }

  pause() {
    if (!this.started) return;
    this.paused = true;
    for (const cell of this.cells) cell.pause();
    this.onStatus?.();
  }

  resume() {
    if (!this.started) return;
    this.paused = false;
    for (const cell of this.cells) cell.resume();
    this.onStatus?.();
  }

  togglePause() {
    if (!this.started) {
      this.start();
      return;
    }
    this.paused ? this.resume() : this.pause();
  }

  advanceAll() {
    if (!this.started) {
      this.start();
      return;
    }
    for (const cell of this.cells) cell.advance();
  }

  fillEmpty() {
    if (!this.started) return;
    for (const cell of this.cells) {
      if (!cell.media) cell.advance();
    }
  }

  rearm() {
    if (!this.started || this.paused) return;
    for (const cell of this.cells) cell.arm();
  }

  setVolume(v) {
    for (const cell of this.cells) {
      if (cell.media?.tagName === 'VIDEO') {
        cell.media.volume = Math.max(0, Math.min(1, v / 100));
      }
    }
  }
}
