// Thread switcher: Ctrl+Tab / Ctrl+Shift+Tab walk the recently opened threads like
// ⌘Tab walks apps. Hold the modifier and tap Tab to move, release to open; a quick
// tap goes back to the previous thread. Started from the palette (no modifier held)
// it stays open: arrows move, Enter opens, Esc closes. Delete/Backspace or a row's ×
// drops that thread from the list (the open thread stays).
// A footer shows the keys, with the commands' current bindings from bb.
//
// The keys are bb commands (`app.commands.register`), so users rebind them in bb's
// keyboard settings. The list lives in localStorage (per device), is capped, and
// drops threads that were archived, deleted, or not opened for `maxAgeHours`.
//
// Each row: project icon, title, project name, model · reasoning level, last activity.
// Status reads like timur-sidebar's rows: a tint and left bar for a question, a
// failure, an unread result or a running thread (in its provider's colour), and the
// same dithered swirl loader while it works.
// Models come from `threads.defaultExecutionOptions` (the thread's next-turn model)
// and are named through `providers.models`; both are fetched when the list opens.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import {
  experimental_ProviderIcon as ProviderIcon,
  experimental_ThreadStatusGlyph as ThreadStatusGlyph,
  experimental_resolveThreadStatus as resolveThreadStatus,
  experimental_useCommandShortcut as useCommandShortcut,
  experimental_useProviders as useProviders,
  experimental_useSidebarThreads as useSidebarThreads,
  useBbContext,
  useBbNavigate,
  useSdk,
  useSettings,
  useSidebarThreadDraft,
  useSidebarThreadRowStatus,
  type PluginCommandRegistration,
  type PluginSidebarThread,
  type PluginThreadStatus,
} from "@get-bb/plugin-sdk/app";
import { LOADER_CLASS, installLoaderStyle } from "./loader";
import {
  clampMaxAgeHours,
  clampSize,
  formatAge,
  lastActivityAt,
  monogramColor,
  monogramLetter,
  parseVisits,
  pruneVisits,
  recordVisit,
  removeVisit,
  sameVisits,
  stepIndex,
  type Visit,
} from "./thread-switcher-model";

const STORAGE_KEY = "timur-ui:thread-switcher";
/** A quick tap opens the previous thread without flashing the list. */
const SHOW_DELAY_MS = 120;
/** Matches the exit animation in app.css (`.tui-switcher-backdrop[data-state="closing"]`). */
const EXIT_MS = 160;
/** How long a keydown counts as the one that ran the command. */
const KEY_WINDOW_MS = 30;
const NEXT_COMMAND = "thread-switcher-next";
const BACK_COMMAND = "thread-switcher-back";
/** Model labels older than this are refetched when the list opens. */
const MODEL_TTL_MS = 60_000;
/** bb's sidebar plugin serves the project icons its own rows draw. */
const projectIconUrl = (projectId: string) =>
  `/api/v1/plugins/bb-sidebar/http/project-icon?projectId=${encodeURIComponent(projectId)}&revision=0`;

type Mods = { ctrl: boolean; meta: boolean; alt: boolean };
/** `held`: modifiers to release to open; null = sticky (palette); undefined = not known yet. */
type Session = { steps: number; held: Mods | null | undefined; released?: boolean };
type Provider = ReturnType<typeof useProviders>["providers"][number];

// ---- session store: commands write, the overlay reads ----

let enabled = false;
let session: Session | null = null;
let lastKey: (Mods & { at: number }) | null = null;
const listeners = new Set<() => void>();

function setSession(next: Session | null) {
  session = next;
  listeners.forEach((listener) => listener());
}

function step(delta: number) {
  if (session) {
    setSession({ ...session, steps: session.steps + delta });
    return;
  }
  // bb's shortcut listener may run before ours: then this keydown reaches
  // `onKeyCapture` right after and settles `held` there.
  const key = lastKey && performance.now() - lastKey.at < KEY_WINDOW_MS ? lastKey : null;
  setSession({ steps: delta, held: key ? heldFrom(key) : undefined });
  // No keydown in this dispatch (palette run): stay open until Enter or Esc.
  setTimeout(() => {
    if (session && session.held === undefined) setSession({ ...session, held: null });
  }, 0);
}

function heldFrom(mods: Mods): Mods | null {
  return mods.ctrl || mods.meta || mods.alt ? { ctrl: mods.ctrl, meta: mods.meta, alt: mods.alt } : null;
}

function onKeyCapture(event: KeyboardEvent) {
  const mods = { ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey };
  lastKey = { ...mods, at: performance.now() };
  if (session && session.held === undefined) setSession({ ...session, held: heldFrom(mods) });
}

// Module-level, not in the overlay's effect: a quick tap releases the modifier
// before React has attached anything.
function onKeyUpCapture(event: KeyboardEvent) {
  const held = session?.held;
  if (!session || !held || session.released) return;
  const stillHeld = (held.ctrl && event.ctrlKey) || (held.meta && event.metaKey) || (held.alt && event.altKey);
  if (!stillHeld) setSession({ ...session, released: true });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const THREAD_SWITCHER_COMMANDS: PluginCommandRegistration[] = [
  {
    id: NEXT_COMMAND,
    title: "Switch to previous thread (recent list)",
    defaultShortcut: { key: "Tab", control: true },
    isAvailable: () => enabled,
    run: () => step(1),
  },
  {
    id: BACK_COMMAND,
    title: "Switch thread, backwards through the recent list",
    defaultShortcut: { key: "Tab", control: true, shift: true },
    isAvailable: () => enabled,
    run: () => step(-1),
  },
];

// ---- storage ----

function loadVisits(): Visit[] {
  try {
    return parseVisits(localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

function saveVisits(visits: readonly Visit[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(visits));
  } catch {
    // Storage full or blocked: the list lives for this session only.
  }
}

// ---- model labels: fetched when the list opens, cached across opens ----

type ModelInfo = { model: string; reasoning: string; providerId: string };
const threadModels = new Map<string, { info: ModelInfo | null; at: number }>();
const providerModelNames = new Map<string, Promise<Map<string, string>>>();

function useModelLabels(threads: readonly PluginSidebarThread[], providers: readonly Provider[], active: boolean) {
  const sdk = useSdk();
  const [names, setNames] = useState<ReadonlyMap<string, Map<string, string>>>(new Map());
  const [, setVersion] = useState(0);
  const key = threads.map((thread) => thread.id).join(" ");

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const now = Date.now();
    for (const thread of threads) {
      const cached = threadModels.get(thread.id);
      if (cached && now - cached.at < MODEL_TTL_MS) continue;
      sdk.threads
        .defaultExecutionOptions({ threadId: thread.id, signal: controller.signal })
        .then((options) => {
          const info = options ? { model: options.model, reasoning: options.reasoningLevel, providerId: thread.providerId } : null;
          threadModels.set(thread.id, { info, at: Date.now() });
          setVersion((n) => n + 1);
        })
        .catch(() => {
          // Aborted or unavailable: the row shows no model.
        });
    }
    for (const providerId of new Set(threads.map((thread) => thread.providerId))) {
      let pending = providerModelNames.get(providerId);
      if (!pending) {
        pending = sdk.providers
          .models({ providerId, preferCached: true })
          .then((result) => {
            const map = new Map<string, string>();
            for (const model of result.models) {
              map.set(model.model, model.displayName);
              map.set(model.id, model.displayName);
            }
            return map;
          })
          .catch(() => {
            providerModelNames.delete(providerId);
            return new Map<string, string>();
          });
        providerModelNames.set(providerId, pending);
      }
      void pending.then((map) => {
        if (controller.signal.aborted) return;
        setNames((previous) => (previous.get(providerId) === map ? previous : new Map(previous).set(providerId, map)));
      });
    }
    return () => controller.abort();
    // `key` stands for `threads`: refetch when the list changes, not on every sidebar update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key, sdk]);

  return (threadId: string): string | null => {
    const info = threadModels.get(threadId)?.info;
    if (!info) return null;
    const name = names.get(info.providerId)?.get(info.model) ?? info.model;
    const level = providers
      .find((provider) => provider.id === info.providerId)
      ?.reasoningLevels?.find((option) => option.id === info.reasoning)?.label;
    return level ? `${name} · ${level}` : name;
  };
}

// ---- overlay ----

export function ThreadSwitcher() {
  const { values = {}, isLoading } = useSettings();
  const on = !isLoading && values.threadSwitcher !== false;
  useEffect(() => {
    enabled = on;
    if (!on) setSession(null);
    return () => {
      enabled = false;
    };
  }, [on]);
  return on ? <Switcher size={clampSize(values.threadSwitcherSize)} maxAgeHours={clampMaxAgeHours(values.threadSwitcherMaxAgeHours)} /> : null;
}

function Switcher({ size, maxAgeHours }: { size: number; maxAgeHours: number }) {
  const { threadId } = useBbContext();
  const navigate = useBbNavigate();
  const sidebar = useSidebarThreads();
  const { providers } = useProviders();
  const current = useSyncExternalStore(subscribe, () => session);
  const [visits, setVisits] = useState(loadVisits);
  const [shown, setShown] = useState(false);
  /** "open" while shown, "closing" during the exit animation, null when unmounted. */
  const [phase, setPhase] = useState<"open" | "closing" | null>(null);
  const lastSelected = useRef(0);

  // Remember which keydown ran the command, so the switcher knows what is held.
  useEffect(() => {
    window.addEventListener("keydown", onKeyCapture, true);
    window.addEventListener("keyup", onKeyUpCapture, true);
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) setVisits(loadVisits());
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("keydown", onKeyCapture, true);
      window.removeEventListener("keyup", onKeyUpCapture, true);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const byId = useMemo(() => new Map(sidebar.threads.map((thread) => [thread.id, thread])), [sidebar.threads]);
  const projects = useMemo(() => new Map(sidebar.projects.map((project) => [project.id, project])), [sidebar.projects]);
  // An empty list while "ready" is more likely a cold cache than no threads at all.
  const ready = sidebar.status === "ready" && sidebar.threads.length > 0;

  // Record the open thread, then drop stale entries. Writes only on change.
  useEffect(() => {
    const now = Date.now();
    let next = loadVisits();
    if (threadId) next = recordVisit(next, threadId, now, size);
    next = pruneVisits(next, { now, maxAgeHours, size, alive: ready ? new Set(byId.keys()) : null, keep: threadId });
    setVisits((previous) => (sameVisits(previous, next) ? previous : next));
    if (!sameVisits(loadVisits(), next)) saveVisits(next);
  }, [threadId, size, maxAgeHours, ready, byId]);

  const entries = useMemo(() => visits.flatMap((visit) => byId.get(visit.id) ?? []), [visits, byId]);
  // While closing, keep the last selection so the exit frame doesn't jump.
  const selected = current ? stepIndex(0, current.steps, entries.length) : lastSelected.current;
  if (current) lastSelected.current = selected;
  const selectedId = entries[selected]?.id ?? null;
  const modelLabel = useModelLabels(entries, providers, current !== null);

  /** Drop a thread from the list by hand; the open thread is re-recorded anyway, so it stays. */
  const forget = (id: string | null) => {
    if (!id || id === threadId) return;
    const next = removeVisit(loadVisits(), id);
    saveVisits(next);
    setVisits(next);
  };

  useEffect(() => {
    if (!current) {
      setShown(false);
      return;
    }
    if (entries.length === 0) {
      setSession(null);
      return;
    }
    const open = (id: string | null) => {
      setSession(null);
      if (id && id !== threadId) navigate.toThread(id);
    };
    if (current.released) {
      open(selectedId);
      return;
    }
    if (current.held === undefined) return;
    const timer = current.held ? setTimeout(() => setShown(true), SHOW_DELAY_MS) : undefined;
    if (!current.held) setShown(true);

    const onKeyDown = (event: KeyboardEvent) => {
      const move = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (event.key === "Escape") setSession(null);
      else if (event.key === "Enter") open(selectedId);
      else if (event.key === "Delete" || event.key === "Backspace") forget(selectedId);
      else if (move) setSession({ ...current, steps: current.steps + move });
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onBlur = () => setSession(null);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
    // `forget` only reads state these deps already cover.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, entries.length, selectedId, threadId, navigate]);

  // Shown → "open"; hidden → "closing" for the exit animation → unmounted.
  useEffect(() => {
    if (shown) {
      setPhase("open");
      return;
    }
    setPhase((previous) => (previous === "open" ? "closing" : previous));
    const timer = setTimeout(() => setPhase(null), EXIT_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  if (!phase || entries.length === 0) return null;
  const live = phase === "open" ? current : null;
  return (
    <div
      className="tui-switcher-backdrop"
      data-state={phase}
      onMouseDown={() => setSession(null)}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="tui-switcher" onMouseDown={(event) => event.stopPropagation()}>
        <div className="tui-switcher-list" role="listbox" aria-label="Recent threads">
        {entries.map((thread, index) => {
          const project = projects.get(thread.projectId);
          return (
            <Row
              key={thread.id}
              thread={thread}
              selected={index === selected}
              isCurrent={thread.id === threadId}
              projectName={project?.isPersonal ? "Personal" : (project?.name ?? "")}
              model={modelLabel(thread.id)}
              provider={providers.find((provider) => provider.id === thread.providerId)}
              onHover={() => {
                if (live && index !== selected) setSession({ ...live, steps: index });
              }}
              onOpen={() => {
                setSession(null);
                if (thread.id !== threadId) navigate.toThread(thread.id);
              }}
              onRemove={() => forget(thread.id)}
            />
          );
        })}
        </div>
        <Hints sticky={live?.held === null} />
      </div>
    </div>
  );
}

function Row(props: {
  thread: PluginSidebarThread;
  selected: boolean;
  isCurrent: boolean;
  projectName: string;
  model: string | null;
  provider: Provider | undefined;
  onHover(): void;
  onOpen(): void;
  onRemove(): void;
}) {
  const { thread, selected, isCurrent, projectName, model, provider } = props;
  const activityAt = lastActivityAt(thread);
  const { hasUnsubmittedDraft } = useSidebarThreadDraft(thread.id);
  const rowStatus = useSidebarThreadRowStatus(thread.id);
  const status = resolveThreadStatus({ thread, hiddenThreads: [], hasUnsubmittedDraft, rowStatus });
  const tone = toneOf(status, thread.isUnread);
  return (
    // A div, not a button: the row holds the × button.
    <div
      role="option"
      aria-selected={selected}
      className="tui-switcher-row"
      data-tone={tone ?? undefined}
      style={workingStyle(providerTint(provider))}
      onMouseMove={props.onHover}
      onClick={props.onOpen}
      onContextMenu={(event) => {
        // macOS turns Ctrl+click into a right click, and Ctrl is held while the
        // switcher is open: treat it as a click instead of bb's context menu.
        event.preventDefault();
        props.onOpen();
      }}
    >
      <span className="tui-switcher-lead" title={projectName}>
        <ProjectIcon projectId={thread.projectId} name={projectName} />
      </span>
      <span className="tui-switcher-text">
        <span className="tui-switcher-title">{thread.displayTitle}</span>
        <span className="tui-switcher-meta">
          <span className="tui-switcher-project">{projectName}</span>
          <span className="tui-switcher-provider" title={provider?.displayName}>
            <ProviderIcon providerKind="agent" provider={provider ?? { id: thread.providerId }} className="size-3" aria-hidden />
            {model ?? provider?.displayName ?? ""}
          </span>
        </span>
      </span>
      {isCurrent ? <span className="tui-switcher-badge">current</span> : null}
      <time className="tui-switcher-age" dateTime={new Date(activityAt).toISOString()} title={`Last activity: ${new Date(activityAt).toLocaleString()}`}>
        {formatAge(activityAt, Date.now())}
      </time>
      <span className="tui-switcher-glyph">
        <StatusMark status={status} />
      </span>
      <span className="tui-switcher-actions">
        {isCurrent ? null : (
          <ActionButton label="Remove from recent threads" title="Remove from list (Delete)" onPress={props.onRemove}>
            <path d="M4 4l8 8M12 4l-8 8" />
          </ActionButton>
        )}
      </span>
    </div>
  );
}

function ActionButton(props: { label: string; title: string; onPress(): void; children: ReactNode }) {
  const press = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    props.onPress();
  };
  return (
    // Ctrl+click arrives as a right click on macOS while Ctrl is held: treat both as a press.
    <button type="button" className="tui-switcher-action" aria-label={props.label} title={props.title} onClick={press} onContextMenu={press}>
      <svg viewBox="0 0 16 16" aria-hidden>
        {props.children}
      </svg>
    </button>
  );
}

/** Footer: the keys that work right now. `sticky`: opened from the palette, so Enter opens. */
function Hints({ sticky }: { sticky: boolean }) {
  const next = useCommandShortcut(NEXT_COMMAND);
  const back = useCommandShortcut(BACK_COMMAND);
  // Labels come from bb, so a rebound command shows its new keys; unbound ones show none.
  const hints: Array<[string, string | null]> = [
    ["next", next?.label ?? null],
    ["back", back?.label ?? null],
    [sticky ? "open" : "release to open", sticky ? "↩" : null],
    ["remove", "⌫"],
    ["close", "Esc"],
  ];
  return (
    <div className="tui-switcher-hints" aria-hidden>
      {hints.map(([text, keys]) => (
        <span key={text} className="tui-switcher-hint">
          {keys ? <kbd className="tui-switcher-key">{keys}</kbd> : null}
          {text}
        </span>
      ))}
    </div>
  );
}

function ProjectIcon({ projectId, name }: { projectId: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    // bb-sidebar's tile colours; our neutral tile when that plugin isn't installed.
    const n = monogramColor(name);
    const style = {
      backgroundColor: `var(--bb-sidebar-monogram-${n}-bg, var(--bui-line-strong))`,
      color: `var(--bb-sidebar-monogram-${n}-fg, var(--bui-ink))`,
    };
    return (
      <span className="tui-switcher-project-icon tui-switcher-project-letter" style={style} aria-hidden>
        {monogramLetter(name)}
      </span>
    );
  }
  return <img className="tui-switcher-project-icon" src={projectIconUrl(projectId)} alt="" onError={() => setFailed(true)} />;
}

// ---- status, as timur-sidebar draws it (src/ui.tsx there) ----

type Tone = "question" | "error" | "unread" | "working" | null;

function toneOf(status: PluginThreadStatus, unread: boolean): Tone {
  if (status.indicator === "waiting-for-input") return "question";
  if (status.indicator === "unread-error" || status.indicator === "queued-failed") return "error";
  if (unread) return "unread";
  if (status.isWorking) return "working";
  return null;
}

/** A coloured swirl while working, a pulsing "?" when the agent waits for an answer, else bb's glyph. */
function StatusMark({ status }: { status: PluginThreadStatus }) {
  if (status.indicator === "waiting-for-input") {
    return (
      <span className="tui-switcher-ask" aria-label={status.label ?? undefined}>
        ?
      </span>
    );
  }
  if (status.indicator === "runtime" && status.rowStatus === null) {
    installLoaderStyle();
    return <span aria-label={status.label ?? undefined} className={`${LOADER_CLASS} tui-switcher-loader`} />;
  }
  return (
    <span className="tui-switcher-status" data-working={status.isWorking || undefined}>
      <ThreadStatusGlyph indicator={status.indicator} rowStatus={status.rowStatus} hideIdleDraftLabel size="compact" />
    </span>
  );
}

type ProviderTint = { color: string; fill?: string };

/** Logo colours for providers whose bb icon is monochrome, matched on the provider id. */
const LOGO_TINTS: { match: RegExp; tint: ProviderTint }[] = [
  {
    match: /antigravity|(^|-)agy$/,
    tint: { color: "#4285f4", fill: "conic-gradient(from 200deg, #4285f4, #34a853, #fbbc05, #ea4335, #4285f4)" },
  },
  {
    match: /^codex$|(^|-)codex/,
    tint: { color: "#5b5ff5", fill: "linear-gradient(135deg, #9db0ff 0%, #6a6cf8 50%, #3b35d8 100%)" },
  },
];

function providerTint(provider: Provider | undefined): ProviderTint | null {
  if (!provider) return null;
  const tint = provider.strings?.iconTint;
  if (tint) return { color: `light-dark(${tint.light}, ${tint.dark})` };
  return LOGO_TINTS.find((t) => t.match.test(provider.id))?.tint ?? null;
}

function workingStyle(tint: ProviderTint | null): CSSProperties | undefined {
  if (!tint) return undefined;
  return { "--tui-working": tint.color, ...(tint.fill ? { "--tui-working-fill": tint.fill } : {}) } as CSSProperties;
}
