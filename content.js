// @ts-check

/**
 * Video Locator for YouTube — content script.
 *
 * On watch pages, remembers the current video (per tab, in sessionStorage)
 * and injects a "Find in Videos" pill next to the channel owner row. On that
 * channel's Videos tab, auto-scrolls the lazy-loaded grid until the
 * remembered video appears, then highlights it — so the uploads before and
 * after it are visible.
 *
 * YouTube is a single-page app: it fires `yt-navigate-start` / `-finish` on
 * window instead of reloading. All logic is routed off those events (see the
 * wiring at the bottom); every navigation cancels in-flight work via a
 * monotonically increasing epoch counter.
 */
(() => {
  "use strict";

  // ---------------------------------------------------------------------
  // Configuration
  // ---------------------------------------------------------------------

  const CONFIG = Object.freeze({
    /** sessionStorage key for the remembered video (page-shared; validated on read). */
    storageKey: "yvl:lastVideo",
    /** Interval between DOM probes while waiting for YouTube to render. */
    pollIntervalMs: 200,
    /** How long to wait for the watch page's owner metadata. */
    watchReadyTimeoutMs: 8000,
    /** How long to wait for the Videos-tab grid before giving up. */
    gridReadyTimeoutMs: 8000,
    /** Settle time after each scroll so the next lazy batch can load. */
    scrollSettleMs: 650,
    /** Consecutive no-growth scrolls (with no spinner) that mean "end of list". */
    stableScrollsToStop: 8,
    /** Hard cap on scroll iterations, whatever else happens. */
    maxScrolls: 500,
    /** Matches the CSS pulse (4 × 2s cycles) before settling to a static outline. */
    highlightSettleMs: 8000,
    successToastMs: 6000,
    noMatchToastMs: 9000,
    homeToastMs: 15000,
  });

  /**
   * Everything here targets YouTube's markup and is the most likely thing to
   * need updating after a redesign. The scan itself matches videos by URL,
   * not by component name, so it survives renderer renames.
   */
  const SELECTORS = Object.freeze({
    /** The watch-page app shell; stamps a `video-id` attribute during hydration. */
    watchFlexy: "ytd-watch-flexy",
    /** Places to find the channel link on a watch page, in preference order. */
    ownerLinks: Object.freeze([
      "ytd-video-owner-renderer a[href]",
      '#owner a[href^="/@"]',
      '#owner a[href^="/channel/"]',
    ]),
    /** The watch-page row holding owner info and the subscribe/join buttons. */
    ownerRow: "#owner",
    watchTitle: "h1.ytd-watch-metadata yt-formatted-string",
    /**
     * The Videos-tab grid, plus a looser "any video card" readiness fallback.
     * Everything is scoped to the visible browse page: YouTube's page manager
     * keeps previous pages' DOM in the document (hidden), and a cached watch
     * page can contain links to the very video being scanned for.
     */
    videoGrid: "ytd-browse:not([hidden]) ytd-rich-grid-renderer",
    gridContent:
      "ytd-browse:not([hidden]) #contents ytd-rich-item-renderer, ytd-browse:not([hidden]) #contents yt-lockup-view-model, ytd-browse:not([hidden]) #contents ytd-grid-video-renderer",
    contents: "ytd-browse:not([hidden]) #contents",
    /** Present (and visible) while another lazy batch is loading. */
    continuationSpinner: "ytd-browse:not([hidden]) ytd-continuation-item-renderer",
    /** Card containers a matched link may sit inside, current and legacy. */
    videoCard:
      "ytd-rich-item-renderer, yt-lockup-view-model, ytd-grid-video-renderer, ytd-rich-grid-media",
  });

  const BUTTON_ID = "yvl-find-button";
  const TOAST_ID = "yvl-toast";
  const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
  const SVG_NS = "http://www.w3.org/2000/svg";
  /** Material "playlist play" glyph — a list with a play triangle. */
  const LIST_ICON_PATH = "M3 6h13v2H3V6zm0 4h13v2H3v-2zm0 4h8v2H3v-2zm13 0v6l5-3-5-3z";
  const NO_MATCH_MESSAGE =
    "Reached the end of the Videos tab without finding it. It may be a Short, a livestream, or a members-only video — those don't appear here.";

  // ---------------------------------------------------------------------
  // Remembered video (sessionStorage)
  // ---------------------------------------------------------------------

  /**
   * @typedef {Object} SavedVideo
   * @property {string} videoId  Eleven-character YouTube video id.
   * @property {string} channel  Normalized channel key (see channel-key.js).
   * @property {string} basePath Channel pathname prefix, e.g. "/@veritasium".
   * @property {string} title    Video title; "" when it never rendered.
   * @property {number} savedAt  Unix epoch ms.
   */

  /**
   * Reads the remembered video back. sessionStorage is shared with the page,
   * so the record is untrusted input: parse defensively and validate every
   * field before use.
   * @returns {SavedVideo | null}
   */
  function readSavedVideo() {
    let raw = null;
    try {
      raw = sessionStorage.getItem(CONFIG.storageKey);
    } catch {
      return null; // Storage access can be blocked by browser privacy settings.
    }
    if (!raw) return null;

    /** @type {unknown} */
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (typeof parsed !== "object" || parsed === null) return null;

    const record = /** @type {Record<string, unknown>} */ (parsed);
    const { videoId, channel, basePath, title, savedAt } = record;
    if (typeof videoId !== "string" || !VIDEO_ID_PATTERN.test(videoId)) return null;
    if (typeof channel !== "string" || channel === "") return null;
    if (typeof basePath !== "string") return null;
    const baseIdentity = YVL_CHANNEL_KEY.channelIdentityFromPath(basePath);
    if (baseIdentity === null || baseIdentity.tab !== "") return null;
    // The channel key must agree with the base path it will be compared
    // against, and only the re-normalized base path is trusted from here on
    // (the raw string could carry shapes like "//host" that the normalizer
    // collapses but location.assign would treat as cross-origin).
    if (baseIdentity.key !== channel) return null;

    return {
      videoId,
      channel,
      basePath: baseIdentity.basePath,
      title: typeof title === "string" ? title : "",
      savedAt: typeof savedAt === "number" ? savedAt : 0,
    };
  }

  /** @param {SavedVideo} record */
  function writeSavedVideo(record) {
    try {
      sessionStorage.setItem(CONFIG.storageKey, JSON.stringify(record));
    } catch {
      // Storage may be unavailable; the pill still navigates, only the
      // auto-scan on the other side is lost.
    }
  }

  /** Forgets the remembered video so later channel visits in this tab don't rescan. */
  function clearSavedVideo() {
    try {
      sessionStorage.removeItem(CONFIG.storageKey);
    } catch {
      // Ignore — same reasons as writeSavedVideo.
    }
  }

  // ---------------------------------------------------------------------
  // Async utilities & navigation cancellation
  // ---------------------------------------------------------------------

  /**
   * Monotonic id of the current SPA navigation. Handlers capture the value at
   * start and treat any change as "the user navigated away — stop".
   */
  let navigationEpoch = 0;

  /**
   * @param {number} ms
   * @returns {Promise<void>}
   */
  function wait(ms) {
    return new Promise((resolve) => {
      window.setTimeout(resolve, ms);
    });
  }

  /**
   * Repeatedly evaluates `probe` until it returns a value, `timeoutMs`
   * elapses, or `isCancelled()` reports that the navigation moved on.
   * @template T
   * @param {() => T | null} probe
   * @param {number} timeoutMs
   * @param {() => boolean} isCancelled
   * @returns {Promise<T | null>}
   */
  async function poll(probe, timeoutMs, isCancelled) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (isCancelled()) return null;
      const result = probe();
      if (result !== null) return result;
      if (Date.now() >= deadline) return null;
      await wait(CONFIG.pollIntervalMs);
    }
  }

  /** @param {unknown} error */
  function logError(error) {
    console.error("[Video Locator for YouTube]", error);
  }

  /** @returns {boolean} */
  function prefersReducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  // ---------------------------------------------------------------------
  // Toast
  // ---------------------------------------------------------------------

  /** @type {number | undefined} */
  let toastHideTimer;

  /**
   * Replaces any existing toast with a new one. A single id-guarded element,
   * so repeated SPA navigations can never accumulate toasts. All content is
   * set via textContent — video titles are uploader-controlled strings.
   * @param {{ message: string, actionLabel?: string, onAction?: () => void, autoHideMs?: number }} options
   */
  function showToast({ message, actionLabel, onAction, autoHideMs }) {
    removeToast();

    const toast = document.createElement("div");
    toast.id = TOAST_ID;
    toast.className = "yvl-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");

    const text = document.createElement("span");
    text.className = "yvl-toast__text";
    toast.append(text);

    if (actionLabel !== undefined && onAction !== undefined) {
      const action = document.createElement("button");
      action.type = "button";
      action.className = "yvl-toast__action";
      action.textContent = actionLabel;
      action.addEventListener("click", onAction);
      toast.append(action);
    }

    document.body.append(toast);
    // Populated after insertion so the live region announces the change.
    text.textContent = message;

    if (autoHideMs !== undefined) {
      toastHideTimer = window.setTimeout(removeToast, autoHideMs);
    }
  }

  /** Removes the toast (if any) and cancels its auto-hide timer. */
  function removeToast() {
    if (toastHideTimer !== undefined) {
      window.clearTimeout(toastHideTimer);
      toastHideTimer = undefined;
    }
    const toast = document.getElementById(TOAST_ID);
    if (toast !== null) toast.remove();
  }

  // ---------------------------------------------------------------------
  // Watch pages — remember the video, offer the pill
  // ---------------------------------------------------------------------

  /**
   * True while the watch page still shows a previous video's metadata. On
   * watch→watch SPA navigations YouTube fires yt-navigate-finish before the
   * owner/title components re-render, so waiting for the owner link to exist
   * is not enough — its data can belong to the previous video. The app shell
   * stamps a `video-id` attribute during hydration; a mismatch with the URL
   * means "still stale". A missing element or attribute counts as fresh so a
   * YouTube markup change degrades gracefully instead of disabling the
   * extension.
   * @param {string} videoId
   * @returns {boolean}
   */
  function watchMetadataIsStale(videoId) {
    const flexy = document.querySelector(SELECTORS.watchFlexy);
    const stampedId = flexy === null ? null : flexy.getAttribute("video-id");
    return stampedId !== null && stampedId !== videoId;
  }

  /**
   * @param {string} href
   * @returns {YvlChannelIdentity | null}
   */
  function channelIdentityFromHref(href) {
    let url;
    try {
      url = new URL(href, location.origin);
    } catch {
      return null;
    }
    return YVL_CHANNEL_KEY.channelIdentityFromPath(url.pathname);
  }

  /** @returns {YvlChannelIdentity | null} */
  function readOwnerIdentity() {
    for (const selector of SELECTORS.ownerLinks) {
      for (const link of document.querySelectorAll(selector)) {
        if (!(link instanceof HTMLAnchorElement)) continue;
        const identity = channelIdentityFromHref(link.href);
        if (identity !== null) return identity;
      }
    }
    return null;
  }

  /** @returns {string} */
  function readVideoTitle() {
    const heading = document.querySelector(SELECTORS.watchTitle);
    const text = heading === null || heading.textContent === null ? "" : heading.textContent.trim();
    if (text !== "") return text;
    // The heading can render after the owner link; the tab title is a fair fallback.
    return document.title.replace(/ - YouTube$/u, "").trim();
  }

  /** @returns {SVGSVGElement} */
  function buildListIcon() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", LIST_ICON_PATH);
    svg.append(path);
    return svg;
  }

  /** @returns {HTMLButtonElement} */
  function buildFindButton() {
    const button = document.createElement("button");
    button.id = BUTTON_ID;
    button.type = "button";
    button.className = "yvl-pill";
    const label = document.createElement("span");
    label.textContent = "Find in Videos";
    button.append(buildListIcon(), label);
    // The listener is attached once here; navigations only update the
    // data attribute, so handlers never stack.
    button.addEventListener("click", () => {
      const basePath = button.dataset.yvlBasePath;
      // Hard navigation is fine: sessionStorage is per-tab and survives it.
      if (basePath !== undefined) location.assign(`${basePath}/videos`);
    });
    return button;
  }

  /**
   * Creates the pill on first use; afterwards just retargets it and
   * re-appends it if YouTube's re-render detached it.
   * @param {string} basePath
   */
  function ensureFindButton(basePath) {
    const ownerRow = document.querySelector(SELECTORS.ownerRow);
    if (ownerRow === null) return;
    const existing = document.getElementById(BUTTON_ID);
    if (existing !== null && !(existing instanceof HTMLButtonElement)) existing.remove();
    const button = existing instanceof HTMLButtonElement ? existing : buildFindButton();
    button.dataset.yvlBasePath = basePath;
    // Appending at the end of #owner places it after the subscribe/join buttons.
    if (button.parentElement !== ownerRow) ownerRow.append(button);
  }

  /**
   * /watch pages: remember the video and offer the "Find in Videos" pill.
   * @param {() => boolean} isCancelled
   */
  async function handleWatchPage(isCancelled) {
    const videoId = new URLSearchParams(location.search).get("v");
    if (videoId === null || !VIDEO_ID_PATTERN.test(videoId)) return;

    const identity = await poll(
      () => (watchMetadataIsStale(videoId) ? null : readOwnerIdentity()),
      CONFIG.watchReadyTimeoutMs,
      isCancelled
    );
    if (identity === null || isCancelled()) return;
    // The SPA may have navigated again while we were polling.
    if (new URLSearchParams(location.search).get("v") !== videoId) return;

    writeSavedVideo({
      videoId,
      channel: identity.key,
      basePath: identity.basePath,
      title: readVideoTitle(),
      savedAt: Date.now(),
    });
    ensureFindButton(identity.basePath);
  }

  // ---------------------------------------------------------------------
  // Channel Videos tab — scan for the remembered video
  // ---------------------------------------------------------------------

  /** @returns {Element | null} */
  function findVideoGrid() {
    const grid = document.querySelector(SELECTORS.videoGrid);
    if (grid !== null) return grid;
    // Fallback for future markup changes: any video card signals content.
    return document.querySelector(SELECTORS.gridContent);
  }

  /**
   * Locates the video by URL rather than component name, so renderer renames
   * don't break it. Only the first scope that exists is searched: the looser
   * scopes exist for when YouTube renames the tighter ones, not to widen a
   * miss — a document-wide search could match this very video inside a
   * hidden cached page (chapter links, playlist panels) and false-positive.
   * @param {string} videoId
   * @returns {HTMLAnchorElement | null}
   */
  function findVideoLink(videoId) {
    const selector = `a[href*="/watch?v=${CSS.escape(videoId)}"]`;
    const scopes = [
      document.querySelector(SELECTORS.videoGrid),
      document.querySelector(SELECTORS.contents),
      document,
    ];
    for (const scope of scopes) {
      if (scope === null) continue;
      const link = scope.querySelector(selector);
      return link instanceof HTMLAnchorElement ? link : null;
    }
    return null;
  }

  /**
   * True while a lazy-load batch is still on its way — a stalled scrollHeight
   * must not count toward "end of list" then.
   * @returns {boolean}
   */
  function continuationPending() {
    for (const spinner of document.querySelectorAll(SELECTORS.continuationSpinner)) {
      if (spinner instanceof HTMLElement && spinner.offsetParent !== null) return true;
    }
    return false;
  }

  /** @type {number | undefined} */
  let highlightSettleTimer;

  /**
   * Removes any leftover highlight. YouTube recycles card elements across
   * navigations, so a stale class could otherwise resurface on an unrelated
   * video later.
   */
  function clearHighlight() {
    if (highlightSettleTimer !== undefined) {
      window.clearTimeout(highlightSettleTimer);
      highlightSettleTimer = undefined;
    }
    for (const carrier of document.querySelectorAll(".yvl-highlight, .yvl-highlight-settled")) {
      carrier.classList.remove("yvl-highlight", "yvl-highlight-settled");
    }
  }

  /**
   * Highlights the found card, scrolls it into view, and retires the
   * remembered video.
   * @param {HTMLAnchorElement} link
   * @param {SavedVideo} saved
   */
  function revealVideo(link, saved) {
    clearHighlight();
    const card = link.closest(SELECTORS.videoCard) ?? link;
    card.classList.add("yvl-highlight");
    highlightSettleTimer = window.setTimeout(() => {
      highlightSettleTimer = undefined;
      card.classList.remove("yvl-highlight");
      card.classList.add("yvl-highlight-settled");
    }, CONFIG.highlightSettleMs);
    card.scrollIntoView({
      block: "center",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
    clearSavedVideo();
    showToast({
      message: saved.title === "" ? "Found the video." : `Found "${saved.title}".`,
      autoHideMs: CONFIG.successToastMs,
    });
  }

  /**
   * Scans the lazy-loaded grid: check for the video, scroll to the bottom,
   * wait for the next batch, repeat. The end of the list is declared only
   * after several height-stable iterations with no loading spinner visible —
   * height alone can stall while a batch is still in flight.
   * @param {SavedVideo} saved
   * @param {() => boolean} navigationCancelled
   */
  async function scanForVideo(saved, navigationCancelled) {
    let stopped = false;
    const cancelled = () => stopped || navigationCancelled();

    showToast({
      message:
        saved.title === ""
          ? "Scrolling to find the video…"
          : `Scrolling to find "${saved.title}"…`,
      actionLabel: "Stop",
      onAction: () => {
        stopped = true;
        // A stopped scan must not restart on the next visit to this tab; a
        // fresh watch-page visit re-arms it.
        clearSavedVideo();
        removeToast();
      },
    });

    // yt-navigate-finish (and document_idle) can fire while the grid is still
    // a skeleton; starting end-of-list detection before content exists would
    // declare a false end.
    const grid = await poll(findVideoGrid, CONFIG.gridReadyTimeoutMs, cancelled);
    if (cancelled()) return;
    if (grid === null) {
      removeToast();
      return;
    }

    let stableScrolls = 0;
    for (let scrolls = 0; scrolls < CONFIG.maxScrolls; scrolls += 1) {
      if (cancelled()) return;
      const link = findVideoLink(saved.videoId);
      if (link !== null) {
        revealVideo(link, saved);
        return;
      }

      const heightBefore = document.documentElement.scrollHeight;
      window.scrollTo(0, heightBefore);
      await wait(CONFIG.scrollSettleMs);
      if (cancelled()) return;

      if (document.documentElement.scrollHeight > heightBefore) {
        stableScrolls = 0;
      } else if (continuationPending()) {
        // A batch is still loading — stalled height is not end-of-list
        // evidence, and any earlier "stable" counts are void.
        stableScrolls = 0;
      } else {
        stableScrolls += 1;
        if (stableScrolls >= CONFIG.stableScrollsToStop) break;
      }
    }

    if (cancelled()) return;
    // The last batch may have contained it.
    const finalLink = findVideoLink(saved.videoId);
    if (finalLink !== null) {
      revealVideo(finalLink, saved);
      return;
    }

    // Don't rescan on the next visit to this tab; a fresh watch-page visit
    // re-arms the feature.
    clearSavedVideo();
    showToast({ message: NO_MATCH_MESSAGE, autoHideMs: CONFIG.noMatchToastMs });
  }

  // ---------------------------------------------------------------------
  // Channel home tab — nudge toward the Videos tab
  // ---------------------------------------------------------------------

  /** @param {SavedVideo} saved */
  function showHomeToast(saved) {
    showToast({
      message:
        saved.title === ""
          ? "Your remembered video is on this channel's Videos tab."
          : `"${saved.title}" is on this channel's Videos tab.`,
      actionLabel: "Go to Videos",
      onAction: () => location.assign(`${saved.basePath}/videos`),
      autoHideMs: CONFIG.homeToastMs,
    });
  }

  // ---------------------------------------------------------------------
  // Router & SPA wiring
  // ---------------------------------------------------------------------

  /**
   * Href of the last navigation route() handled. On hard loads route() runs
   * twice for the same URL (the direct boot call below plus YouTube's boot
   * yt-navigate-finish); without this guard the second run would cancel a
   * fresh scan and remove its toast. Real SPA navigations always fire
   * yt-navigate-start first, which resets the guard.
   * @type {string | null}
   */
  let lastRoutedHref = null;

  /**
   * Routes the current URL to its handler. Reads the route from `location`
   * only — the `detail` payload of YouTube's navigation events is not
   * visible from a content script's isolated world.
   */
  function route() {
    if (location.href === lastRoutedHref) return;
    lastRoutedHref = location.href;
    navigationEpoch += 1;
    const epoch = navigationEpoch;
    const cancelled = () => navigationEpoch !== epoch;
    removeToast();

    if (location.pathname === "/watch") {
      handleWatchPage(cancelled).catch(logError);
      return;
    }

    const saved = readSavedVideo();
    if (saved === null) return;
    const identity = YVL_CHANNEL_KEY.channelIdentityFromPath(location.pathname);
    if (identity === null || identity.key !== saved.channel) return;

    if (identity.tab === "videos") {
      scanForVideo(saved, cancelled).catch(logError);
    } else if (identity.tab === "" || identity.tab === "featured") {
      // Both forms of the channel home tab (".../featured" when reached via
      // the Home chip, the bare base path otherwise).
      showHomeToast(saved);
    }
  }

  // Cancel in-flight work the moment a navigation begins rather than when it
  // finishes — data fetches can take a second or more.
  window.addEventListener("yt-navigate-start", () => {
    navigationEpoch += 1;
    lastRoutedHref = null;
    removeToast();
    clearHighlight();
  });

  // yt-navigate-finish fires on every SPA navigation and also after the
  // initial hard-load boot. The direct call below covers the case where this
  // script (run_at document_idle) attaches after that first event; route()
  // re-running for the same page is harmless — handlers are idempotent and
  // the epoch cancels the superseded run.
  window.addEventListener("yt-navigate-finish", route);
  route();
})();
