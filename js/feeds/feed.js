/**
 * A Feed is a paged, buffered media source. Subclasses implement `page()`,
 * which returns `{ items, cursor }`. `cursor === null` means the feed is done.
 */
export class Feed {
  constructor(id, label) {
    this.id = id;
    this.label = label;
    this.buffer = [];
    this.cursor = null;
    this.done = false;
    this.loading = null;
    this.error = null;
    this.count = 0;
    this.failures = 0;
    this.cooldownUntil = 0;
  }

  get exhausted() {
    return this.done && this.buffer.length === 0;
  }

  /** Subclass hook. */
  async page() {
    throw new Error('page() not implemented');
  }

  reset() {
    this.buffer = [];
    this.cursor = null;
    this.done = false;
    this.error = null;
    this.failures = 0;
    this.cooldownUntil = 0;
  }

  async ensure(n = 1) {
    if (this.buffer.length >= n) return true;
    if (this.done) return this.buffer.length > 0;
    if (Date.now() < this.cooldownUntil) return this.buffer.length > 0;
    if (!this.loading) {
      this.loading = this._pump(n).finally(() => {
        this.loading = null;
      });
    }
    await this.loading;
    return this.buffer.length > 0;
  }

  async _pump(n) {
    try {
      while (this.buffer.length < n && !this.done) {
        const { items, cursor } = await this.page();
        if (!items || items.length === 0) {
          this.done = true;
          break;
        }
        this.buffer.push(...items);
        this.count += items.length;
        if (cursor == null || cursor === this.cursor) {
          this.done = true;
        } else {
          this.cursor = cursor;
        }
      }
      this.error = null;
      this.failures = 0;
    } catch (e) {
      this.error = e && (e.message || String(e));
      this.failures += 1;

      // Back off instead of hammering a rate-limited source. The wall keeps
      // showing whatever is already on screen while the feed cools down.
      const wait = Math.min(20_000 * 2 ** (this.failures - 1), 5 * 60_000);
      this.cooldownUntil = Date.now() + wait;
      if (this.failures >= 8) this.done = true;

      throw e;
    }
  }

  take() {
    return this.buffer.shift() ?? null;
  }
}
