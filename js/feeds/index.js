import { RedditFeed } from './reddit.js';
import { TwitterFeed } from './twitter.js';
import { RedGifsFeed } from './redgifs.js';
import { DirectFeed } from './direct.js';
import { LocalFeed } from './local.js';

export function buildFeed(cfg, { handle } = {}) {
  switch (cfg.kind) {
    case 'reddit':
      return new RedditFeed(cfg.id, cfg.config);
    case 'twitter':
      return new TwitterFeed(cfg.id, cfg.config);
    case 'redgifs':
      return new RedGifsFeed(cfg.id, cfg.config);
    case 'direct':
      return new DirectFeed(cfg.id, cfg.config);
    case 'local':
      if (!handle) throw new Error('folder handle missing');
      return new LocalFeed(cfg.id, handle, cfg.name);
    default:
      throw new Error(`unknown source kind: ${cfg.kind}`);
  }
}
