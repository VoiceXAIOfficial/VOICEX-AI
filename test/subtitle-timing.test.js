import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS } from "../public/subtitle-layout.js";
import { buildSubtitleTracks, toCues } from "../src/pipeline.js";

test("narrow subtitle wrapping keeps the original line time interval", () => {
  const cues = toCues([{ my: "မင်္ဂလာပါကမ္ဘာ", dubStart: 5, dubEnd: 15 }], 2);
  assert.ok(cues.length > 1);
  assert.equal(cues[0].start, 5);
  assert.equal(cues.at(-1).end, 15);
  for (let i = 1; i < cues.length; i++) assert.equal(cues[i - 1].end, cues[i].start);
});

test("subtitle box height controls cue rows without changing subtitle timing", () => {
  const line = [{ my: "မင်္ဂလာပါကမ္ဘာ", dubStart: 5, dubEnd: 15 }];
  const oneRow = toCues(line, 2, 1);
  const threeRows = toCues(line, 2, 3);
  assert.ok(oneRow.length > threeRows.length);
  assert.equal(oneRow[0].start, 5);
  assert.equal(oneRow.at(-1).end, 15);
  assert.equal(threeRows[0].start, 5);
  assert.equal(threeRows.at(-1).end, 15);
});

test("ASS export matches box geometry, Noto Myanmar, position, size, and text alignment", () => {
  const tracks = buildSubtitleTracks(
    [{ my: "မင်္ဂလာပါ", dubStart: 1, dubEnd: 3 }],
    1000,
    1000,
    { ...DEFAULTS, x: 0.5, y: 0.5, width: 0.8, height: 0.4, fontScale: 1.5, align: "right", position: "middle" },
  );
  assert.match(tracks.ass, /Style: D,Noto Sans Myanmar,181,&H00FFFFFF,&H00000000,&H80000000,0,1,7,1,2,0,0,0,1/);
  assert.ok(tracks.ass.includes("\\an6\\pos(900,500)\\clip(100,300,900,700)"));
  assert.match(tracks.ass, /မင်္ဂလာပါ/);
  assert.match(tracks.srt, /00:00:01,000 --> 00:00:03,000/);
});

test("hiding the subtitle overlay leaves SRT and timing data intact", () => {
  const tracks = buildSubtitleTracks(
    [{ my: "မြန်မာစာတန်း", dubStart: 2, dubEnd: 4 }],
    1280,
    720,
    { ...DEFAULTS, visible: false },
  );
  assert.match(tracks.srt, /မြန်မာစာတန်း/);
  assert.match(tracks.vtt, /မြန်မာစာတန်း/);
  assert.doesNotMatch(tracks.ass, /Dialogue:/);
});
