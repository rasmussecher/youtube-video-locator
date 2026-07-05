# Chrome Web Store submission kit

Everything needed to publish (and later update) the extension on the Chrome
Web Store. Field names below match the developer dashboard.

## One-time setup

1. Register at https://chrome.google.com/webstore/devconsole ($5 one-time fee).
2. **Account tab** (the dashboard blocks submission until both are done):
   enter and verify a contact email, and complete the trader/non-trader
   declaration — mandatory for EU distribution, so it will appear for a
   Danish account. Non-trader (publishing as an individual, not a business)
   is a simple attestation; declaring as a trader requires a verified address
   and phone number shown publicly on the listing.
3. `npm run pack` — builds `dist/video-locator-for-youtube-<version>.zip`
   containing only the runtime files.
4. "New item" → upload the zip.

## Store listing

- **Name**: comes from the manifest — *Video Locator for YouTube*. The name
  deliberately doesn't lead with "YouTube": Chrome Web Store trademark policy
  has removed extensions whose names start with a trademark, while the
  "… for YouTube" form is the accepted convention.
- **Summary**: comes from the manifest description.
- **Category**: Productivity → Tools
- **Language**: English
- **Store icon**: upload `icons/icon128.png`.
- **Screenshots** (1280×800 JPEG, in this folder):
  1. `screenshot-1-pill.jpg` — the "Find in Videos" pill on a watch page.
  2. `screenshot-2-highlight.jpg` — that same video found and highlighted in
     the channel's Videos grid, with the confirmation toast.
  Captured on live youtube.com in English, dark theme, at exactly 1280×800.
- **Promo tiles** (JPEG, no alpha, in this folder):
  - Small promo tile (440×280): `promo-small-440x280.jpg`
  - Marquee promo tile (1400×560): `promo-marquee-1400x560.jpg`

### Description (paste as-is)

```
Ever binge a series on a big channel and lose your place? Video Locator adds
one button that takes you from any video straight to its spot in the
creator's Videos tab — auto-scrolled and highlighted — so you can see what
came before and after, and queue up the next part.

HOW IT WORKS
• On any watch page, a "Find in Videos" button appears next to the channel name.
• Click it: the channel's Videos tab opens and scrolls itself, batch by batch, until your video appears.
• The video is highlighted and centered, with its neighbors around it.
• A small toast shows progress and lets you stop the scan at any time.

PRIVATE BY DESIGN
• No data collection, no analytics, no network requests, no remote code.
• No permissions beyond running its script on youtube.com.
• The only state is a per-tab session note of your last video, cleared once found.

GOOD TO KNOW
• Shorts, livestreams, and members-only videos don't appear in a channel's Videos tab — the scan tells you when that's the likely reason it found nothing.
• Very large channels take a while to scan (YouTube loads ~30 videos at a time). You can stop anytime.
• Works on desktop www.youtube.com.

Open source (MIT): https://github.com/rasmussecher/youtube-video-locator

This is an independent open-source project, not affiliated with or endorsed
by YouTube or Google. YouTube™ is a trademark of Google LLC.
```

## Privacy tab

- **Single purpose** (paste):
  > Locate the video currently being watched inside its creator's Videos tab,
  > by auto-scrolling the grid to it and highlighting it.
- **Permission justification — content script on `https://www.youtube.com/*`** (paste):
  > The extension is a single content script that injects a "Find in Videos"
  > button on watch pages and auto-scrolls the channel's Videos grid to the
  > remembered video. It only reads the current page's DOM, stores one record
  > in the tab's sessionStorage, collects no data, and makes no network
  > requests. It declares no other permissions.
- **Remote code**: No, I am not using remote code.
- **Data usage**: check nothing (no data collected); certify the disclosures.
- **Privacy policy URL**: leave blank — permitted because no data is collected.

## Distribution

- **Visibility**: Public
- **Regions**: all

## After it's live

- Put the store link into README.md — there's a placeholder comment in the
  Install section.
- Updates: bump `version` in both manifest.json and package.json,
  `npm run pack`, upload the new zip, submit. Each update is re-reviewed
  (usually hours, occasionally days).
