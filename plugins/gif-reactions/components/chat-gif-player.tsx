import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  experimental_showErrorToast,
  experimental_usePluginId,
  useRpc,
  type ExperimentalMessageMetadataProps,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { ChatMediaItem, rpcContract } from "@/server";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

type CachedMediaEntry = {
  projectId: string | null;
  items: ChatMediaItem[];
  mediaOnly: boolean;
};

/** Aspect ratios of files already shown, so a remounted row keeps its height. */
const mediaSizes = new Map<string, { width: number; height: number }>();

const RETRY_DELAYS_MS = [1500, 5000];

const clientMediaCache = new Map<string, CachedMediaEntry>();

function setClientCache(key: string, value: CachedMediaEntry): void {
  if (clientMediaCache.size >= 400) {
    const first = clientMediaCache.keys().next().value;
    if (first !== undefined) clientMediaCache.delete(first);
  }
  clientMediaCache.set(key, value);
}

/**
 * bb also shows the file as a still thumbnail inside the bubble. Hide that copy
 * (and the bubble, when nothing else is in it). Plain CSS, so if bb's markup
 * changes the thumbnail just comes back.
 */
function hideNativeThumbnailsCss(rowId: string, entry: CachedMediaEntry): string {
  const row = `[data-timeline-row-id=${JSON.stringify(rowId)}] [data-message-column]`;
  const media = entry.items.map(
    (item) => `:is(video, img)[src*=${JSON.stringify(`path=${encodeURIComponent(item.path)}`)}]`,
  );
  const rules = media.map((selector) => `${row} button:has(${selector}) { display: none; }`);
  // The thumbnail strip keeps its top margin when emptied.
  rules.push(
    `${row} div.mt-2:has(${media.join(", ")}):not(:has(button + button)) { display: none; }`,
  );
  if (entry.mediaOnly) {
    rules.push(`${row} div.rounded-xl:has(${media.join(", ")}) { display: none; }`);
  }
  return rules.join("\n");
}

export function ChatGifPlayer({ message }: ExperimentalMessageMetadataProps) {
  const pluginId = experimental_usePluginId();
  const rpc = useRpc<typeof rpcContract>();

  const cacheKey = `${message.threadId}:${message.messageSeq}`;
  const [entry, setEntry] = useState<CachedMediaEntry | null>(() =>
    message.role === "user" ? (clientMediaCache.get(cacheKey) ?? null) : null,
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const [rowId, setRowId] = useState<string | null>(null);
  // bb's own thumbnail stays until ours can paint, so they swap in one frame.
  const [readyPaths, setReadyPaths] = useState<ReadonlySet<string>>(new Set());
  const [savingPath, setSavingPath] = useState<string | null>(null);

  useEffect(() => {
    // An optimistic message has no sequence yet.
    if (message.role !== "user" || message.messageSeq < 1) return;
    const cached = clientMediaCache.get(cacheKey);
    if (cached) {
      setEntry(cached);
      return;
    }

    let cancelled = false;
    let timer: number | undefined;
    const load = (attempt: number) => {
      rpc
        .call("message_media", {
          threadId: message.threadId,
          messageSeq: message.messageSeq,
        })
        .then((result) => {
          setClientCache(cacheKey, result);
          if (!cancelled) setEntry(result);
        })
        .catch(() => {
          // After the last attempt bb's own thumbnail simply stays.
          const delay = RETRY_DELAYS_MS[attempt];
          if (cancelled || delay === undefined) return;
          timer = window.setTimeout(() => load(attempt + 1), delay);
        });
    };
    load(0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cacheKey, message.messageSeq, message.role, message.threadId, rpc]);

  useLayoutEffect(() => {
    const row = rootRef.current?.closest("[data-timeline-row-id]");
    setRowId(row?.getAttribute("data-timeline-row-id") ?? null);
  }, [entry]);

  if (message.role !== "user" || !entry || !entry.projectId || entry.items.length === 0) {
    return null;
  }

  const projectId = entry.projectId;
  const ready = entry.items.every(
    (item) => readyPaths.has(item.path) || mediaSizes.has(item.path),
  );

  const markReady = (path: string, width: number, height: number) => {
    if (width && height) mediaSizes.set(path, { width, height });
    setReadyPaths((previous) =>
      previous.has(path) ? previous : new Set(previous).add(path),
    );
  };

  const handleSaveToLibrary = async (item: ChatMediaItem) => {
    if (savingPath) return;
    setSavingPath(item.path);
    try {
      await rpc.call("local_save_attachment", {
        projectId,
        path: item.path,
        title: item.name,
      });
      toast.success("Saved GIF to library");
    } catch (error) {
      experimental_showErrorToast({
        error,
        fallbackMessage: "Failed to save GIF",
      });
    } finally {
      setSavingPath(null);
    }
  };

  return (
    <div
      ref={rootRef}
      data-bb-plugin-root
      data-bb-plugin={pluginId}
      className={cn(
        "-mr-[13px] flex flex-wrap justify-end gap-1.5 transition-opacity duration-200 max-md:pointer-coarse:-mr-[11px]",
        !ready && "pointer-events-none absolute opacity-0",
      )}
    >
      {rowId && ready && <style>{hideNativeThumbnailsCss(rowId, entry)}</style>}
      {entry.items.map((item) => {
        const src = `/api/v1/plugins/${encodeURIComponent(pluginId)}/http/attachment?projectId=${encodeURIComponent(projectId)}&path=${encodeURIComponent(item.path)}`;
        return (
          <div
            key={item.path}
            className="group relative overflow-clip rounded-xl bg-muted"
          >
            {item.mimeType === "image/gif" ? (
              <img
                src={src}
                alt={item.name}
                width={mediaSizes.get(item.path)?.width}
                height={mediaSizes.get(item.path)?.height}
                onLoad={(event) =>
                  markReady(
                    item.path,
                    event.currentTarget.naturalWidth,
                    event.currentTarget.naturalHeight,
                  )
                }
                className="block h-auto max-h-[260px] w-auto max-w-[min(320px,70vw)]"
              />
            ) : (
              <video
                src={src}
                autoPlay
                loop
                muted
                playsInline
                preload="auto"
                width={mediaSizes.get(item.path)?.width}
                height={mediaSizes.get(item.path)?.height}
                onLoadedData={(event) =>
                  markReady(
                    item.path,
                    event.currentTarget.videoWidth,
                    event.currentTarget.videoHeight,
                  )
                }
                aria-label={item.name}
                className="block h-auto max-h-[260px] w-auto max-w-[min(320px,70vw)]"
              />
            )}
            <button
              type="button"
              disabled={savingPath === item.path}
              title="Save to saved GIFs"
              aria-label={`Save ${item.name} to saved GIFs`}
              onClick={() => void handleSaveToLibrary(item)}
              className="absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:opacity-100"
            >
              <Icon name="Star" className="size-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
