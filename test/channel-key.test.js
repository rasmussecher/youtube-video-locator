"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

// channel-key.js is a plain browser script; it publishes its API on
// globalThis for exactly this test (see the note at the bottom of the file).
require("../channel-key.js");

const { channelIdentityFromPath } = globalThis.YVL_CHANNEL_KEY;

test("handle paths normalize to a lowercase key and keep the raw base path", () => {
  assert.deepEqual(channelIdentityFromPath("/@MKBHD"), {
    key: "@mkbhd",
    basePath: "/@MKBHD",
    tab: "",
  });
});

test("the tab segment is extracted and lowercased", () => {
  assert.equal(channelIdentityFromPath("/@mkbhd/videos").tab, "videos");
  assert.equal(channelIdentityFromPath("/@mkbhd/Videos").tab, "videos");
  assert.equal(channelIdentityFromPath("/@mkbhd/featured").tab, "featured");
});

test("trailing slashes do not change the identity", () => {
  assert.deepEqual(
    channelIdentityFromPath("/@mkbhd/videos/"),
    channelIdentityFromPath("/@mkbhd/videos")
  );
});

test("percent-encoded handles compare equal to their decoded form", () => {
  // "%4D" is "M" — the key must not depend on how the handle was encoded.
  const encoded = channelIdentityFromPath("/@%4DKBHD");
  const plain = channelIdentityFromPath("/@mkbhd");
  assert.equal(encoded.key, plain.key);
  // The base path keeps the original segment so it stays a valid URL.
  assert.equal(encoded.basePath, "/@%4DKBHD");
});

test("international handles decode without throwing", () => {
  const identity = channelIdentityFromPath("/@%E3%83%86%E3%82%B9%E3%83%88/videos");
  assert.equal(identity.key, "@テスト");
  assert.equal(identity.tab, "videos");
});

test("malformed percent-encoding falls back to the raw segment", () => {
  // "%e0" with no continuation bytes makes decodeURIComponent throw.
  const identity = channelIdentityFromPath("/@bad%e0handle");
  assert.equal(identity.key, "@bad%e0handle");
});

test("channel ids keep their case (they are case-sensitive)", () => {
  assert.deepEqual(channelIdentityFromPath("/channel/UCBJycsmduvYEL83R_U4JriQ/videos"), {
    key: "channel/UCBJycsmduvYEL83R_U4JriQ",
    basePath: "/channel/UCBJycsmduvYEL83R_U4JriQ",
    tab: "videos",
  });
});

test("legacy /c/ and /user/ names are case-insensitive", () => {
  assert.equal(channelIdentityFromPath("/c/SomeCreator").key, "c/somecreator");
  assert.equal(channelIdentityFromPath("/user/OldTimer/videos").key, "user/oldtimer");
});

test("the same name under different URL forms never collides", () => {
  const keys = [
    channelIdentityFromPath("/@somecreator").key,
    channelIdentityFromPath("/c/somecreator").key,
    channelIdentityFromPath("/user/somecreator").key,
  ];
  assert.equal(new Set(keys).size, keys.length);
});

test("query strings and fragments are rejected, not folded into the identity", () => {
  assert.equal(channelIdentityFromPath("/@mkbhd?feature=share"), null);
  assert.equal(channelIdentityFromPath("/@mkbhd/videos?view=0"), null);
  assert.equal(channelIdentityFromPath("/@mkbhd#about"), null);
});

test("re-parsing a returned basePath round-trips to the same identity", () => {
  // content.js relies on this invariant to validate stored records.
  const paths = [
    "/@MKBHD/videos",
    "/channel/UCBJycsmduvYEL83R_U4JriQ/about",
    "/c/SomeCreator",
    "/user/OldTimer",
  ];
  for (const path of paths) {
    const identity = channelIdentityFromPath(path);
    const reparsed = channelIdentityFromPath(identity.basePath);
    assert.equal(reparsed.key, identity.key, path);
    assert.equal(reparsed.basePath, identity.basePath, path);
    assert.equal(reparsed.tab, "", path);
  }
});

test("non-channel paths return null", () => {
  const paths = [
    "/",
    "/watch",
    "/feed/subscriptions",
    "/results",
    "/shorts/dQw4w9WgXcQ",
    "/@",
    "/channel",
    "/channel/",
  ];
  for (const path of paths) {
    assert.equal(channelIdentityFromPath(path), null, `expected null for ${path}`);
  }
});

test("inputs that are not pathnames return null", () => {
  assert.equal(channelIdentityFromPath("https://www.youtube.com/@mkbhd"), null);
  assert.equal(channelIdentityFromPath(""), null);
});
