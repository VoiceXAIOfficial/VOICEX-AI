import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULTS,
  layout,
  nearestPosition,
  placement,
  positionCenter,
  resizeSubtitleBox,
  setSubtitleBoxDimension,
  subtitlePosition,
} from "../public/subtitle-layout.js";

test("legacy subtitle settings normalize into a visible bottom-positioned box", () => {
  assert.deepEqual(placement("0.5", "0.95", "medium"), {
    ...DEFAULTS,
    y: 0.9,
  });
});

test("subtitle dimensions, font scale, visibility, and alignment are normalized", () => {
  assert.deepEqual(placement("0.9", "0.2", "large", "0.4", "right", "0.3", "top", "0", "1.5"), {
    x: 0.8,
    y: 0.2,
    size: "large",
    fontScale: 1.5,
    width: 0.4,
    height: 0.3,
    align: "right",
    position: "top",
    visible: false,
  });
  const invalid = placement("0.5", "0.5", "medium", "2", "justify", "0", "elsewhere", "true", "3");
  assert.equal(invalid.width, 1);
  assert.equal(invalid.height, 0.08);
  assert.equal(invalid.align, "center");
  assert.equal(invalid.position, "bottom");
  assert.equal(invalid.visible, true);
  assert.equal(invalid.fontScale, 2);
});

test("subtitle box stays within portrait and landscape video boundaries", () => {
  for (const [width, height] of [[720, 1280], [1920, 1080]]) {
    const at = layout(width, height, { ...DEFAULTS, x: 1, y: 0, width: 1, height: 1 });
    assert.equal(at.x, 0.5);
    assert.equal(at.y, 0.5);
    assert.equal(at.boxWidth, 1);
    assert.equal(at.boxHeight, 1);
  }
});

test("subtitle position presets and manual movement use top, middle, and bottom", () => {
  assert.equal(positionCenter("top"), 0.2);
  assert.equal(positionCenter("middle"), 0.5);
  assert.equal(positionCenter("bottom"), 0.8);
  assert.equal(nearestPosition(0.1), "top");
  assert.equal(nearestPosition(0.5), "middle");
  assert.equal(nearestPosition(0.9), "bottom");
  const top = subtitlePosition(1000, 1000, { ...DEFAULTS, x: 0.5, y: 0.2, position: "top" });
  assert.equal(top.anchor, 8);
  assert.equal(top.x, 500);
  assert.equal(top.y, 100);
  assert.ok(Math.abs(top.left - 100) < 1e-9);
  assert.equal(top.top, 100);
  assert.equal(top.right, 900);
  assert.ok(Math.abs(top.bottom - 300) < 1e-9);
  assert.equal(subtitlePosition(1000, 1000, { ...DEFAULTS, position: "middle" }).anchor, 5);
  assert.equal(subtitlePosition(1000, 1000, DEFAULTS).anchor, 2);
});

test("subtitle resize handles change width and height symmetrically around a fixed center", () => {
  const start = { ...DEFAULTS, x: 0.5, y: 0.5, width: 0.4, height: 0.3, fontScale: 1.4 };
  for (const [handle, dx, dy, width, height] of [
    ["e", 0.1, 0, 0.6, 0.3],
    ["w", -0.1, 0, 0.6, 0.3],
    ["s", 0, 0.1, 0.4, 0.5],
    ["n", 0, -0.1, 0.4, 0.5],
    ["se", 0.1, 0.1, 0.6, 0.5],
  ]) {
    const resized = resizeSubtitleBox(start, handle, dx, dy);
    assert.equal(resized.x, start.x);
    assert.equal(resized.y, start.y);
    assert.ok(Math.abs(resized.width - width) < 1e-9);
    assert.ok(Math.abs(resized.height - height) < 1e-9);
    assert.equal(resized.fontScale, start.fontScale);
  }
});

test("symmetric resize and dimension controls clamp to frame edges without moving the center", () => {
  const start = { ...DEFAULTS, x: 0.5, y: 0.5, width: 0.4, height: 0.3 };
  const expanded = resizeSubtitleBox(start, "e", 1, 0);
  assert.equal(expanded.width, 1);
  assert.equal(expanded.x, start.x);
  const tall = setSubtitleBoxDimension(start, "height", 2);
  assert.equal(tall.height, 1);
  assert.equal(tall.y, start.y);
  const clampedTop = resizeSubtitleBox({ ...start, y: 0.2 }, "n", -1, -1);
  assert.equal(clampedTop.height, 0.4);
  assert.equal(clampedTop.y, 0.2);
  assert.equal(clampedTop.y - clampedTop.height / 2, 0);
});

test("width and height slider dimensions remain independent", () => {
  const start = { ...DEFAULTS, x: 0.5, y: 0.5, width: 0.4, height: 0.3, fontScale: 1.25 };
  const width = setSubtitleBoxDimension(start, "width", 0.7);
  assert.equal(width.width, 0.7);
  assert.equal(width.height, start.height);
  assert.equal(width.fontScale, start.fontScale);
  const height = setSubtitleBoxDimension(start, "height", 0.6);
  assert.equal(height.height, 0.6);
  assert.equal(height.width, start.width);
});

test("narrow subtitle boxes wrap more tightly and alignment uses matching anchors", () => {
  const narrow = layout(1280, 720, { ...DEFAULTS, width: 0.2 });
  const wide = layout(1280, 720, { ...DEFAULTS, width: 1 });
  assert.ok(narrow.maxChars < wide.maxChars);
  const left = subtitlePosition(1000, 500, { ...DEFAULTS, x: 0.5, width: 0.4, align: "left" });
  assert.equal(left.anchor, 1);
  assert.equal(left.x, 300);
  assert.equal(left.y, 450);
  assert.ok(Math.abs(left.left - 300) < 1e-9);
  assert.equal(left.right, 700);
  const right = subtitlePosition(1000, 500, { ...DEFAULTS, x: 0.5, width: 0.4, align: "right" });
  assert.equal(right.anchor, 3);
  assert.equal(right.x, 700);
  assert.equal(right.y, 450);
  assert.equal(right.left, 300);
  assert.equal(right.right, 700);
});
