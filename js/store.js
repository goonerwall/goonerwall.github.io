const KEY = 'wall:settings:v1';

export const DEFAULTS = {
  cols: 3,
  rows: 2,
  interval: 14,
  videoMax: 45,
  volume: 55,
  fit: 'cover',
  hoverSound: true,
  dim: false,
  sources: [],
  entered: false,
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      const first = { ...DEFAULTS, sources: [] };
      // A phone shouldn't open on eighteen simultaneous videos.
      const coarse =
        typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
      if (coarse) {
        first.cols = 2;
        first.rows = 2;
        first.interval = 12;
      }
      return first;
    }
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULTS,
      ...parsed,
      sources: Array.isArray(parsed.sources) ? parsed.sources.filter((s) => s && s.id && s.kind) : [],
    };
  } catch {
    return { ...DEFAULTS, sources: [] };
  }
}

let timer = null;
export function saveSettings(settings) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* quota or private mode — wall still runs */
    }
  }, 160);
}
