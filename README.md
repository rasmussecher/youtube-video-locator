# YouTube Video Locator

[![CI](https://github.com/rasmussecher/youtube-video-locator/actions/workflows/ci.yml/badge.svg)](https://github.com/rasmussecher/youtube-video-locator/actions/workflows/ci.yml)

![Video Locator for YouTube — one click from any video to its exact spot in the creator's uploads](store/promo-marquee-1400x560.jpg)

A tiny Chrome extension (Manifest V3) that answers one question: *where does
the video I'm watching sit in this creator's upload history?*

While watching any video, click **Find in Videos** next to the channel name.
The extension opens the creator's **Videos** tab, auto-scrolls the lazy-loaded
grid until it finds that exact video, and highlights it — so the uploads
before and after it are right there, ready for picking the next part of a
series.

!["Find in Videos" pill in the channel row of a watch page](docs/screenshot-pill.jpg)

![The remembered video found in the channel's Videos grid, highlighted with a filled blue card and a confirmation toast](docs/screenshot-highlight.jpg)

## How it works

- On watch pages, a content script remembers the video — its id, title,
  channel URL, and a timestamp — in **per-tab** `sessionStorage` and injects a
  "Find in Videos" pill styled like YouTube's own buttons.
- Clicking it navigates to the channel's `/videos` tab. There, the script
  repeatedly scrolls to the bottom to trigger YouTube's lazy loading
  (~30 videos per batch), looking for a link to the remembered video after
  each batch. A toast shows progress and offers **Stop**.
- The video is matched by its URL (`/watch?v=…`) rather than by YouTube's
  component names, so the scan survives most markup redesigns.
- The end of the list is only declared after the page height has been stable
  for several checks *and* no loading spinner is visible — then the toast
  explains the likely reason (see limitations below).
- YouTube is a single-page app, so everything is driven by its
  `yt-navigate-start` / `yt-navigate-finish` events; any navigation cancels an
  in-flight scan.

## Install

<!-- Once the Chrome Web Store listing is live, link it here:
     **From the Chrome Web Store**: <store link> (installs with auto-updates) -->

1. Clone or download this repository.
2. Open `chrome://extensions` and enable **Developer mode** (top right).
3. Click **Load unpacked** and select the repository root.

No build step — the repo root is the extension. It shows up as *Video Locator
for YouTube* (store naming rules discourage leading with a trademark; the
repo keeps its descriptive name).

> **Why does Chrome warn about "Read and change your data on
> www.youtube.com"?** That's the standard notice for any extension containing
> a content script matched to a site. This extension declares no permissions
> at all — no background worker, no storage, no network access — the warning
> comes solely from the content script needing to run on youtube.com.

## Usage

1. Watch any video.
2. Click **Find in Videos** in the row with the channel name and Subscribe
   button.
3. Wait while the Videos tab scrolls itself — the video gets a pulsing blue
   highlight when found. Press **Stop** in the toast to cancel.

If you land on the channel's *Home* tab with a remembered video, a toast
offers to jump to the Videos tab for you.

## Privacy

No data is collected. The extension makes no network requests, loads no
remote code, and has no analytics. Its only state is a single
`sessionStorage` entry — the last watched video's id and title, its channel's
URL, and a timestamp — that is scoped to the current tab, never leaves your
browser, and is cleared once the video is found.

## Known limitations

- **Per-tab memory** — the remembered video lives in tab-scoped session
  storage. Opening the channel in a new tab won't auto-scan.
- **Shorts, livestreams, and members-only videos** don't appear in the Videos
  tab, so the scan ends without a match (the toast says so). Check the
  Shorts / Live / Membership tabs instead.
- **Huge channels take a while** — the grid loads ~30 videos per batch;
  finding a years-old upload can mean a long scroll. The scan hard-stops
  after 500 batches.
- **Assumes the default "Latest" sort** on the Videos tab. Under *Popular* or
  *Oldest* the video is still found, but its neighbors aren't chronological
  and the scan may take much longer.
- **Channel URL forms don't cross-match** — if the pill stored `/@handle` and
  you independently browse to the same channel via `/channel/UC…`, the two
  can't be equated without YouTube's API, so no scan starts. The button-driven
  flow always matches.
- **Desktop `www.youtube.com` only** — not `m.youtube.com` or YouTube Music.
- **YouTube redesigns** can rename the elements this extension looks for. The
  video matching itself is URL-based and robust; the pill placement and
  end-of-list detection may need selector updates (they're all in one
  `SELECTORS` object at the top of `content.js`).

## Troubleshooting

- **No "Find in Videos" pill?** The extension was probably loaded after the
  page — reload the tab. On a fresh watch page the channel row can also take
  a few seconds to render.
- **Nothing happens on the Videos tab?** The memory is per-tab: the scan only
  starts in the tab where you watched the video, and only for that same
  channel. Re-open the watch page to re-arm it.
- **Scan ends without finding the video?** See the known limitations above —
  Shorts, livestreams, and members-only videos don't appear in the Videos tab.

## Development

The runtime files are plain JavaScript — the type safety comes from JSDoc
annotations checked by TypeScript in `checkJs` mode, so there's nothing to
compile:

```sh
npm ci          # dev tooling only (TypeScript); the extension has no dependencies
npm run check   # tsc --noEmit over the content scripts
npm test        # unit tests for the channel-URL normalization (node:test)
npm run pack    # zip of the runtime files only, for Chrome Web Store upload
```

Chrome Web Store submission notes (listing copy, privacy-form answers,
screenshots) live in [`store/`](store/listing.md).

CI runs the same checks plus a manifest validation on every push. The unit
tests are executed rather than type-checked: they reach `channel-key.js`
through its runtime `globalThis` export, which strict `checkJs` can't follow
without noisy casts.

### Manual QA checklist

Automated checks can't drive youtube.com, so before a release:

1. Load unpacked, open any video → the **Find in Videos** pill appears after
   the Subscribe button (both dark and light theme).
2. Click it → the Videos tab scrolls, finds, centers, and highlights the
   video; the toast confirms and auto-hides.
3. Press **Stop** mid-scan → scrolling stops; revisiting the Videos tab does
   *not* restart the scan.
4. Open a Short through its watch URL (`youtube.com/watch?v=<short-id>`) and
   click the pill → the scan ends with the "may be a Short…" explanation.
5. Navigate watch → channel → back to watch a few times → still exactly one
   pill and at most one toast (id-guarded, so duplicates can't accumulate).
6. From a watch page, go to the channel's Home tab → toast offers
   **Go to Videos**.

## Contributing

Issues and pull requests are welcome. This project is deliberately small —
please keep changes dependency-free and build-free.

## License

[MIT](LICENSE)

---

*This project is not affiliated with, endorsed by, or sponsored by YouTube or
Google.*
