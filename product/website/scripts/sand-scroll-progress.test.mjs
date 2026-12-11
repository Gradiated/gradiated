import test from "node:test";
import assert from "node:assert/strict";
import { SAND_PROGRESS } from "../src/components/articles/sand/runtime/scroll-progress.js";
const { progressAt } = SAND_PROGRESS;
const bounds = [
  { start: 100, end: 200 },
  { start: 400, end: 500 },
  { start: 700, end: 800 },
  { start: 1000, end: 2100 },
  { start: 2400, end: 2500 },
];

test("each step lands as its text reaches the line", () => {
  assert.equal(progressAt(bounds, 100), 0);
  assert.equal(progressAt(bounds, 400), 1);
  assert.equal(progressAt(bounds, 700), 2);
  assert.equal(progressAt(bounds, 1000), 3);
});

test("an opening step holds through its text, like the rest", () => {
  const long = [
    { start: 100, end: 600 },
    { start: 700, end: 800 },
  ];
  assert.equal(progressAt(long, 500), 0);
  assert.equal(progressAt(long, 600), 0);
  assert.equal(progressAt(long, 650), 0.5);
});

test("a long passage stays on its illustration through its final line", () => {
  assert.equal(progressAt(bounds, 1600), 3);
  assert.equal(progressAt(bounds, 2099), 3);
  assert.equal(progressAt(bounds, 2100), 3);
});

test("transitions occupy the gap between passages and reverse identically", () => {
  assert.equal(progressAt(bounds, 2250), 3.5);
  assert.equal(progressAt(bounds, 2399), 3 + 299 / 300);
  assert.equal(progressAt(bounds, 2400), 4);
  assert.equal(progressAt(bounds, 2250), 3.5);
});

test("the final illustration is held through the closing text", () => {
  assert.equal(progressAt(bounds, 10000), 4);
  assert.equal(progressAt([], 100), 0);
});
