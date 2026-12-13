// Thread rows: a root thread as a two-line card, its sub-threads under it.
// Rows are memoized: bb keeps a thread object's identity while it is
// unchanged, so an update re-renders only the rows whose threads changed.
import { createContext, memo, useContext, useState, type ReactNode } from "react";
import {
  ThreadTitle,
  experimental_Icon as Icon,
  experimental_ProviderIcon as ProviderIcon,
  experimental_ThreadActionsContextMenu as ThreadActionsContextMenu,
  experimental_ThreadActionsMenu as ThreadActionsMenu,
  experimental_resolveThreadStatus as resolveThreadStatus,
  experimental_useProviders as useProviders,
  experimental_useSidebarThreadSplit as useSidebarThreadSplit,
  useSidebarThreadDraft,
  useSidebarThreadRowStatus,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { useNow } from "./clock";
import { activityOf, relativeAge, type Row } from "./model";
import { ProjectIcon } from "./ProjectIcon";
import { SwipeRow, type SwipeAction } from "./SwipeRow";
import { FADE, ROW, TONE_BG, Collapse, StatusMark, ToneBar, cx, providerTint, toneOf, workingStyle, type Tone } from "./ui";

type T = PluginSidebarThread;
export type Provider = ReturnType<typeof useProviders>["providers"][number];

/** List-wide values that rarely change; kept out of row props so memo holds. */
export interface RowEnv {
  /** Stable; closes the mobile drawer. */
  onNavigate(): void;
  /** Show the machine only when threads run on more than one. */
  showHost: boolean;
  providers: ReadonlyMap<string, Provider>;
  /** Stable row actions for swipe. */
  act: RowActions;
}
export interface RowActions {
  setPinned(threadId: string, pinned: boolean): void;
  setHidden(threadIds: readonly string[], hidden: boolean): void;
  archive(threadId: string): void;
}
const noop = () => {};
export const RowEnvContext = createContext<RowEnv>({
  onNavigate: noop,
  showHost: false,
  providers: new Map(),
  act: { setPinned: noop, setHidden: noop, archive: noop },
});

interface ThreadRowsProps {
  row: Row<T>;
  activeThreadId: string | null;
  indent?: boolean;
  dimmed?: boolean;
  /** Leading project icon, for rows outside their project's folder. */
  icon?: { projectId: string; personal: boolean };
}

const holds = (row: Row<T>, id: string | null) =>
  id !== null && (row.thread.id === id || row.children.some((c) => c.id === id));

function sameRows(a: ThreadRowsProps, b: ThreadRowsProps) {
  return (
    a.row.thread === b.row.thread &&
    a.row.activityAt === b.row.activityAt &&
    a.row.children.length === b.row.children.length &&
    a.row.children.every((c, i) => c === b.row.children[i]) &&
    // Only the rows the active thread enters or leaves re-render on navigation.
    (holds(a.row, a.activeThreadId) ? a.activeThreadId : null) ===
      (holds(b.row, b.activeThreadId) ? b.activeThreadId : null) &&
    a.indent === b.indent &&
    a.dimmed === b.dimmed &&
    a.icon?.projectId === b.icon?.projectId &&
    a.icon?.personal === b.icon?.personal
  );
}

/** A root thread as a two-line card, plus its sub-threads when unfolded. */
export const ThreadRows = memo(function ThreadRows({ row, activeThreadId, indent, dimmed, icon }: ThreadRowsProps) {
  const holdsActive = row.children.some((c) => c.id === activeThreadId);
  const [childrenOpen, setChildrenOpen] = useState(holdsActive);
  // Navigating into a sub-thread unfolds its parent.
  const [prevHolds, setPrevHolds] = useState(holdsActive);
  if (holdsActive !== prevHolds) {
    setPrevHolds(holdsActive);
    if (holdsActive) setChildrenOpen(true);
  }
  return (
    <div className="relative flex flex-col">
      <ThreadCard
        row={row}
        active={row.thread.id === activeThreadId}
        hiddenChildren={childrenOpen ? [] : row.children}
        indent={indent}
        dimmed={dimmed}
        leading={icon && <ProjectIcon projectId={icon.projectId} personal={icon.personal} />}
        childrenOpen={childrenOpen}
        onToggleChildren={() => setChildrenOpen((v) => !v)}
      />
      {row.children.length > 0 && (
        <Collapse open={childrenOpen}>
          <div className={cx("my-0.5 flex flex-col gap-0.5 border-l border-border pl-1.5", indent ? "ml-[38px]" : "ml-[14px]")}>
            {row.children.map((child) => (
              <ChildRow key={child.id} thread={child} active={child.id === activeThreadId} dimmed={dimmed} />
            ))}
          </div>
        </Collapse>
      )}
    </div>
  );
}, sameRows);

function useRowState(thread: T, hiddenChildren: readonly T[], active: boolean) {
  const { onNavigate } = useContext(RowEnvContext);
  const { splitProps } = useSidebarThreadSplit(thread.id);
  const { hasUnsubmittedDraft } = useSidebarThreadDraft(thread.id);
  const rowStatus = useSidebarThreadRowStatus(thread.id);
  const [menuOpen, setMenuOpen] = useState(false);
  const status = resolveThreadStatus({ thread, hiddenThreads: hiddenChildren, hasUnsubmittedDraft, rowStatus });
  const anchor = (
    <a
      href={thread.href}
      {...splitProps}
      onClick={onNavigate}
      data-sidebar-thread-shortcut-target=""
      data-sidebar-thread-id={thread.id}
      aria-label={thread.displayTitle}
      aria-current={active ? "page" : undefined}
      className="absolute inset-0 rounded-md outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
    />
  );
  return { status, menuOpen, setMenuOpen, anchor };
}

const rowClass = (active: boolean, dimmed: boolean | undefined, tone: Tone) =>
  cx(
    "group/row relative select-none rounded-md [-webkit-touch-callout:none] active:bg-sidebar-accent",
    FADE,
    active
      ? "bg-sidebar-accent text-sidebar-accent-foreground"
      : cx("text-sidebar-foreground", tone ? TONE_BG[tone] : "[@media(hover:hover)]:hover:bg-sidebar-accent"),
    dimmed && !active && !tone && "opacity-60 hover:opacity-100",
  );

function Age({ at }: { at: number }) {
  return <>{relativeAge(at, useNow())}</>;
}

/** Age, or bb's status glyph when there is one; crossfades to the actions menu on hover. */
function Trailing({
  thread,
  status,
  activityAt,
  menuOpen,
  setMenuOpen,
}: {
  thread: T;
  status: ReturnType<typeof resolveThreadStatus>;
  activityAt: number;
  menuOpen: boolean;
  setMenuOpen(open: boolean): void;
}) {
  const showGlyph = status.indicator !== "none" || status.rowStatus !== null;
  return (
    <span className="relative flex h-5 min-w-5 shrink-0 items-center justify-end">
      <span
        className={cx(
          "pointer-events-none flex items-center text-xs tabular-nums text-muted-foreground transition-opacity duration-150",
          menuOpen ? "opacity-0" : "group-has-[:focus-visible]/row:opacity-0 [@media(hover:hover)]:group-hover/row:opacity-0",
        )}
      >
        {showGlyph ? (
          <span className="flex size-5 items-center justify-center" aria-label={status.label ?? undefined}>
            <StatusMark status={status} compact />
          </span>
        ) : (
          <Age at={activityAt || thread.createdAt} />
        )}
      </span>
      <span
        className={cx(
          "absolute right-0 flex transition-opacity duration-150 [[data-touch]_&]:hidden",
          menuOpen
            ? "opacity-100"
            : "pointer-events-none opacity-0 group-has-[:focus-visible]/row:pointer-events-auto group-has-[:focus-visible]/row:opacity-100 [@media(hover:hover)]:group-hover/row:pointer-events-auto [@media(hover:hover)]:group-hover/row:opacity-100",
        )}
      >
        <ThreadActionsMenu
          thread={thread}
          onOpenChange={setMenuOpen}
          align="start"
          trigger={(triggerProps) => (
            <button
              type="button"
              {...triggerProps}
              aria-label="Thread actions"
              className={cx(
                triggerProps.className,
                "relative z-10 -mr-0.5 flex size-5 items-center justify-center rounded text-muted-foreground outline-none transition-colors duration-150 [@media(hover:hover)]:hover:bg-muted hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-ring",
              )}
            >
              <Icon name="MoreHorizontal" fallback="More" className="size-3.5" aria-hidden />
            </button>
          )}
        />
      </span>
    </span>
  );
}

function ThreadCard({
  row,
  active,
  hiddenChildren,
  indent,
  dimmed,
  leading,
  childrenOpen,
  onToggleChildren,
}: {
  row: Row<T>;
  active: boolean;
  hiddenChildren: readonly T[];
  indent?: boolean;
  dimmed?: boolean;
  leading?: ReactNode;
  childrenOpen: boolean;
  onToggleChildren(): void;
}) {
  const { thread, children } = row;
  const { status, menuOpen, setMenuOpen, anchor } = useRowState(thread, hiddenChildren, active);
  const { showHost, providers, act } = useContext(RowEnvContext);
  const provider = providers.get(thread.providerId) ?? null;
  const branch = thread.environment?.branchName ?? null;
  const tone = toneOf(status, thread.isUnread);
  // Swipe left: Pin, Hide, Archive (a long swipe archives). Pinned rows can't hide.
  const swipe: SwipeAction[] = [
    {
      id: "pin",
      label: thread.isPinned ? "Unpin" : "Pin",
      icon: thread.isPinned ? "PinOff" : "Pin",
      tone: "bg-[color-mix(in_oklch,var(--primary)_75%,black)]",
      run: () => act.setPinned(thread.id, !thread.isPinned),
    },
    ...(thread.isPinned
      ? []
      : [
          dimmed
            ? { id: "hide", label: "Unhide", icon: "Eye", tone: "bg-[color-mix(in_oklch,var(--muted-foreground)_55%,black)]", run: () => act.setHidden([thread.id], false) }
            : { id: "hide", label: "Hide", icon: "EyeOff", tone: "bg-[color-mix(in_oklch,var(--muted-foreground)_55%,black)]", run: () => act.setHidden([thread.id], true) },
        ]),
    { id: "archive", label: "Archive", icon: "Archive", tone: "bg-[var(--destructive)]", run: () => act.archive(thread.id) },
  ];

  return (
    <SwipeRow actions={swipe}>
    <ThreadActionsContextMenu thread={thread}>
      <div
        data-active={active || undefined}
        style={workingStyle(providerTint(provider))}
        className={cx(rowClass(active, dimmed, tone), "py-2 pr-2 [[data-touch]_&]:py-2.5", indent ? "pl-[34px]" : "pl-2")}
      >
        {anchor}
        <ToneBar tone={active ? null : tone} />
        <div className="flex h-5 [[data-touch]_&]:h-6 items-center gap-2">
          {leading && <span className="pointer-events-none flex shrink-0 items-center">{leading}</span>}
          <span className={cx("pointer-events-none min-w-0 flex-1 truncate leading-5", thread.isUnread && "font-semibold")}>
            <ThreadTitle threadId={thread.id} />
          </span>
          <Trailing thread={thread} status={status} activityAt={row.activityAt} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
        </div>
        <div
          className={cx(
            "pointer-events-none mt-1 flex h-[18px] [[data-touch]_&]:h-6 min-w-0 items-center gap-2 text-xs text-muted-foreground",
            leading ? "pl-6" : null,
          )}
        >
          {branch && (
            <span className="flex min-w-[3rem] shrink items-center gap-1" title={branch}>
              <Icon name="GitBranch" className="size-3 shrink-0 opacity-80" aria-hidden />
              <span className="truncate">{branch}</span>
            </span>
          )}
          {children.length > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleChildren();
              }}
              aria-expanded={childrenOpen}
              aria-label={`${children.length} sub-thread${children.length === 1 ? "" : "s"}`}
              title={childrenOpen ? "Fold sub-threads" : "Show sub-threads"}
              className="pointer-events-auto relative z-10 -my-px flex h-[18px] [[data-touch]_&]:h-7 [[data-touch]_&]:px-2.5 shrink-0 items-center gap-1 rounded-full border border-border pl-1.5 pr-1 tabular-nums text-sidebar-foreground outline-none transition-colors duration-150 [@media(hover:hover)]:hover:bg-muted focus-visible:ring-1 focus-visible:ring-ring"
            >
              <span className="flex items-center gap-[3px]" aria-hidden>
                {children.slice(0, 3).map((c) => (
                  <Disc key={c.id} id={c.id} />
                ))}
              </span>
              <span className="leading-none">{children.length}</span>
              <Icon
                name="ChevronDown"
                className={cx("size-3 transition-transform duration-200 ease-out", childrenOpen && "rotate-180")}
                aria-hidden
              />
            </button>
          )}
          <span className="flex-1" />
          {showHost && thread.host && (
            <span title={thread.host.name} className="flex shrink-0 items-center">
              <Icon name={thread.host.experimental_icon} fallback="Laptop" className="size-3.5" aria-label={thread.host.name} />
            </span>
          )}
          <span title={provider?.displayName ?? thread.providerId} className="flex shrink-0 items-center">
            {provider ? (
              <ProviderIcon providerKind="agent" provider={provider} className="size-3.5" aria-hidden />
            ) : (
              <span className="size-2 rounded-full bg-muted-foreground/50" />
            )}
          </span>
        </div>
      </div>
    </ThreadActionsContextMenu>
    </SwipeRow>
  );
}

function ChildRow({ thread, active, dimmed }: { thread: T; active: boolean; dimmed?: boolean }) {
  const { status, menuOpen, setMenuOpen, anchor } = useRowState(thread, [], active);
  const tone = toneOf(status, thread.isUnread);
  const { providers } = useContext(RowEnvContext);
  return (
    <ThreadActionsContextMenu thread={thread}>
      <div
        data-active={active || undefined}
        style={workingStyle(providerTint(providers.get(thread.providerId)))}
        className={cx(rowClass(active, dimmed, tone), "flex items-center gap-2.5 pl-2.5 pr-2", ROW)}
      >
        {anchor}
        <ToneBar tone={active ? null : tone} />
        <span className="pointer-events-none flex shrink-0 items-center">
          <Disc id={thread.id} />
        </span>
        <span className={cx("pointer-events-none min-w-0 flex-1 truncate", thread.isUnread && "font-semibold")}>
          <ThreadTitle threadId={thread.id} />
        </span>
        <Trailing thread={thread} status={status} activityAt={activityOf(thread)} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
      </div>
    </ThreadActionsContextMenu>
  );
}

/** A per-thread dot; its hue comes from the id so a sub-thread keeps its colour. */
function Disc({ id }: { id: string }) {
  let hue = 0;
  for (let i = 0; i < id.length; i += 1) hue = (hue * 31 + id.charCodeAt(i)) % 360;
  return <span className="inline-block size-2 shrink-0 rounded-full" style={{ backgroundColor: `oklch(0.72 0.13 ${hue})` }} />;
}
