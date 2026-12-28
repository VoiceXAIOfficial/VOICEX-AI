import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, layout, placement, resizeSubtitleBox, subtitlePosition } from "../public/subtitle-layout.js";

test("legacy subtitle choices keep their defaults and gain editable appearance settings", () => {
  assert.deepEqual(placement("0.5", "0.95", "medium"), DEFAULTS);
});

test("subtitle width and alignment are normalized", () => {
  assert.deepEqual(placement("0.9", "0.5", "large", "0.4", "right"), {
    x: 0.9,
    y: 0.5,
    size: "large",
    width: 0.4,
    align: "right",
  });
  assert.equal(placement("0.5", "0.5", "medium", "2", "justify").width, 1);
  assert.equal(placement("0.5", "0.5", "medium", "0", "justify").align, "center");
});

test("subtitle box stays inside portrait and landscape frame bounds", () => {
  for (const [width, height] of [[720, 1280], [1920, 1080]]) {
    const at = layout(width, height, { ...DEFAULTS, x: 1, y: 0, width: 1 });
    assert.equal(at.x, 0.5);
    assert.ok(at.y > 0);
    assert.ok(at.y < 1);
    assert.equal(at.boxWidth, 1);
  }
});

test("subtitle resize handles preserve the opposite edge and stay within the video", () => {
  const start = { ...DEFAULTS, x: 0.5, width: 0.5, size: "large" };
  const left = resizeSubtitleBox(start, "left", -0.5);
  assert.equal(left.x, 0.375);
  assert.equal(left.width, 0.75);
  assert.equal(left.x + left.width / 2, 0.75);
  assert.equal(left.size, "large");

  const right = resizeSubtitleBox(start, "right", 0.5);
  assert.equal(right.x, 0.625);
  assert.equal(right.width, 0.75);
  assert.equal(right.x - right.width / 2, 0.25);
  assert.equal(right.size, "large");

  const narrow = resizeSubtitleBox(start, "left", 1);
  assert.ok(Math.abs(narrow.width - 0.08) < 1e-9);
  assert.ok(narrow.x - narrow.width / 2 >= 0);
  assert.ok(narrow.x + narrow.width / 2 <= 1);
});

test("narrow subtitle boxes wrap more tightly and alignment uses matching anchors", () => {
  const narrow = layout(1280, 720, { ...DEFAULTS, width: 0.2 });
  const wide = layout(1280, 720, { ...DEFAULTS, width: 1 });
  assert.ok(narrow.maxChars < wide.maxChars);
  assert.deepEqual(subtitlePosition(1000, 500, { ...DEFAULTS, x: 0.5, width: 0.4, align: "left" }), {
    anchor: 1,
    x: 300,
    y: 475,
    left: 300,
    right: 700,
  });
  assert.deepEqual(subtitlePosition(1000, 500, { ...DEFAULTS, x: 0.5, width: 0.4, align: "right" }), {
    anchor: 3,
    x: 700,
    y: 475,
    left: 300,
    right: 700,
  });
});
