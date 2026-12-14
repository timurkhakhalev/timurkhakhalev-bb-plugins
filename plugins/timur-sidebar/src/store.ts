// App-wide state shared by the list and the Hide action: the server's hidden
// marks (refetched on realtime signals) and per-device folder state.
import { useEffect, useSyncExternalStore } from "react";
import { useRealtime, useRpc, useSettings } from "@get-bb/plugin-sdk/app";
import { HIDDEN_CHANNEL, type rpcContract } from "./rpc";

type Rpc = ReturnType<typeof useRpc<typeof rpcContract>>;
type Hidden = Readonly<Record<string, number>>;

let hidden: Hidden = {};
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function refresh(rpc: Rpc) {
  loading ??= rpc
    .call("listHidden", {})
    .then((r) => {
      hidden = r.hidden;
      loaded = true;
      emit();
    })
    .catch(() => undefined)
    .finally(() => {
      loading = null;
    });
  return loading;
}

export function useHidden(): { hidden: Hidden; setHidden(threadIds: string[], value: boolean): Promise<void> } {
  const rpc = useRpc<typeof rpcContract>();
  useEffect(() => {
    if (!loaded) void refresh(rpc);
  }, [rpc]);
  useRealtime(HIDDEN_CHANNEL, () => void refresh(rpc));
  const value = useSyncExternalStore(subscribe, () => hidden);
  return {
    hidden: value,
    async setHidden(threadIds, next) {
      // Optimistic; the realtime signal brings the server's marks.
      const now = Date.now();
      hidden = { ...hidden, ...Object.fromEntries(threadIds.map((id) => [id, next ? now : -now])) };
      emit();
      await rpc.call("setHidden", { threadIds, hidden: next });
    },
  };
}

export function usePrefs() {
  const { values = {} } = useSettings();
  const num = (v: unknown, fallback: number, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
  return {
    threadsPerProject: num(values.threadsPerProject, 5, 1, 100),
    autoHideDays: num(values.autoHideDays, 7, 0, 3650),
  };
}

// ---- Folder open/closed state, per device ----

const UI_KEY = "timur-sidebar:ui:v1";
interface UiState {
  /** projectId → open. Missing means the default (open when recently active). */
  folders: Record<string, boolean>;
  /** Project order: recent | name | bb. */
  sort: string;
  pinnedOpen: boolean;
  projectsOpen: boolean;
  hiddenOpen: boolean;
  /** Which tab the list shows: projects | active. */
  tab: string;
}

function readUi(): UiState {
  const empty: UiState = {
    folders: {},
    sort: "recent",
    pinnedOpen: true,
    projectsOpen: true,
    hiddenOpen: false,
    tab: "projects",
  };
  try {
    const raw = JSON.parse(localStorage.getItem(UI_KEY) ?? "null");
    return raw && typeof raw === "object" ? { ...empty, ...raw } : empty;
  } catch {
    return empty;
  }
}

let ui: UiState = readUi();
const uiListeners = new Set<() => void>();

export function useUi(): [UiState, (patch: (s: UiState) => UiState) => void] {
  const state = useSyncExternalStore(
    (l) => {
      uiListeners.add(l);
      return () => uiListeners.delete(l);
    },
    () => ui,
  );
  return [
    state,
    (patch) => {
      ui = patch(ui);
      try {
        localStorage.setItem(UI_KEY, JSON.stringify(ui));
      } catch {
        // Private mode or full storage: keep the in-memory state.
      }
      uiListeners.forEach((l) => l());
    },
  ];
}
