// node --experimental-strip-types --test file-open-menu.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { iconFor, isTargetList, openInElement, openInTargets, parseAssetIcons, revealLabel } from "./file-open-menu-model.ts";

const noop = () => {};
const item = (key: string, label: string) => ({ key, props: { onSelect: noop, children: label } });
// Shape of bb's QL(): Sub[SubTrigger("Open in"), SubContent(items)].
const openIn = {
  key: "open-in",
  props: { children: [{ key: null, props: { children: "Open in" } }, { key: null, props: { children: [item("open-target:vscode", "Open in VS Code"), item("open-target:finder", "Open in Finder")] } }] },
};

test("finds the Open in submenu and its targets", () => {
  const menu = [openIn, { key: "copy-separator", props: {} }, item("copy-path", "Copy file path")];
  const targets = openInTargets(openInElement(menu));
  assert.deepEqual(targets.map((t) => [t.id, t.label]), [["vscode", "Open in VS Code"], ["finder", "Open in Finder"]]);
  assert.equal(openInElement([item("copy-path", "Copy file path")]), null);
});

test("only Finder moves to the top level", () => {
  assert.equal(revealLabel({ id: "finder", label: "Open in Finder", onSelect: noop }), "Reveal in Finder");
  assert.equal(revealLabel({ id: "vscode", label: "Open in VS Code", onSelect: noop }), null);
});

test("icons: Finder artwork, host icon, symbol fallbacks", () => {
  assert.deepEqual(iconFor("finder", { kind: "symbol", name: "file-manager" }), { kind: "builtin", name: "finder" });
  assert.deepEqual(iconFor("intellij-idea", { kind: "builtin", name: "intellij" }), { kind: "builtin", name: "intellij" });
  assert.deepEqual(iconFor("default-app", undefined), { kind: "symbol", name: "default-app" });
  assert.deepEqual(iconFor("zed", undefined), { kind: "builtin", name: "zed" });
});

test("parses hashed asset names, including dashes in name and hash", () => {
  const src = "aO=`/assets/vscode-insiders-Bx9NvRY3.png`,b=`/assets/zed-C-eVD5h3.png`,c=`/assets/webstorm-DjVY7YaC.svg`,d=`/assets/x.js`";
  const map = parseAssetIcons(src);
  assert.equal(map.get("vscode-insiders"), "/assets/vscode-insiders-Bx9NvRY3.png");
  assert.equal(map.get("zed"), "/assets/zed-C-eVD5h3.png");
  assert.equal(map.get("webstorm"), "/assets/webstorm-DjVY7YaC.svg");
  assert.equal(map.size, 3);
});

test("recognizes bb open-target lists", () => {
  assert.ok(isTargetList([{ id: "vscode", label: "VS Code", capabilities: {} }]));
  assert.ok(!isTargetList([]));
  assert.ok(!isTargetList([{ id: "x" }]));
});
