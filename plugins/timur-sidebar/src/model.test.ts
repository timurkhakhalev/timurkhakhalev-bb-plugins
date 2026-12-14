import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLayout, visibleCount, type ThreadLike } from "./model.ts";

const DAY = 86_400_000;
const NOW = 100 * DAY;

function t(id: string, over: Partial<ThreadLike> = {}): ThreadLike {
  return {
    id,
    projectId: "p1",
    parentThreadId: null,
    status: "idle",
    queuedWork: "none",
    hasPendingInteraction: false,
    isUnread: false,
    isPinned: false,
    pinnedAt: null,
    pinSortKey: null,
    isArchived: false,
    isHidden: false,
    createdAt: NOW - DAY,
    latestAttentionAt: 0,
    experimental_statusChangedAt: 0,
    ...over,
  };
}
const opts = (over = {}) => ({ now: NOW, autoHideDays: 7, hidden: {}, activeThreadId: null, ...over });
const ids = (rows: { thread: { id: string } }[]) => rows.map((r) => r.thread.id);

test("groups roots per project newest first, children folded into the root", () => {
  const layout = buildLayout(
    [
      t("a", { createdAt: NOW - 3 * DAY }),
      t("b", { createdAt: NOW - 2 * DAY }),
      t("a1", { parentThreadId: "a", createdAt: NOW - 1000 }),
      t("c", { projectId: "p2" }),
    ],
    [{ id: "p1" }, { id: "p2" }],
    opts(),
  );
  assert.deepEqual(ids(layout.folders[0]!.visible), ["a", "b"]);
  assert.deepEqual(layout.folders[0]!.visible[0]!.children.map((c) => c.id), ["a1"]);
  assert.deepEqual(ids(layout.folders[1]!.visible), ["c"]);
});

test("pinned rows leave their folder and are never hidden", () => {
  const layout = buildLayout(
    [t("a", { isPinned: true, pinnedAt: 1, createdAt: 0 }), t("b")],
    [{ id: "p1" }],
    opts({ hidden: { a: NOW } }),
  );
  assert.deepEqual(ids(layout.pinned), ["a"]);
  assert.deepEqual(ids(layout.folders[0]!.visible), ["b"]);
});

test("manual hide holds until new activity", () => {
  const hidden = { a: NOW - DAY / 2 };
  let layout = buildLayout([t("a")], [{ id: "p1" }], opts({ hidden }));
  assert.deepEqual(ids(layout.folders[0]!.hidden), ["a"]);
  layout = buildLayout([t("a", { latestAttentionAt: NOW - 1000 })], [{ id: "p1" }], opts({ hidden }));
  assert.deepEqual(ids(layout.folders[0]!.visible), ["a"]);
});

test("auto hide after idle days, unless the thread needs attention or is open", () => {
  const old = { createdAt: NOW - 10 * DAY };
  const project = [{ id: "p1" }];
  assert.deepEqual(ids(buildLayout([t("a", old)], project, opts()).folders[0]!.hidden), ["a"]);
  assert.deepEqual(ids(buildLayout([t("a", old)], project, opts({ autoHideDays: 0 })).folders[0]!.visible), ["a"]);
  assert.deepEqual(ids(buildLayout([t("a", { ...old, isUnread: true })], project, opts()).folders[0]!.visible), ["a"]);
  assert.deepEqual(ids(buildLayout([t("a", old)], project, opts({ activeThreadId: "a" })).folders[0]!.visible), ["a"]);
});

test("showing an auto-hidden thread restarts its idle clock", () => {
  const old = { createdAt: NOW - 10 * DAY };
  const layout = buildLayout([t("a", old)], [{ id: "p1" }], opts({ hidden: { a: -(NOW - DAY) } }));
  assert.deepEqual(ids(layout.folders[0]!.visible), ["a"]);
});

test("archived and helper threads are left out", () => {
  const layout = buildLayout([t("a", { isArchived: true }), t("b", { isHidden: true })], [{ id: "p1" }], opts());
  assert.equal(layout.folders[0]!.visible.length + layout.folders[0]!.hidden.length, 0);
});

test("visibleCount stretches to the open thread", () => {
  const rows = buildLayout(
    Array.from({ length: 8 }, (_, i) => t(`t${i}`, { createdAt: NOW - i * 1000 })),
    [{ id: "p1" }],
    opts(),
  ).folders[0]!.visible;
  assert.equal(visibleCount(rows, 5, null), 5);
  assert.equal(visibleCount(rows, 5, "t6"), 7);
  assert.equal(visibleCount(rows.slice(0, 3), 5, null), 3);
});

test("activeThreads: running, waiting or queued threads across projects, newest first", async () => {
  const { activeThreads } = await import("./model.ts");
  const list = activeThreads([
    t("idle"),
    t("run", { status: "active", createdAt: NOW - 3 * DAY }),
    t("ask", { hasPendingInteraction: true, projectId: "p2", createdAt: NOW - 1000 }),
    t("queue", { queuedWork: "pending", parentThreadId: "run" }),
    t("arch", { status: "active", isArchived: true }),
    t("unread", { isUnread: true }),
    t("bg", { activity: { workflows: 0, backgroundAgents: 0, backgroundCommands: 1 }, createdAt: NOW - 2 * DAY }),
    t("quiet", { activity: { workflows: 0, backgroundAgents: 0, backgroundCommands: 0 } }),
  ]);
  assert.deepEqual(list.map((x) => x.id), ["ask", "queue", "bg", "run"]);
});
