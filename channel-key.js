// @ts-check
"use strict";

/**
 * Channel-identity normalization for Video Locator for YouTube.
 *
 * YouTube exposes a channel under several URL forms: "/@handle",
 * "/channel/UC…", and the legacy "/c/Name" and "/user/Name". This file turns
 * a pathname into a comparable identity key plus the base path used to build
 * tab URLs. It is side-effect-free and dependency-free so the unit tests can
 * exercise it directly under Node (see test/channel-key.test.js).
 *
 * The manifest loads this file before content.js in the same content_scripts
 * entry, so the `YVL_CHANNEL_KEY` binding below is visible there (classic
 * scripts in the same isolated world share top-level bindings).
 */

/**
 * @typedef {Object} YvlChannelIdentity
 * @property {string} key      Comparable identity: "@handle" (lower-cased),
 *                             "channel/UC…" (case preserved — channel ids are
 *                             case-sensitive), "c/name" or "user/name"
 *                             (lower-cased). The form prefix keeps the
 *                             namespaces from colliding.
 * @property {string} basePath Pathname prefix for building tab URLs, e.g.
 *                             "/@veritasium". Keeps the original (still
 *                             URL-encoded) segment so it navigates correctly.
 * @property {string} tab      Lower-cased path segment after the base
 *                             ("videos", "featured", …), or "" on the
 *                             channel root.
 */

const YVL_CHANNEL_KEY = (() => {
  /**
   * Decodes a URL path segment, falling back to the raw text when the
   * encoding is malformed. YouTube never emits malformed paths, but this
   * function also runs on values read back from page-writable sessionStorage.
   * @param {string} segment
   * @returns {string}
   */
  function safeDecode(segment) {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  }

  /**
   * @param {string[]} segments
   * @param {number} index Index of the segment following the channel base.
   * @returns {string}
   */
  function tabFrom(segments, index) {
    const segment = segments[index];
    return segment === undefined ? "" : safeDecode(segment).toLowerCase();
  }

  /**
   * Normalizes a channel pathname into a comparable identity.
   * @param {string} pathname A URL pathname beginning with "/" — no query or fragment.
   * @returns {YvlChannelIdentity | null} Null when the path is not a channel page.
   */
  function channelIdentityFromPath(pathname) {
    if (typeof pathname !== "string" || !pathname.startsWith("/")) return null;
    // Real pathnames never contain "?" or "#"; their presence means the
    // caller passed a raw (possibly hostile) string. Reject rather than fold
    // them into an identity or a navigable base path.
    if (pathname.includes("?") || pathname.includes("#")) return null;
    const segments = pathname.split("/").filter((segment) => segment !== "");
    const head = segments[0];
    if (head === undefined) return null;

    if (head.startsWith("@")) {
      if (head.length < 2) return null;
      return {
        key: safeDecode(head).toLowerCase(),
        basePath: `/${head}`,
        tab: tabFrom(segments, 1),
      };
    }

    const form = head.toLowerCase();
    if (form === "channel" || form === "c" || form === "user") {
      const name = segments[1];
      if (name === undefined || name === "") return null;
      const decoded = safeDecode(name);
      return {
        key: `${form}/${form === "channel" ? decoded : decoded.toLowerCase()}`,
        basePath: `/${form}/${name}`,
        tab: tabFrom(segments, 2),
      };
    }

    return null;
  }

  return Object.freeze({ channelIdentityFromPath });
})();

// Expose the API for Node's test runner. Assigning to globalThis (instead of
// `module.exports`) keeps this file a plain script in TypeScript's eyes — a
// CommonJS export marker would hide the YVL_CHANNEL_KEY binding from
// content.js during type-checking. In the browser this is one extra property
// on the extension's isolated-world window; the page never sees it.
/** @type {Record<string, unknown>} */ (globalThis).YVL_CHANNEL_KEY = YVL_CHANNEL_KEY;
