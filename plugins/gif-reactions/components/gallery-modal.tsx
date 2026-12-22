import { useEffect, useSyncExternalStore } from "react";
import { useSettings, type PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { GifGalleryPopup } from "@/components/gif-gallery-popup";
import type { ModelSupportOptions } from "@/lib/model-support";

type GalleryState = { open: boolean; composer: PluginComposerApi | null };

let state: GalleryState = { open: false, composer: null };
const listeners = new Set<() => void>();

function setState(next: GalleryState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Opens the gallery for the composer it was invoked from; picks go to that draft. */
export function openGallery(composer: PluginComposerApi): void {
  setState({ open: true, composer });
}

function closeGallery(): void {
  // The composer stays set so the content keeps rendering through the exit animation.
  setState({ ...state, open: false });
}

/** Mounted once per window as an app overlay, outside the composer. */
export function GalleryModal({
  onModelOptionsSync,
}: {
  onModelOptionsSync: (options: ModelSupportOptions) => void;
}) {
  const { open, composer } = useSyncExternalStore(subscribe, () => state);
  const { values } = useSettings();
  const allowAllModels = values?.allowAllModels === true;
  const extraModelPatterns =
    typeof values?.extraModelPatterns === "string" ? values.extraModelPatterns : "";

  useEffect(() => {
    onModelOptionsSync({ allowAllModels, extraModelPatterns });
  }, [allowAllModels, extraModelPatterns, onModelOptionsSync]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeGallery();
      }}
    >
      <DialogContent
        hideCloseButton
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          composer?.focus();
        }}
        className="gap-0 overflow-clip p-0 md:top-[10dvh] md:w-[min(860px,calc(100vw-4rem))] md:max-w-none md:translate-y-0 md:rounded-xl md:bg-popover md:shadow-2xl"
      >
        <DialogTitle className="sr-only">GIF gallery</DialogTitle>
        <DialogDescription className="sr-only">
          Pick a recent, saved or KLIPY GIF for your message
        </DialogDescription>
        {composer && <GifGalleryPopup composer={composer} onClose={closeGallery} />}
      </DialogContent>
    </Dialog>
  );
}
