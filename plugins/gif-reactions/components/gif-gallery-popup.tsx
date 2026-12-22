import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, MouseEvent, ReactNode } from "react";
import {
  experimental_showErrorToast,
  experimental_usePluginId,
  useBbNavigate,
  useRpc,
  useSettings,
  type PluginComposerApi,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { KlipyGif, LocalGif, rpcContract } from "@/server";
import { isModelGifSupported } from "@/lib/model-support";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { GifGrid, GifGridSkeleton, GifTile } from "@/components/gif-grid";
import { GIF_ICON_NAME, GifIcon } from "@/components/gif-icon";
import { WindowGifDrop } from "@/components/window-drop";
import { filterSaved, useGifLibrary } from "@/hooks/useGifLibrary";
import { useKlipyFeed } from "@/hooks/useKlipyFeed";
import { REACTION_ITEM_ID, REACTION_PROVIDER_ID } from "@/lib/reaction";
import { saveGifFiles } from "@/lib/upload";
import { cn } from "@/lib/utils";

type GalleryTab = "recent" | "saved" | "klipy";

const TABS: readonly { id: GalleryTab; label: string }[] = [
  { id: "recent", label: "Recent" },
  { id: "saved", label: "Saved" },
  { id: "klipy", label: "KLIPY" },
];

const SEARCH_DEBOUNCE_MS = 300;
const LEAVE_MS = 200;

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function resolveComposerProjectId(composer: PluginComposerApi): string | null {
  if (composer.scope.kind === "thread" || composer.scope.kind === "queued-message") {
    return composer.scope.projectId;
  }
  if (composer.scope.kind === "new-thread") {
    return composer.scope.projectId ?? composer.selection?.projectId ?? null;
  }
  return composer.selection?.projectId ?? null;
}

function EmptyState({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center transition-[opacity,translate] duration-300 ease-out starting:opacity-0 motion-safe:starting:translate-y-1.5">
      <GifIcon className="mb-3 size-8 text-muted-foreground" />
      <p className="text-sm font-medium text-foreground">{title}</p>
      {description && (
        <p className="mt-1 max-w-[340px] text-xs text-muted-foreground">{description}</p>
      )}
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

const ICON_BUTTON_CLASS =
  "flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

export function GifGalleryPopup({
  composer,
  onClose,
}: {
  composer: PluginComposerApi;
  onClose: () => void;
}) {
  const pluginId = experimental_usePluginId();
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const { values: settingsValues } = useSettings();

  const sendImmediately = settingsValues?.sendImmediately === true;
  const allowAllModels = settingsValues?.allowAllModels === true;
  const extraModelPatterns =
    typeof settingsValues?.extraModelPatterns === "string"
      ? settingsValues.extraModelPatterns
      : "";

  const modelCheck = useMemo(
    () =>
      isModelGifSupported(composer.selection?.model, {
        allowAllModels,
        extraModelPatterns,
      }),
    [composer.selection?.model, allowAllModels, extraModelPatterns],
  );

  const [activeTab, setActiveTab] = useState<GalleryTab>("recent");
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS);

  const { library, reload } = useGifLibrary();
  const savedItems = library?.saved ?? [];
  const visibleSaved = filterSaved(savedItems, query);

  const { feed, refreshing, loadMore, retry } = useKlipyFeed(debouncedQuery, activeTab === "klipy");

  const [leavingId, setLeavingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const klipyScrollRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  useEffect(() => {
    klipyScrollRef.current?.scrollTo({ top: 0 });
  }, [feed.query]);

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { root: klipyScrollRef.current, rootMargin: "240px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [feed.items.length, loadMore]);

  const savedKlipyIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of library?.saved ?? []) {
      if (item.sourceKind === "klipy" && item.sourceId) {
        ids.add(item.sourceId);
      }
    }
    return ids;
  }, [library]);

  const handleUploadFiles = async (files: FileList | File[]) => {
    if (files.length === 0) return;
    // Copy now: clearing the file input empties its live FileList.
    const list = Array.from(files);
    setUploading(true);
    const saved = await saveGifFiles(rpc, list);
    if (saved.length > 0) {
      setActiveTab("saved");
      setQuery("");
      await reload();
    }
    setUploading(false);
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      void handleUploadFiles(event.target.files);
      event.target.value = "";
    }
  };

  const handlePickGif = async (
    source:
      | { kind: "local"; id: string }
      | { kind: "klipy"; gif: KlipyGif },
    event: MouseEvent,
  ) => {
    if (busyId) return;
    if (!modelCheck.supported) {
      toast.error(modelCheck.reason ?? "Current model does not support video GIFs.");
      return;
    }

    const projectId = resolveComposerProjectId(composer);
    if (!projectId) {
      toast.error("Select a project first to attach a GIF.");
      return;
    }

    const keyId = source.kind === "local" ? source.id : source.gif.id;
    const shouldSendNow = sendImmediately ? !event.shiftKey : event.shiftKey || event.metaKey || event.ctrlKey;

    setBusyId(keyId);
    try {
      const { attachment } = await rpc.call("prepare_attachment", {
        projectId,
        source,
      });

      composer.replace((current) => ({
        text: current.text,
        mentions: [...current.mentions],
        attachments: [...current.attachments, attachment],
      }));
      const hasPill = composer.draft.mentions.some(
        (mention) =>
          mention.kind === "plugin" &&
          mention.pluginId === pluginId &&
          mention.provider === REACTION_PROVIDER_ID,
      );
      if (!hasPill) {
        const needsSpace = composer.text !== "" && !/\s$/.test(composer.text);
        composer.insert(
          [
            ...(needsSpace ? [" "] : []),
            {
              kind: "plugin",
              pluginId,
              provider: REACTION_PROVIDER_ID,
              id: REACTION_ITEM_ID,
              label: "GIF",
              icon: GIF_ICON_NAME,
              // Ignored on insert: the position comes from `at`.
              from: 0,
              to: 0,
            },
            " ",
          ],
          { at: "end" },
        );
      }

      onClose();

      if (shouldSendNow) {
        try {
          await composer.submit();
        } catch {
          // Composer already displays its own error toast on submit failure
        }
      } else {
        composer.focus();
      }
    } catch (error) {
      experimental_showErrorToast({
        error,
        fallbackMessage: "Failed to attach GIF",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveKlipy = async (gif: KlipyGif) => {
    if (busyId) return;
    setBusyId(`save:${gif.id}`);
    try {
      await rpc.call("local_save_klipy", {
        klipyId: gif.id,
        title: gif.title,
        mp4Url: gif.mp4Url,
        width: gif.width,
        height: gif.height,
      });
      await reload();
    } catch (error) {
      experimental_showErrorToast({
        error,
        fallbackMessage: "Failed to save GIF",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteLocal = async (gif: LocalGif) => {
    if (busyId) return;
    setBusyId(`del:${gif.id}`);
    try {
      // Shrink first: deleting broadcasts a reload that drops the tile right away.
      setLeavingId(gif.id);
      await new Promise((resolve) => window.setTimeout(resolve, LEAVE_MS));
      await rpc.call("local_delete", { id: gif.id });
      await reload();
    } catch (error) {
      experimental_showErrorToast({
        error,
        fallbackMessage: "Failed to delete GIF",
      });
    } finally {
      setLeavingId(null);
      setBusyId(null);
    }
  };

  const openPluginSettings = () => {
    onClose();
    navigate.experimental_toSettings();
  };

  const pickHint = sendImmediately
    ? "Click to send, Shift+click to attach"
    : "Click to attach, Shift+click to send";

  const localTile = (gif: LocalGif, removable: boolean) => (
    <GifTile
      key={`local:${gif.id}`}
      src={`/api/v1/plugins/${encodeURIComponent(pluginId)}/http/local?id=${encodeURIComponent(gif.id)}`}
      mimeType={gif.mimeType}
      title={gif.title}
      hint={pickHint}
      width={gif.width}
      height={gif.height}
      busy={busyId === gif.id}
      leaving={leavingId === gif.id}
      onPick={(event) => void handlePickGif({ kind: "local", id: gif.id }, event)}
      onMeasure={(width, height) => {
        // Only saves a layout shift next time, so a failure can be ignored.
        rpc.call("local_set_size", { id: gif.id, width, height }).catch(() => {});
      }}
      action={
        removable
          ? {
              icon: "Trash2",
              label: "Remove from saved",
              destructive: true,
              onClick: () => void handleDeleteLocal(gif),
            }
          : undefined
      }
    />
  );

  const klipyTile = (gif: KlipyGif) => {
    const isSaved = savedKlipyIds.has(gif.id);
    return (
      <GifTile
        key={`klipy:${gif.id}`}
        src={gif.previewUrl}
        mimeType={gif.previewMimeType}
        title={gif.title}
        hint={pickHint}
        width={gif.width}
        height={gif.height}
        busy={busyId === gif.id || busyId === `save:${gif.id}`}
        onPick={(event) => void handlePickGif({ kind: "klipy", gif }, event)}
        action={{
          icon: isSaved ? "Check" : "Star",
          label: isSaved ? "Saved" : "Save",
          pinned: isSaved,
          disabled: isSaved,
          onClick: () => void handleSaveKlipy(gif),
        }}
      />
    );
  };

  const renderRecent = () => {
    if (!library) return <GifGridSkeleton />;
    if (library.recent.length === 0) {
      return (
        <EmptyState title="No recent GIFs yet" description="GIFs you attach or send show up here.">
          <Button size="sm" onClick={() => setActiveTab("klipy")}>
            Browse KLIPY
          </Button>
          {library.saved.length > 0 && (
            <Button size="sm" variant="outline" onClick={() => setActiveTab("saved")}>
              Open saved
            </Button>
          )}
        </EmptyState>
      );
    }
    return (
      <GifGrid>
        {library.recent.map((item) =>
          item.kind === "local" ? localTile(item.gif, false) : klipyTile(item.gif),
        )}
      </GifGrid>
    );
  };

  const renderSaved = () => {
    if (!library) return <GifGridSkeleton />;
    if (visibleSaved.length > 0) {
      return <GifGrid>{visibleSaved.map((gif) => localTile(gif, true))}</GifGrid>;
    }
    if (savedItems.length > 0) {
      return (
        <EmptyState title={`No saved GIFs match “${query.trim()}”`}>
          <Button size="sm" onClick={() => setActiveTab("klipy")}>
            Search KLIPY
          </Button>
        </EmptyState>
      );
    }
    return (
      <EmptyState
        title="No saved GIFs yet"
        description="Drop MP4, GIF or WebM files anywhere in the window, or star GIFs you find on KLIPY."
      >
        <Button size="sm" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
          Upload files
        </Button>
        <Button size="sm" variant="outline" onClick={() => setActiveTab("klipy")}>
          Browse KLIPY
        </Button>
      </EmptyState>
    );
  };

  const renderKlipy = () => {
    if (feed.status === "loading") return <GifGridSkeleton />;
    if (feed.status === "unconfigured") {
      return (
        <EmptyState
          title="Connect KLIPY to search GIFs"
          description="Get a free API key and paste it in the plugin settings. Saved GIFs work without it."
        >
          <Button size="sm" onClick={openPluginSettings}>
            Open settings
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => navigate.openUrl("https://partner.klipy.com")}
          >
            Get a free key
          </Button>
        </EmptyState>
      );
    }
    if (feed.items.length === 0) {
      if (feed.status === "error") {
        return (
          <EmptyState title="KLIPY did not load" description={feed.error ?? undefined}>
            <Button size="sm" variant="outline" onClick={retry}>
              Try again
            </Button>
          </EmptyState>
        );
      }
      return (
        <EmptyState
          title={feed.query ? `Nothing found for “${feed.query}”` : "No trending GIFs"}
        />
      );
    }
    return (
      <>
        <GifGrid>{feed.items.map(klipyTile)}</GifGrid>
        {feed.hasNext && <div ref={loadMoreRef} className="h-px" />}
        {feed.status === "error" && (
          <p className="py-3 text-center text-xs text-destructive">{feed.error}</p>
        )}
        <p className="pt-3 text-center text-[11px] text-muted-foreground">Powered by KLIPY</p>
      </>
    );
  };

  const searchLabel = activeTab === "saved" ? "Search saved GIFs" : "Search KLIPY";
  const panels = { recent: renderRecent, saved: renderSaved, klipy: renderKlipy };

  return (
    <div
      data-bb-plugin-root
      data-bb-plugin={pluginId}
      className="relative flex h-[min(600px,65dvh)] w-full flex-col text-foreground"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,image/gif,video/webm,.mp4,.gif,.webm"
        multiple
        className="hidden"
        onChange={handleFileInputChange}
      />

      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border py-2 pr-2 pl-4">
        <div className="flex min-w-[180px] flex-1 items-center gap-2">
          <Icon name="Search" className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={searchInputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              // Recent is a landing screen; typing there means looking for something new.
              if (activeTab === "recent" && event.target.value.trim()) setActiveTab("klipy");
            }}
            placeholder={searchLabel}
            aria-label={searchLabel}
            autoComplete="off"
            className="h-8 min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-foreground shadow-none outline-none ring-0 placeholder:text-muted-foreground focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 max-md:pointer-coarse:text-base"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                searchInputRef.current?.focus();
              }}
              className={ICON_BUTTON_CLASS}
            >
              <Icon name="X" className="size-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 max-sm:w-full max-sm:[&>[role=tablist]]:mr-auto">
          <div
            className="relative mr-1 flex items-center rounded-md bg-muted p-0.5"
            role="tablist"
            aria-label="GIF source"
          >
            <span
              aria-hidden="true"
              style={{ translate: `${TABS.findIndex((tab) => tab.id === activeTab) * 100}% 0` }}
              className="absolute top-0.5 left-0.5 h-7 w-16 rounded-[5px] bg-background shadow-xs transition-[translate] duration-200 ease-out motion-reduce:transition-none"
            />
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  searchInputRef.current?.focus();
                }}
                className={cn(
                  "relative h-7 w-16 rounded-[5px] text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  activeTab === tab.id
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            title="Upload MP4, GIF or WebM"
            aria-label="Upload MP4, GIF or WebM"
            className={ICON_BUTTON_CLASS}
          >
            <Icon
              name={uploading ? "Spinner" : "Plus"}
              className={cn("size-4", uploading && "animate-spin")}
            />
          </button>
          <button
            type="button"
            onClick={openPluginSettings}
            title="GIF Reactions settings"
            aria-label="GIF Reactions settings"
            className={ICON_BUTTON_CLASS}
          >
            <Icon name="Settings" className="size-4" />
          </button>
        </div>
      </div>

      {!modelCheck.supported && (
        <p className="shrink-0 border-b border-border px-3 py-2 text-xs text-muted-foreground">
          {modelCheck.reason}
        </p>
      )}

      {/* Every panel stays mounted, so switching tabs does not reload its media. */}
      {TABS.map((tab) => (
        <div
          key={tab.id}
          ref={tab.id === "klipy" ? klipyScrollRef : undefined}
          data-gif-scroller
          hidden={activeTab !== tab.id}
          className={cn(
            "min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 transition-opacity duration-200 ease-out starting:opacity-0",
            tab.id === "klipy" && refreshing && feed.items.length > 0 && "opacity-50",
          )}
        >
          {panels[tab.id]()}
        </div>
      ))}

      <WindowGifDrop onFiles={(files) => void handleUploadFiles(files)} />
    </div>
  );
}
