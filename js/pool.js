/**
 * Round-robins across feeds, dedupes by URL, and keeps a rolling history so a
 * tile wall doesn't show the same clip twice within a session.
 */
export class Pool {
  constructor(historyLimit = 4000) {
    this.feeds = [];
    this.index = 0;
    this.seen = new Set();
    this.order = [];
    this.historyLimit = historyLimit;
    this.served = 0;
  }

  add(feed) {
    this.feeds.push(feed);
    return feed;
  }

  remove(id) {
    const i = this.feeds.findIndex((f) => f.id === id);
    if (i >= 0) this.feeds.splice(i, 1);
    if (this.index >= this.feeds.length) this.index = 0;
  }

  clear() {
    this.feeds = [];
    this.index = 0;
    this.seen.clear();
    this.order = [];
    this.served = 0;
  }

  resetHistory() {
    this.seen.clear();
    this.order = [];
  }

  get size() {
    return this.feeds.length;
  }

  get allExhausted() {
    return this.feeds.length > 0 && this.feeds.every((f) => f.exhausted);
  }

  markSeen(url) {
    if (this.seen.has(url)) return;
    this.seen.add(url);
    this.order.push(url);
    if (this.order.length > this.historyLimit) {
      const drop = this.order.splice(0, Math.floor(this.historyLimit / 2));
      for (const u of drop) this.seen.delete(u);
    }
  }

  /**
   * Pull the next unseen item. Returns null when every feed is empty right now.
   * Feeds that error are skipped; the error lives on the feed for the UI.
   */
  async next() {
    const n = this.feeds.length;
    if (!n) return null;

    for (let k = 0; k < n; k++) {
      const feed = this.feeds[(this.index + k) % n];
      try {
        await feed.ensure(2);
      } catch {
        continue;
      }
      if (!feed.buffer.length) continue;

      let item = null;
      while (feed.buffer.length) {
        const candidate = feed.buffer.shift();
        if (!candidate?.url) continue;
        if (this.seen.has(candidate.url)) continue;
        item = candidate;
        break;
      }

      if (item) {
        this.index = (this.index + k + 1) % n;
        this.markSeen(item.url);
        this.served += 1;
        return item;
      }
    }

    return null;
  }
}
