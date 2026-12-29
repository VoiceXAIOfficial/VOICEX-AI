import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  DEFAULTS,
  DEFAULT_STYLE,
  normalizeSubtitleStyle,
  scaleSubtitlePinch,
  snapToCenter,
  STYLE_NAMES,
  SUBTITLE_STYLES,
  wrap,
} from "../public/subtitle-layout.js";
import { buildSubtitleTracks } from "../src/pipeline.js";

test("subtitle style normalization accepts all presets and falls back to classic", () => {
  assert.deepEqual(STYLE_NAMES, ["classic", "highlight", "box", "ice"]);
  for (const name of STYLE_NAMES) {
    assert.equal(normalizeSubtitleStyle(name), name);
  }
  assert.equal(normalizeSubtitleStyle("unknown"), DEFAULT_STYLE);
  assert.equal(normalizeSubtitleStyle(undefined), "classic");
  assert.equal(normalizeSubtitleStyle(null), "classic");
});

test("center snapping locks near video center and releases outside threshold", () => {
  assert.deepEqual(snapToCenter(0.51, 0.49), { x: 0.5, y: 0.5, snapX: true, snapY: true });
  assert.deepEqual(snapToCenter(0.52, 0.8), { x: 0.5, y: 0.8, snapX: true, snapY: false });
  assert.deepEqual(snapToCenter(0.25, 0.75), { x: 0.25, y: 0.75, snapX: false, snapY: false });
});

test("two-finger pinch resize scales box around fixed center and clamps to frame", () => {
  const start = { ...DEFAULTS, x: 0.5, y: 0.5, width: 0.4, height: 0.2, fontScale: 1.2 };
  const grown = scaleSubtitlePinch(start, 1.5);
  assert.equal(grown.x, 0.5);
  assert.equal(grown.y, 0.5);
  assert.ok(Math.abs(grown.width - 0.6) < 1e-9);
  assert.ok(Math.abs(grown.height - 0.3) < 1e-9);
  assert.equal(grown.fontScale, 1.2);

  const clampedMax = scaleSubtitlePinch(start, 10);
  assert.equal(clampedMax.width, 1);
  assert.ok(Math.abs(clampedMax.height - 0.6) < 1e-9); // ratio clamped at 3 -> 0.2 * 3 = 0.6

  const clampedMin = scaleSubtitlePinch(start, 0.01);
  assert.ok(Math.abs(clampedMin.width - 0.14) < 1e-9); // ratio clamped at 0.35 -> 0.4 * 0.35 = 0.14
  assert.equal(clampedMin.height, 0.08);
});

test("ASS export applies each subtitle style preset while preserving SRT cue timing", () => {
  const lines = [{ my: "မင်္ဂလာပါ။ VoiceX AI စမ်းသပ်မှု ဖြစ်ပါတယ်။", dubStart: 1.25, dubEnd: 4.75 }];
  const baseline = buildSubtitleTracks(lines, 720, 1280, { ...DEFAULTS, style: "classic" });

  for (const name of STYLE_NAMES) {
    const preset = SUBTITLE_STYLES[name];
    const tracks = buildSubtitleTracks(lines, 720, 1280, { ...DEFAULTS, style: name });
    assert.equal(tracks.srt, baseline.srt, `SRT timing should match for style ${name}`);
    assert.match(tracks.ass, new RegExp(`Style: D,Noto Sans Myanmar,\\d+,${preset.primary},${preset.outline},${preset.back},${preset.bold},${preset.borderStyle},`));
  }

  const hidden = buildSubtitleTracks(lines, 720, 1280, { ...DEFAULTS, visible: false, style: "highlight" });
  assert.equal(hidden.srt, baseline.srt);
  assert.doesNotMatch(hidden.ass, /^Dialogue:/m);
});

test("Myanmar Unicode stacked diacritics wrap cleanly without losing characters", () => {
  const samples = [
    "မင်္ဂလာပါ မြန်မာစာတန်းထိုး နမူနာ ဖြစ်ပါတယ်။",
    "ကျွန်တော်တို့၏ အသံသွင်းစနစ် အောင်မြင်စွာ အလုပ်လုပ်နေပါသည်။",
    "အရည်အသွေးမြင့် ဗီဒီယို ဘာသာပြန်ခြင်း (AI Dubbing)",
    "ညီညွတ်မျှတသော လူ့အဖွဲ့အစည်း",
  ];
  for (const sample of samples) {
    const wrapped = wrap(sample, 16);
    assert.ok(wrapped.length >= 1);
    assert.equal(wrapped.join("").replace(/\s+/g, ""), sample.replace(/\s+/g, ""));
  }
});

test("Subtitle Studio markup keeps 4 tabs, compact controls, and Blur Editor intact", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const css = await readFile(new URL("../public/app.css", import.meta.url), "utf8");
  const appJs = await readFile(new URL("../public/app.js", import.meta.url), "utf8");

  // 4 CapCut-inspired tabs
  for (const tab of ["text", "fonts", "styles", "position"]) {
    assert.match(html, new RegExp(`data-sub-tab="${tab}"`));
    assert.match(html, new RegExp(`data-sub-panel="${tab}"`));
  }
  // Snap guides present
  assert.match(html, /id="snapV"/);
  assert.match(html, /id="snapH"/);
  // Single bottom-right resize handle, compact hide button, no legacy 8-handle purple move center
  assert.match(appJs, /subtitle-resize se/);
  assert.match(appJs, /subtitle-hide/);
  assert.doesNotMatch(css, /\.subtitle-move\s*\{/);
  assert.doesNotMatch(css, /\.subtitle-resize\.nw\s*\{/);
  // Blur Editor preserved
  for (const id of ["blurRegions", "addBlur", "blurHint", "selectedBlurTools", "blurStrength", "removeBlur"]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(css, /\.blur-region\s*\{/);
  assert.match(css, /\.blur-remove,\s*\.blur-resize\s*\{/);
});
