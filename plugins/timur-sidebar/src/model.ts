// Pure grouping for the sidebar: pinned threads, then one folder per project
// with its root threads newest first, split into visible and Hidden.

export interface ThreadLike {
  id: string;
  projectId: string;
  parentThreadId: string | null;
  status: string;
  queuedWork: string;
  hasPendingInteraction: boolean;
  isUnread: boolean;
  isPinned: boolean;
  pinnedAt: number | null;
  pinSortKey: string | null;
  isArchived: boolean;
  isHidden: boolean;
  createdAt: number;
  latestAttentionAt: number;
  experimental_statusChangedAt: number;
  /** Live work counts; background jobs keep a thread active after its turn ends. */
  activity?: { workflows: number; backgroundAgents: number; backgroundCommands: number };
}

export interface ProjectLike {
  id: string;
}

export interface Row<T extends ThreadLike> {
  thread: T;
  /** Every live descendant, newest first. */
  children: T[];
  activityAt: number;
}

export interface Folder<T extends ThreadLike, P extends ProjectLike> {
  project: P;
  visible: Row<T>[];
  hidden: Row<T>[];
  activityAt: number;
}

export interface Layout<T extends ThreadLike, P extends ProjectLike> {
  pinned: Row<T>[];
  folders: Folder<T, P>[];
}

export interface LayoutOptions {
  now: number;
  /** 0 turns automatic hiding off. */
  autoHideDays: number;
  /** threadId → when it was hidden by hand; negative: shown by hand at -value. */
  hidden: Readonly<Record<string, number>>;
  activeThreadId: string | null;
}

const DAY = 86_400_000;
const BUSY = new Set(["starting", "active", "stopping"]);

export function activityOf(t: ThreadLike): number {
  return Math.max(t.createdAt, t.latestAttentionAt || 0, t.experimental_statusChangedAt || 0);
}

function needsEye(t: ThreadLike): boolean {
  return t.isUnread || isThreadActive(t);
}

/** Whether a row belongs on the Hidden shelf. */
export function isRowHidden(row: Row<ThreadLike>, opts: LayoutOptions): boolean {
  const all = [row.thread, ...row.children];
  if (row.thread.isPinned) return false;
  if (all.some((t) => needsEye(t) || t.id === opts.activeThreadId)) return false;
  const mark = opts.hidden[row.thread.id];
  // New activity after hiding brings the thread back.
  if (mark !== undefined && mark > 0 && mark >= row.activityAt) return true;
  // Showing a thread by hand restarts its idle clock.
  const since = mark !== undefined && mark < 0 ? Math.max(row.activityAt, -mark) : row.activityAt;
  return opts.autoHideDays > 0 && opts.now - since > opts.autoHideDays * DAY;
}

function pinOrder(a: ThreadLike, b: ThreadLike): number {
  if (a.pinSortKey && b.pinSortKey) return a.pinSortKey < b.pinSortKey ? -1 : a.pinSortKey > b.pinSortKey ? 1 : 0;
  if (a.pinSortKey) return -1;
  if (b.pinSortKey) return 1;
  return (a.pinnedAt ?? 0) - (b.pinnedAt ?? 0);
}

export function buildLayout<T extends ThreadLike, P extends ProjectLike>(
  threads: readonly T[],
  projects: readonly P[],
  opts: LayoutOptions,
): Layout<T, P> {
  const live = threads.filter((t) => !t.isHidden && !t.isArchived);
  const byId = new Map(live.map((t) => [t.id, t]));
  const rootOf = (t: T): T => {
    let cur = t;
    const seen = new Set<string>();
    while (cur.parentThreadId && byId.has(cur.parentThreadId) && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parentThreadId)!;
    }
    return cur;
  };

  const rows = new Map<string, Row<T>>();
  for (const t of live) {
    const root = rootOf(t);
    let row = rows.get(root.id);
    if (!row) {
      row = { thread: root, children: [], activityAt: activityOf(root) };
      rows.set(root.id, row);
    }
    if (t !== root) {
      row.children.push(t);
      row.activityAt = Math.max(row.activityAt, activityOf(t));
    }
  }
  for (const row of rows.values()) row.children.sort((a, b) => activityOf(b) - activityOf(a));

  const pinned: Row<T>[] = [];
  const perProject = new Map<string, Row<T>[]>();
  for (const row of rows.values()) {
    if (row.thread.isPinned) {
      pinned.push(row);
      continue;
    }
    const list = perProject.get(row.thread.projectId) ?? [];
    list.push(row);
    perProject.set(row.thread.projectId, list);
  }
  pinned.sort((a, b) => pinOrder(a.thread, b.thread));

  const folders = projects.map((project) => {
    const list = (perProject.get(project.id) ?? []).sort((a, b) => b.activityAt - a.activityAt);
    const visible: Row<T>[] = [];
    const hidden: Row<T>[] = [];
    for (const row of list) (isRowHidden(row, opts) ? hidden : visible).push(row);
    return { project, visible, hidden, activityAt: list[0]?.activityAt ?? 0 };
  });
  return { pinned, folders };
}

/** How many rows an open folder shows: the limit, stretched to keep the open thread in view. */
export function visibleCount(rows: readonly Row<ThreadLike>[], limit: number, activeThreadId: string | null): number {
  if (rows.length <= limit) return rows.length;
  const activeIndex = rows.findIndex(
    (r) => r.thread.id === activeThreadId || r.children.some((c) => c.id === activeThreadId),
  );
  return Math.max(limit, activeIndex + 1);
}

export function relativeAge(from: number, now: number): string {
  const s = Math.max(0, Math.round((now - from) / 1000));
  if (s < 60) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d`;
  const w = Math.round(d / 7);
  if (d < 30) return `${w}w`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo}mo`;
  return `${Math.round(d / 365)}y`;
}

/** Whether a thread is doing something now: running, background jobs, waiting on you, or queued work. */
export function isThreadActive(t: ThreadLike): boolean {
  const a = t.activity;
  const background = !!a && a.workflows + a.backgroundAgents + a.backgroundCommands > 0;
  return BUSY.has(t.status) || background || t.hasPendingInteraction || t.queuedWork !== "none";
}

/** Live active threads across every project, sub-threads included, newest first. */
export function activeThreads<T extends ThreadLike>(threads: readonly T[]): T[] {
  return threads
    .filter((t) => !t.isHidden && !t.isArchived && isThreadActive(t))
    .sort((a, b) => b.createdAt - a.createdAt);
}
