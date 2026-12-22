import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { experimental_usePluginId } from "@get-bb/plugin-sdk/app";
import { GifIcon } from "@/components/gif-icon";
import { isGifFile, isGifMimeType } from "@/lib/upload";
import { cn } from "@/lib/utils";

// Browsers repeat dragover at least every 350 ms; silence means the drag left or was cancelled.
const DRAG_IDLE_MS = 700;

/** Names are hidden until the drop, but types are not. */
function carriesGif(data: DataTransfer | null): boolean {
  return Array.from(data?.items ?? []).some(
    (item) => item.kind === "file" && isGifMimeType(item.type),
  );
}

/**
 * While the gallery is open, dropping a GIF anywhere in the window saves it.
 * Listens on window in the bubble phase and skips events already handled.
 */
export function WindowGifDrop({ onFiles }: { onFiles: (files: File[]) => void }) {
  const pluginId = experimental_usePluginId();
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;
  const [active, setActive] = useState(false);

  useEffect(() => {
    let idleTimer: number | undefined;
    let internalDrag = false;

    const hide = () => {
      window.clearTimeout(idleTimer);
      setActive(false);
    };
    const isOurs = (event: DragEvent) =>
      !internalDrag && !event.defaultPrevented && carriesGif(event.dataTransfer);

    // Dragging an image that is already in bb is not an import.
    const onDragStart = () => {
      internalDrag = true;
    };
    const onDragEnd = () => {
      internalDrag = false;
      hide();
    };
    const onDragOver = (event: DragEvent) => {
      if (!isOurs(event)) {
        hide();
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setActive(true);
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(hide, DRAG_IDLE_MS);
    };
    const onDrop = (event: DragEvent) => {
      const files = isOurs(event) ? Array.from(event.dataTransfer?.files ?? []) : [];
      hide();
      if (!files.some(isGifFile)) return;
      event.preventDefault();
      onFilesRef.current(files);
    };

    window.addEventListener("dragstart", onDragStart, true);
    window.addEventListener("dragend", onDragEnd, true);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.clearTimeout(idleTimer);
      window.removeEventListener("dragstart", onDragStart, true);
      window.removeEventListener("dragend", onDragEnd, true);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  // Portaled: the modal clips its content and has a transform.
  return createPortal(
    <div
      data-bb-plugin-root
      data-bb-plugin={pluginId}
      data-gif-window-drop={active ? "active" : "idle"}
      aria-hidden={!active}
      className={cn(
        "pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-background/70 transition-opacity duration-150 ease-out",
        active ? "opacity-100" : "opacity-0",
      )}
    >
      <div
        className={cn(
          "flex flex-col items-center rounded-xl border border-border bg-popover px-8 py-6 text-center text-popover-foreground shadow-lg transition-[scale] duration-200 ease-out",
          !active && "motion-safe:scale-95",
        )}
      >
        <GifIcon className="mb-3 size-8" />
        <p className="text-sm font-medium">Drop to save to GIFs</p>
      </div>
    </div>,
    document.body,
  );
}
