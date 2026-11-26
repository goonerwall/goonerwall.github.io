import { Feed } from './feed.js';
import { shuffle, kindFromUrl } from '../util.js';

const MAX_FILES = 6000;
const MAX_DEPTH = 8;

async function walk(dir, depth, out) {
  if (depth > MAX_DEPTH || out.length >= MAX_FILES) return;
  for await (const entry of dir.values()) {
    if (out.length >= MAX_FILES) return;
    if (entry.kind === 'directory') {
      await walk(entry, depth + 1, out);
    } else if (entry.kind === 'file') {
      const kind = kindFromUrl(entry.name);
      if (kind) out.push({ handle: entry, kind, name: entry.name });
    }
  }
}

export class LocalFeed extends Feed {
  constructor(id, handle, name) {
    super(id, `folder · ${name || handle?.name || 'local'}`);
    this.handle = handle;
    this.files = null;
    this.index = 0;
    this.batch = 36;
  }

  async scan() {
    if (this.files) return this.files;
    if (!this.handle) throw new Error('folder not available');
    const files = [];
    await walk(this.handle, 0, files);
    this.files = shuffle(files);
    return this.files;
  }

  async page() {
    const files = await this.scan();
    if (this.index >= files.length) return { items: [], cursor: null };

    const slice = files.slice(this.index, this.index + this.batch);
    this.index += slice.length;

    const items = [];
    for (const f of slice) {
      try {
        const file = await f.handle.getFile();
        items.push({
          kind: f.kind,
          url: URL.createObjectURL(file),
          object: true,
          source: 'local',
          title: f.name,
        });
      } catch {
        // unreadable file — skip
      }
    }

    const next = this.index < files.length ? String(this.index) : null;
    return { items, cursor: next };
  }
}
