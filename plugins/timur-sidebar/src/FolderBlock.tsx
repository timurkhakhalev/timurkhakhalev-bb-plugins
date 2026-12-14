// One project folder: header row with icon, status rollup and actions, then
// its newest threads with per-batch "Show more".
import {
  experimental_resolveThreadStatus as resolveThreadStatus,
  useBbNavigate,
  useSdk,
  useSidebarThreadDraftIds,
  type PluginSidebarProject,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { useCallback, useContext, useState } from "react";
import { Menu, useLongPress, type MenuItem } from "./Menu";
import { visibleCount, type Folder } from "./model";
import { ProjectIcon } from "./ProjectIcon";
import { RowEnvContext, ThreadRows } from "./rows";
import { useHidden, useUi } from "./store";
import { Collapse, FADE, IconButton, Paged, StatusMark, TONE_BG, ToneBar, cx, providerTint, toneOf, workingStyle } from "./ui";

type T = PluginSidebarThread;

const REVEAL =
  "pointer-events-none flex items-center gap-0.5 opacity-0 [[data-touch]_&]:pointer-events-auto [[data-touch]_&]:opacity-100 transition-opacity duration-150 group-has-[:focus-visible]/folder:pointer-events-auto group-has-[:focus-visible]/folder:opacity-100 [@media(hover:hover)]:group-hover/folder:pointer-events-auto [@media(hover:hover)]:group-hover/folder:opacity-100";

export function FolderBlock({
  folder,
  open,
  activeThreadId,
  limit,
  onSolo,
}: {
  folder: Folder<T, PluginSidebarProject>;
  open: boolean;
  activeThreadId: string | null;
  limit: number;
  /** Open this folder and close every other one. */
  onSolo(): void;
}) {
  const [, setUi] = useUi();
  const navigate = useBbNavigate();
  const sdk = useSdk();
  const { onNavigate, providers } = useContext(RowEnvContext);
  const { setHidden } = useHidden();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const press = useLongPress(() => setMenuOpen(true));
  const draftIds = useSidebarThreadDraftIds();
  const { project } = folder;
  const toggle = () => setUi((s) => ({ ...s, folders: { ...s.folders, [project.id]: !open } }));

  // A closed folder still says when something inside needs you.
  const rollup = open
    ? null
    : resolveThreadStatus({
        thread: null,
        hiddenThreads: folder.visible.flatMap((r) => [r.thread, ...r.children]),
        hasUnsubmittedDraft: folder.visible.some((r) => draftIds.has(r.thread.id)),
        rowStatus: null,
      });
  const showRollup = rollup !== null && rollup.indicator !== "none";
  // The loader takes the colour of a working thread's provider.
  const working = rollup?.isWorking
    ? folder.visible.flatMap((r) => [r.thread, ...r.children]).find((t) => t.status === "active" || t.status === "starting")
    : undefined;

  // Unread roots drive the green highlight and the mark-read button;
  // sub-threads don't, but marking the project read clears them too.
  let rootUnread = false;
  const unreadIds: string[] = [];
  for (const r of [...folder.visible, ...folder.hidden]) {
    if (r.thread.isUnread) {
      rootUnread = true;
      unreadIds.push(r.thread.id);
    }
    for (const c of r.children) if (c.isUnread) unreadIds.push(c.id);
  }
  // A closed folder reads like its most urgent row; an open one leaves that to the rows.
  const tone = open ? null : toneOf(rollup, folder.visible.some((r) => r.thread.isUnread));
  const loud = tone === "question" || tone === "error" || tone === "unread";

  const newThread = () => {
    navigate.toCompose({ projectId: project.id, focusPrompt: true });
    onNavigate();
  };
  const markRead = () => {
    for (const threadId of unreadIds) void sdk.threads.markRead({ threadId }).catch(() => undefined);
  };
  const menu: MenuItem[] = [
    { id: "new", label: "New thread", icon: "MessageCirclePlus", run: newThread },
    ...(unreadIds.length > 0
      ? [{ id: "read", label: "Mark all read (" + unreadIds.length + ")", icon: "MailOpen", run: markRead }]
      : []),
    { id: "solo", label: "Show only this project", icon: "ChevronsUp", run: onSolo },
    ...(folder.visible.length > 0
      ? [
          {
            id: "hide",
            label: "Hide all threads (" + folder.visible.length + ")",
            icon: "EyeOff",
            run: () => void setHidden(folder.visible.map((r) => r.thread.id), true).catch(() => undefined),
          },
        ]
      : []),
  ];

  return (
    <div className="relative flex flex-col">
      <div className="relative">
      <div
        {...press}
        style={workingStyle(providerTint(working && providers.get(working.providerId)))}
        className={cx(
          "group/folder relative flex select-none [-webkit-touch-callout:none] active:bg-sidebar-accent h-8 [[data-touch]_&]:h-12 items-center gap-2.5 rounded-md pl-2.5 pr-1 text-sidebar-foreground",
          tone ? TONE_BG[tone] : "[@media(hover:hover)]:hover:bg-sidebar-accent",
          FADE,
        )}
      >
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="absolute inset-0 rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring"
          aria-label={`${project.name}, ${open ? "collapse" : "expand"}`}
        />
        <span className="pointer-events-none flex shrink-0 items-center">
          <ProjectIcon projectId={project.id} name={project.name} personal={project.isPersonal} />
        </span>
        <ToneBar tone={tone} />
        <span className={cx("pointer-events-none min-w-0 flex-1 truncate", loud && "font-semibold")}>{project.name}</span>
        <span className="relative flex h-6 shrink-0 items-center justify-end">
          {showRollup && (
            <span className="pointer-events-none flex size-6 items-center justify-center transition-opacity duration-150 group-has-[:focus-visible]/folder:opacity-0 [@media(hover:hover)]:group-hover/folder:opacity-0">
              <StatusMark status={rollup} />
            </span>
          )}
          <span className={cx(REVEAL, showRollup && "absolute right-0 [[data-touch]_&]:static")}>
            {rootUnread && (
              <IconButton
                icon="MailOpen"
                label={`Mark ${project.name} read (${unreadIds.length})`}
                onClick={markRead}
              />
            )}
            <IconButton
              icon="MessageCirclePlus"
              label={`New thread in ${project.name}`}
              onClick={newThread}
            />
          </span>
        </span>
      </div>
      {menuOpen && <Menu items={menu} onClose={closeMenu} label={project.name + " actions"} />}
      </div>
      <Collapse open={open} className="flex flex-col gap-0.5 pb-1 pt-0.5">
        {folder.visible.length === 0 && (
          <div className="flex h-7 [[data-touch]_&]:h-10 items-center pl-[34px] text-xs text-muted-foreground/70">
            {folder.hidden.length > 0 ? "No recent threads" : "No threads"}
          </div>
        )}
        <Paged
          rows={folder.visible}
          rowKey={(row) => row.thread.id}
          base={visibleCount(folder.visible, limit, activeThreadId)}
          pageSize={limit}
          render={(row) => <ThreadRows key={row.thread.id} row={row} activeThreadId={activeThreadId} indent />}
        />
      </Collapse>
    </div>
  );
}
