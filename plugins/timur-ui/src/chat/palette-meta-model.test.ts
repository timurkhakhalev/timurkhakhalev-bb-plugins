import { test } from "node:test";
import assert from "node:assert/strict";
import { paletteMetaOf } from "./palette-meta-model.ts";

test("reads project and age from the row props", () => {
  const props = { children: { props: { row: { projectName: "bb-plugins", relativeTime: "3h" } } } };
  assert.deepEqual(paletteMetaOf(props), { project: "bb-plugins", age: "3h" });
});

test("keeps whichever half is present", () => {
  assert.deepEqual(paletteMetaOf({ children: { props: { row: { projectName: null, relativeTime: "2d" } } } }), {
    project: null,
    age: "2d",
  });
});

test("null for other shapes", () => {
  assert.equal(paletteMetaOf(undefined), null);
  assert.equal(paletteMetaOf({ children: "Show more" }), null);
  assert.equal(paletteMetaOf({ children: { props: { row: { projectName: "", relativeTime: "" } } } }), null);
});
