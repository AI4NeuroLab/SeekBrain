import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const packageJson = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
const config = await jiti.import("../next.config.ts");
process.env.NEXT_PUBLIC_APP_VERSION = config.default.env.NEXT_PUBLIC_APP_VERSION;
process.env.NEXT_PUBLIC_PI_VERSION = config.default.env.NEXT_PUBLIC_PI_VERSION;
const { BRAND_TEXT, BRAND_VERSION, NEW_SESSION_VERSION } = await jiti.import("@/lib/brand.ts");
const {
  PiWebTitle,
  SCRAMBLE_CHARS,
  VERSION_SHOWN_MS,
  scrambleFrame,
  scrambleFrameCount,
} = await jiti.import("./PiWebTitle.tsx");
const { SIDEBAR_MIN_WIDTH } = await jiti.import("@/lib/panel-layout.ts");

const css = await readFile(new URL("../app/sidebar.css", import.meta.url), "utf8");

/** A rule's declarations (its first rule for the selector). */
function rule(selector) {
  const start = css.indexOf(`\n${selector} {`);
  assert.notEqual(start, -1, `${selector} not found`);
  return css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
}

/** A fixed sequence for Math.random's place. */
function sequence(...values) {
  let index = 0;
  return () => values[index++ % values.length];
}

test("the brand shows the SeekBrain package version", () => {
  assert.equal(BRAND_VERSION, `v${packageJson.version}`);
  assert.equal(BRAND_TEXT, "SeekBrain");
  assert.equal(VERSION_SHOWN_MS, 3000);
});

test("the new chat credits the upstream Pi tag without the fork revision", async () => {
  const upstream = await readFile(new URL("../../packages/seekbrain-coding-agent/UPSTREAM.md", import.meta.url), "utf8");
  const [, tag] = upstream.match(/at tag `(v[0-9.]+)`/);
  assert.equal(NEW_SESSION_VERSION, `v${packageJson.version} · pi ${tag}`);
  assert.equal(BRAND_VERSION, `v${packageJson.version}`);
});

test("the scramble keeps the length and the spaces and settles left to right", () => {
  const target = "Pi Web";
  const total = scrambleFrameCount(target);
  assert.equal(total, 24);
  // The first frame: nothing settled but the space, every character from the set.
  const first = scrambleFrame(target, 0, sequence(0, 0.5, 0.99));
  assert.equal(first.length, target.length);
  assert.equal(first[2], " ");
  for (const [index, char] of [...first].entries()) {
    if (index !== 2) assert.ok(SCRAMBLE_CHARS.includes(char), `${char} is a scramble character`);
  }
  const pick = (value) => SCRAMBLE_CHARS[Math.floor(value * SCRAMBLE_CHARS.length)];
  assert.equal(first, `${pick(0)}${pick(0.5)} ${pick(0.99)}${pick(0)}${pick(0.5)}`);
  // Halfway, the first half is final.
  assert.equal(scrambleFrame(target, total / 2, () => 0).slice(0, 3), "Pi ");
  assert.equal(scrambleFrame(target, total / 2, () => 0).slice(3), "AAA");
  // From the last frame on, the text itself; every frame before has its length.
  assert.equal(scrambleFrame(target, total), target);
  assert.equal(scrambleFrame(target, total + 5), target);
  for (let frame = 0; frame < total; frame++) assert.equal(scrambleFrame(target, frame).length, target.length);
  assert.equal(scrambleFrameCount(BRAND_VERSION), BRAND_VERSION.length * 4);
});

test("the brand is a button named for what its click shows, with the brand's text", () => {
  const html = renderToStaticMarkup(React.createElement(PiWebTitle));
  assert.equal(html, `<button type="button" class="sidebar-brand" aria-label="SeekBrain v${packageJson.version}">SeekBrain</button>`);
});

test("the brand's text sits in the chevron column and is never cut at the sidebar's minimum", async () => {
  const brand = rule(".sidebar-brand");
  // Its text in the chevron column: the tree's 6px inset and a toggle's 5px.
  const [marginLeft] = brand.match(/margin: 0 0 0 (\d+)px;/).slice(1).map(Number);
  const [paddingLeft] = brand.match(/padding: \d+px (\d+)px;/).slice(1).map(Number);
  assert.equal(marginLeft + paddingLeft, 6 + 5);

  // At the sidebar's minimum (its line off), beside New's + and the search
  // (36px cells each), "SeekBrain" fits in its 15px code type (0.6em a
  // character), as does its version.
  assert.match(brand, /(?:^|\s)font-family: var\(--font-mono\);/);
  assert.match(brand, /(?:^|\s)font-size: 15px;/);
  assert.match(css, /\.sidebar-header\[data-fit="2"\] \.sidebar-brand \{\s*font-size: 11px;\s*\}/);
  const room = SIDEBAR_MIN_WIDTH - 1 - 36 - 36;
  const box = (text, fontSize) => marginLeft + 2 * paddingLeft + text.length * 0.6 * fontSize;
  assert.ok(box(BRAND_TEXT, 15) <= room, "the brand at 15px");
  assert.ok(box(BRAND_VERSION, 15) <= room, "the version at 15px");
  assert.ok(box(`${BRAND_VERSION}0`, 15) <= room, "and a digit more");
});
