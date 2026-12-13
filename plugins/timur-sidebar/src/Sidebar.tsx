// Codex-style thread list: Pinned, then one folder per project. A folder
// shows its newest threads, "Show more" for the rest, and a Hidden shelf.
import { useMemo, useRef } from "react";
import {
  experimental_Icon as Icon,
  experimental_useProviders as useProviders,
  experimental_useSidebarThreads as useSidebarThreads,
  experimental_useThreadRequests as useThreadRequests,
  useSdk,
  type PluginSidebarProject,
  type PluginSidebarThread,
  type PluginThreadListProps,
} from "@get-bb/plugin-sdk/app";
import { useNow } from "./clock";
import { FolderBlock } from "./FolderBlock";
import { buildLayout, type Folder } from "./model";
import { RowEnvContext, ThreadRows, type Provider, type RowEnv } from "./rows";
import { useHidden, usePrefs, useUi } from "./store";
import { Collapse, FlipList, IconButton, MUTED_BUTTON, Paged, SectionHeader, cx } from "./ui";

type T = PluginSidebarThread;
type P = PluginSidebarProject;

/** A folder with activity this recent starts open. */
const RECENT_MS = 2 * 86_400_000;
const HIDDEN_PAGE = 20;

const SORTS = [
  { id: "recent", label: "Recent", hint: "Projects with the newest activity first" },
  { id: "name", label: "A–Z", hint: "Projects by name" },
  { id: "bb", label: "Created", hint: "Projects in the order they were added to bb" },
] as const;
type SortId = (typeof SORTS)[number]["id"];

function sortFolders(folders: Folder<T, P>[], sort: SortId): Folder<T, P>[] {
  if (sort === "bb") return folders;
  const copy = [...folders];
  if (sort === "name") return copy.sort((a, b) => a.project.name.localeCompare(b.project.name));
  return copy.sort((a, b) => b.activityAt - a.activityAt);
}

export function Sidebar(props: PluginThreadListProps) {
  const { activeThreadId } = props;
  const { status, threads, projects } = useSidebarThreads();
  const { providers } = useProviders();
  const { hidden, setHidden } = useHidden();
  const sdk = useSdk();
  const requests = useThreadRequests();
  const prefs = usePrefs();
  const [ui, setUi] = useUi();
  const now = useNow();

  const layout = useMemo(
    () => buildLayout<T, P>(threads, projects, { now, autoHideDays: prefs.autoHideDays, hidden, activeThreadId }),
    [threads, projects, now, prefs.autoHideDays, hidden, activeThreadId],
  );
  const sortIndex = Math.max(0, SORTS.findIndex((s) => s.id === ui.sort));
  const sort = SORTS[sortIndex]!;
  const nextSort = SORTS[(sortIndex + 1) % SORTS.length]!;
  const folders = useMemo(() => sortFolders(layout.folders, sort.id), [layout.folders, sort.id]);
  const hiddenRows = useMemo(
    () => layout.folders.flatMap((f) => f.hidden).sort((a, b) => b.activityAt - a.activityAt),
    [layout.folders],
  );
  const personal = useMemo(() => new Set(projects.filter((p) => p.isPersonal).map((p) => p.id)), [projects]);

  // The host may pass a new onNavigate each render; rows get a stable one.
  const onNavigate = useRef(props.onNavigate);
  onNavigate.current = props.onNavigate;
  const showHost = useMemo(() => new Set(threads.map((t) => t.host?.id).filter(Boolean)).size > 1, [threads]);
  // Swipe actions read the latest handles through a ref, so env stays stable.
  const handles = useRef({ sdk, requests, setHidden });
  handles.current = { sdk, requests, setHidden };
  const env = useMemo<RowEnv>(
    () => ({
      onNavigate: () => onNavigate.current(),
      showHost,
      providers: new Map<string, Provider>(providers.map((p) => [p.id, p])),
      act: {
        setPinned: (threadId, pinned) => {
          const { threads: api } = handles.current.sdk;
          void (pinned ? api.pin({ threadId }) : api.unpin({ threadId })).catch(() => undefined);
        },
        setHidden: (threadIds, value) => void handles.current.setHidden([...threadIds], value).catch(() => undefined),
        archive: (threadId) => void handles.current.requests.requestArchive([threadId]),
      },
    }),
    [showHost, providers],
  );
  // Phones and tablets: bigger targets, actions always visible, no hover-only menus.
  const touch = props.isCompactViewport || (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);

  if (status === "loading" && threads.length === 0) {
    return <div className="px-3 py-2 text-sm text-muted-foreground">Loading…</div>;
  }
  if (status === "error" && threads.length === 0) {
    return <div className="px-3 py-2 text-sm text-destructive">Couldn't load threads</div>;
  }

  const isOpen = (f: Folder<T, P>) => {
    const pick = ui.folders[f.project.id];
    if (pick !== undefined) return pick;
    const holdsActive = f.visible.some(
      (r) => r.thread.id === activeThreadId || r.children.some((c) => c.id === activeThreadId),
    );
    return holdsActive || (f.visible.length > 0 && now - f.activityAt < RECENT_MS);
  };
  const iconOf = (t: T) => ({ projectId: t.projectId, personal: personal.has(t.projectId) });

  return (
    <RowEnvContext.Provider value={env}>
      <div className="flex flex-col px-2 pb-4 text-sm data-[touch]:text-[15px]" data-timur-sidebar="" data-touch={touch || undefined}>
        {layout.pinned.length > 0 && (
          <section>
            <SectionHeader
              label="Pinned"
              open={ui.pinnedOpen}
              onToggle={() => setUi((s) => ({ ...s, pinnedOpen: !s.pinnedOpen }))}
            />
            <Collapse open={ui.pinnedOpen}>
              <FlipList keys={layout.pinned.map((r) => r.thread.id)} className="flex flex-col gap-0.5">
                {layout.pinned.map((row) => (
                  <ThreadRows key={row.thread.id} row={row} activeThreadId={activeThreadId} icon={iconOf(row.thread)} />
                ))}
              </FlipList>
            </Collapse>
          </section>
        )}
        <section>
          <SectionHeader
            label="Projects"
            open={ui.projectsOpen}
            onToggle={() => setUi((s) => ({ ...s, projectsOpen: !s.projectsOpen }))}
            action={
              <>
                <button
                  type="button"
                  onClick={() => setUi((s) => ({ ...s, sort: nextSort.id }))}
                  title={`${sort.hint}. Click for: ${nextSort.label}`}
                  className={cx("flex h-6 items-center gap-1 px-1.5 text-xs", MUTED_BUTTON)}
                >
                  <Icon name="ArrowUpDown" fallback="SlidersHorizontal" className="size-3" aria-hidden />
                  {sort.label}
                </button>
                <IconButton
                  icon="ChevronsUp"
                  label="Collapse all folders"
                  onClick={() =>
                    setUi((s) => ({
                      ...s,
                      folders: Object.fromEntries(layout.folders.map((f) => [f.project.id, false])),
                    }))
                  }
                />
              </>
            }
          />
          <Collapse open={ui.projectsOpen}>
            <FlipList keys={folders.map((f) => f.project.id)} className="flex flex-col gap-1">
            {folders.map((folder) => (
              <FolderBlock
                key={folder.project.id}
                folder={folder}
                open={isOpen(folder)}
                activeThreadId={activeThreadId}
                limit={prefs.threadsPerProject}
                onSolo={() =>
                  setUi((s) => ({
                    ...s,
                    folders: Object.fromEntries(layout.folders.map((f) => [f.project.id, f.project.id === folder.project.id])),
                  }))
                }
              />
            ))}
            </FlipList>
          </Collapse>
        </section>
        {hiddenRows.length > 0 && (
          <section>
            <SectionHeader
              label="Hidden"
              count={hiddenRows.length}
              open={ui.hiddenOpen}
              onToggle={() => setUi((s) => ({ ...s, hiddenOpen: !s.hiddenOpen }))}
            />
            <Collapse open={ui.hiddenOpen} className="flex flex-col gap-0.5">
              <Paged
                rows={hiddenRows}
                base={HIDDEN_PAGE}
                pageSize={HIDDEN_PAGE}
                indent={false}
                rowKey={(row) => row.thread.id}
                render={(row) => (
                  <ThreadRows key={row.thread.id} row={row} activeThreadId={activeThreadId} dimmed icon={iconOf(row.thread)} />
                )}
              />
            </Collapse>
          </section>
        )}
      </div>
    </RowEnvContext.Provider>
  );
}
