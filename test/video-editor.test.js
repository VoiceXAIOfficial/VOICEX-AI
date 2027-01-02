import test from "node:test";
import assert from "node:assert/strict";
import { MAX_BLUR_REGIONS, normalizeBlurRegions, videoFilterGraph } from "../public/video-editor.js";

test("blur regions are clamped to the frame with safe strength values", () => {
  assert.deepEqual(normalizeBlurRegions([{ x: 2, y: -1, width: 0.4, height: 0.3, strength: 99 }]), [
    { x: 0.6, y: 0, width: 0.4, height: 0.3, strength: 40 },
  ]);
});

test("normalization limits blur region count and returns no regions for invalid input", () => {
  assert.equal(normalizeBlurRegions(Array.from({ length: MAX_BLUR_REGIONS + 1 }, () => ({}))).length, MAX_BLUR_REGIONS);
  assert.deepEqual(normalizeBlurRegions("not an array"), []);
});

test("video graph overlays only cropped blur patches and supports multiple regions", () => {
  const graph = videoFilterGraph(1000, 500, [
    { x: 0.1, y: 0.2, width: 0.3, height: 0.4, strength: 8 },
    { x: 0.6, y: 0.1, width: 0.2, height: 0.2, strength: 16 },
  ], true);
  assert.match(graph, /scale=1000:500,setsar=1,split=3\[base0\]\[source0\]\[source1\]/);
  assert.match(graph, /\[source0\]crop=300:200:100:100,gblur=sigma=8:steps=2\[blur0\]/);
  assert.match(graph, /\[base0\]\[blur0\]overlay=100:100:shortest=1\[base1\]/);
  assert.match(graph, /\[source1\]crop=200:100:600:50,gblur=sigma=16:steps=2\[blur1\]/);
  assert.match(graph, /\[base1\]\[blur1\]overlay=600:50:shortest=1\[base2\]/);
  assert.match(graph, /\[base2\]ass=subtitles\.ass,format=yuv420p\[video\]/);
});

test("no blur areas preserve the original scaled video and subtitle option", () => {
  assert.equal(videoFilterGraph(640, 360, [], false), "[0:v:0]scale=640:360,setsar=1[base0];[base0]format=yuv420p[video]");
});
