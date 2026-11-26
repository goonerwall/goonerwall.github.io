# wall

Tiled slideshow for reddit, x, redgifs, direct links and local folders. Pick how
many cells fill the screen, and each cell cycles its own media on its own timer.

Everything runs in the browser. No account, no upload, no backend beyond the
tiny local server that serves the files and unblocks cross-origin media.

## run

```
node server.mjs
```

or double-click `start.bat`. It opens <http://127.0.0.1:5173>.

Node 18+ required. No dependencies, no build step.

## sources

| source | what it does |
| --- | --- |
| **reddit** | Subreddits joined with `+` or commas. Pulls image posts, galleries, reddit video, crossposts and redgifs links. Tries reddit's JSON listing first; if that returns 403 on your network it falls back to the public Arctic Shift archive, which serves the same post schema with open CORS. |
| **x post** | Paste post URLs, one per line. Resolved through X's public syndication endpoint — no login, no API key. Photos and videos. |
| **redgifs** | Search term or trending firehose. Resolves to direct mp4s through the local proxy. |
| **url** | Any direct image/video URL, one per line. Redgifs watch links are resolved. |
| **folder** | Local directory via the File System Access API. Recursive, shuffled. The handle is stored and re-authorised with one click after a refresh. |

X and RedGifs set restrictive CORS headers, so they only work through
`server.mjs` (which proxies them). Reddit and direct image hosts normally work
either way.

## share it

### on your phone

1. Phone on the same Wi-Fi as the PC.
2. Run `share.bat` (or `set HOST=0.0.0.0 && node server.mjs`).
3. The console prints a list, with the phone-usable address first:

```
  wall
    http://192.168.0.110:5173     Wi-Fi  ← phone
    http://10.5.0.2:5173          NordLynx
```

4. Open the Wi-Fi line on the phone. Add to home screen for a standalone window.

First run on a phone opens at 2×2 instead of the desktop grid; the panel has the
usual controls. `/health` tells the front end a local server is present, so the
X and RedGifs proxy routes keep working from a LAN address — not just localhost.

One thing plain HTTP on a LAN can't do:

- **folder source** — the File System Access API is desktop Chrome/Edge only.

If the phone hangs, allow Node through Windows Firewall for private networks.

The proxy only reaches allowlisted hosts and only issues GETs, but anyone who
can reach the port can use it. Trusted networks only.

### github

Put the code in a repo. Don't serve the site from GitHub Pages.

GitHub's Acceptable Use Policy prohibits content that "is sexually obscene". A
Pages site whose purpose is aggregating porn is a report away from being pulled,
and enforcement can reach the account rather than just the site. The repository
itself is code, not media, so keep it code-only: no downloaded images, no
screenshots of playback, no URLs of specific posts.

If you want a public URL, host it somewhere whose rules allow adult content, or
keep it on the LAN. The static shell also runs on Pages — reddit (archive
fallback), direct URLs and folders work; X and RedGifs will say they need the
local server.

```
git init
git add .
git commit -m "wall"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

## controls

| key | action |
| --- | --- |
| `space` | pause / resume |
| `s` | side panel |
| `f` | fullscreen |
| `h` | hide chrome |
| `r` | advance every tile |
| `←` `→` | interval −/+ 2s |

Click a tile to advance it. Double-click (or the ⤢ button) to open it full
screen with sound. Hover a video tile to hear it.

Panel: columns, rows, seconds per image, video cap, volume, fill/fit, dim-until-hover.
Presets go from 1×1 to 6×3.

## notes

- `v.redd.it` fallback streams are video-only; reddit serves audio separately.
  Those tiles are silent unless the post links a redgifs or direct mp4.
- Reddit's JSON endpoint returns `403` for some networks and clients. The
  archive fallback is slightly behind live (minutes) and sorts by recency, so
  "top" on the archive means "top of the selected window, most recent first".
- RedGifs ignores the old `search_text` parameter — it silently returns the
  generic trending feed. Single-word searches go through `tags` (exact,
  near-100% relevant); multi-word searches use `query`.
- Everything is client-side, so a static host works for reddit/direct links;
  X and RedGifs need the local server for the proxy routes.
- Nothing leaves the machine except the source requests themselves.
