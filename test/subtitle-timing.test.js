import test from "node:test";
import assert from "node:assert/strict";
import { toCues } from "../src/pipeline.js";

test("narrow subtitle wrapping keeps the original line time interval", () => {
  const cues = toCues([{ my: "မင်္ဂလာပါကမ္ဘာ", dubStart: 5, dubEnd: 15 }], 2);
  assert.ok(cues.length > 1);
  assert.equal(cues[0].start, 5);
  assert.equal(cues.at(-1).end, 15);
  for (let i = 1; i < cues.length; i++) assert.equal(cues[i - 1].end, cues[i].start);
});
