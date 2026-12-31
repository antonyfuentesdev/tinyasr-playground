import assert from "node:assert/strict";
import test from "node:test";
import { scoreTranscript } from "../src/wer.ts";

test("perfect match is zero WER", () => {
  const result = scoreTranscript("Hello, world!", "hello world");
  assert.equal(result.wer, 0);
  assert.equal(result.substitutions, 0);
});

test("counts substitutions, deletions, and insertions", () => {
  const result = scoreTranscript("the quick brown fox", "the slow fox jumps");
  assert.equal(result.substitutions, 1);
  assert.equal(result.deletions, 1);
  assert.equal(result.insertions, 1);
  assert.equal(result.wer, 3 / 4);
  assert.equal(result.diff.filter((item) => item.op === "equal").length, 2);
});
