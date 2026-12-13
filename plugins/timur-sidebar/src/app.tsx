import { useMemo } from "react";
import {
  definePluginApp,
  experimental_THREAD_ACTION_GROUPS,
  experimental_copyToClipboard,
  experimental_showErrorToast,
  experimental_useSidebarThreads,
} from "@get-bb/plugin-sdk/app";
import { installEdgeSwipe } from "./edge-swipe";
import { installNoBounce } from "./no-bounce";
import { buildLayout } from "./model";
import { Sidebar } from "./Sidebar";
import { useHidden, usePrefs } from "./store";

/** Which root threads sit on a Hidden shelf right now, for the menu label. */
function useHideActionData() {
  const { threads, projects } = experimental_useSidebarThreads();
  const { hidden, setHidden } = useHidden();
  const { autoHideDays } = usePrefs();
  const hiddenIds = useMemo(() => {
    const layout = buildLayout(threads, projects, { now: Date.now(), autoHideDays, hidden, activeThreadId: null });
    return new Set(layout.folders.flatMap((f) => f.hidden.map((r) => r.thread.id)));
  }, [threads, projects, autoHideDays, hidden]);
  return { hiddenIds, setHidden };
}

export default definePluginApp((app) => {
  app.slots.experimental_threadList({
    id: "folders",
    title: "Timur Sidebar",
    description: "Project folders with icons, two-line thread cards, and one Hidden shelf.",
    component: Sidebar,
  });

  // Phone edge swipes open/close the drawer instead of going back/forward.
  app.contentScripts.register({ id: "edge-swipe", mount: () => installEdgeSwipe() });
  // Only lists bounce on iOS; the app itself never slides like a web page.
  app.contentScripts.register({ id: "no-bounce", mount: () => installNoBounce() });

  app.slots.experimental_threadAction({
    id: "copy-id",
    title: "Copy thread ID",
    icon: "Copy",
    group: experimental_THREAD_ACTION_GROUPS.open,
    item: ({ thread }) => ({
      label: "Copy thread ID",
      detail: thread.id,
      icon: "Copy",
      run: async () => {
        const ok = await experimental_copyToClipboard({ text: thread.id });
        if (!ok) experimental_showErrorToast({ error: null, fallbackMessage: "Couldn't copy the thread ID" });
      },
    }),
  });

  app.slots.experimental_threadAction({
    id: "hide",
    title: "Hide",
    icon: "EyeOff",
    group: experimental_THREAD_ACTION_GROUPS.organize,
    useData: useHideActionData,
    item: ({ thread, data }) => {
      // Sub-threads live under their root; pinned threads never hide.
      if (thread.parentThreadId || thread.pinnedAt !== null) return null;
      const isHidden = data.hiddenIds.has(thread.id);
      return {
        label: isHidden ? "Unhide" : "Hide",
        icon: isHidden ? "Eye" : "EyeOff",
        run: () => data.setHidden([thread.id], !isHidden),
      };
    },
    experimental_bulkItem: ({ threads, data }) => {
      const roots = threads.filter((t) => !t.parentThreadId && t.pinnedAt === null);
      if (roots.length === 0) return null;
      const allHidden = roots.every((t) => data.hiddenIds.has(t.id));
      return {
        label: allHidden ? "Unhide" : "Hide",
        icon: allHidden ? "Eye" : "EyeOff",
        run: () => data.setHidden(roots.map((t) => t.id), !allHidden),
      };
    },
  });
});
