// node --experimental-strip-types --test thread-switcher.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { clampMaxAgeHours, clampSize, formatAge, lastActivityAt, monogramColor, monogramLetter, parseVisits, pruneVisits, recordVisit, removeVisit, stepIndex } from "./thread-switcher-model.ts";

const HOUR = 60 * 60 * 1000;

test("parse: junk and duplicates dropped", () => {
  assert.deepEqual(parseVisits(null), []);
  assert.deepEqual(parseVisits("{"), []);
  assert.deepEqual(parseVisits('{"id":"a"}'), []);
  assert.deepEqual(
    parseVisits(JSON.stringify([{ id: "a", at: 2 }, { id: "a", at: 1 }, { id: 3, at: 1 }, null, { id: "b", at: "x" }, { id: "c", at: 1 }])),
    [{ id: "a", at: 2 }, { id: "c", at: 1 }],
  );
});

test("record: moves to front, cut to size", () => {
  const visits = [{ id: "a", at: 1 }, { id: "b", at: 2 }, { id: "c", at: 3 }];
  assert.deepEqual(recordVisit(visits, "c", 9, 3), [{ id: "c", at: 9 }, { id: "a", at: 1 }, { id: "b", at: 2 }]);
  assert.deepEqual(recordVisit(visits, "d", 9, 2), [{ id: "d", at: 9 }, { id: "a", at: 1 }]);
  assert.deepEqual(removeVisit(visits, "b").map((v) => v.id), ["a", "c"]);
});

test("prune: age, gone threads, open thread kept", () => {
  const now = 100 * HOUR;
  const visits = [{ id: "open", at: 0 }, { id: "fresh", at: now - 2 * HOUR }, { id: "old", at: now - 4 * HOUR }, { id: "gone", at: now }];
  const alive = new Set(["fresh", "old"]);
  assert.deepEqual(
    pruneVisits(visits, { now, maxAgeHours: 3, size: 10, alive, keep: "open" }).map((v) => v.id),
    ["open", "fresh"],
  );
  // age limit off, liveness unknown
  assert.deepEqual(
    pruneVisits(visits, { now, maxAgeHours: 0, size: 3, alive: null, keep: null }).map((v) => v.id),
    ["open", "fresh", "old"],
  );
});

test("monogram: matches bb-sidebar", () => {
  assert.equal(monogramLetter("bb-plugins"), "P");
  assert.equal(monogramLetter("bb-sidebar"), "S");
  assert.equal(monogramLetter("homelab"), "H");
  assert.equal(monogramLetter("@scope/kit-consulting"), "K");
  assert.equal(monogramLetter("bb"), "B");
  assert.equal(monogramLetter("--"), "#");
  // homelab is pink (monogram-5) in the sidebar
  assert.equal(monogramColor("homelab"), 5);
});

test("clamps and wrap-around", () => {
  assert.equal(clampSize(undefined), 12);
  assert.equal(clampSize(1), 2);
  assert.equal(clampSize(500), 50);
  assert.equal(clampMaxAgeHours(-1), 0);
  assert.equal(clampMaxAgeHours("7"), 3);
  assert.equal(clampMaxAgeHours(0.5), 0.5);
  assert.equal(stepIndex(0, -1, 4), 3);
  assert.equal(stepIndex(3, 1, 4), 0);
  assert.equal(stepIndex(0, 1, 0), 0);
});

test("formatAge: compact buckets", () => {
  const now = 1_000 * HOUR;
  assert.equal(formatAge(now - 30_000, now), "now");
  assert.equal(formatAge(now + 5_000, now), "now");
  assert.equal(formatAge(now - 5 * 60_000, now), "5m");
  assert.equal(formatAge(now - 3 * HOUR, now), "3h");
  assert.equal(formatAge(now - 50 * HOUR, now), "2d");
  assert.equal(formatAge(now - 15 * 24 * HOUR, now), "2w");
  assert.equal(formatAge(now - 400 * 24 * HOUR, now), "1y");
});

test("lastActivityAt: status change, else updatedAt", () => {
  assert.equal(lastActivityAt({ experimental_statusChangedAt: 5, updatedAt: 9 }), 5);
  assert.equal(lastActivityAt({ experimental_statusChangedAt: 0, updatedAt: 9 }), 9);
});
