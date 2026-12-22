import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { ChatGifPlayer } from "@/components/chat-gif-player";
import { GIF_ICON_NAME, GifIcon } from "@/components/gif-icon";
import { GalleryModal, openGallery } from "@/components/gallery-modal";
import { KlipyKeyStatus } from "@/components/klipy-key-status";
import { isModelGifSupported, type ModelSupportOptions } from "@/lib/model-support";

let latestModelOptions: ModelSupportOptions = {
  allowAllModels: false,
  extraModelPatterns: "",
};

function syncModelOptions(next: ModelSupportOptions): void {
  latestModelOptions = next;
}

function GalleryModalWithSync() {
  return <GalleryModal onModelOptionsSync={syncModelOptions} />;
}

export default definePluginApp((app) => {
  app.experimental_icons.register({ name: GIF_ICON_NAME, component: GifIcon });

  app.composer.customize({
    id: "gif-reactions-composer",
    plusMenu: [
      {
        id: "open-gif-reactions",
        label: "GIF",
        icon: GIF_ICON_NAME,
        description: "Pick a saved GIF or search KLIPY (Gemini & Codex Astra 6.3+)",
        disabled: (composer) =>
          !isModelGifSupported(composer.selection?.model, latestModelOptions).supported,
        run: ({ composer }) => {
          openGallery(composer);
        },
      },
    ],
  });

  app.composer.experimental_registerCommand({
    id: "open-gif-reactions",
    title: "GIF Reactions: Open picker",
    defaultShortcut: { key: "g", mod: true, shift: true },
    isAvailable: ({ composer }) =>
      isModelGifSupported(composer.selection?.model, latestModelOptions).supported,
    run: ({ composer }) => {
      openGallery(composer);
    },
  });

  app.slots.settingsSection({
    id: "klipy-key",
    title: "KLIPY API key",
    component: KlipyKeyStatus,
  });

  app.slots.experimental_appOverlay({
    id: "gif-reactions",
    component: GalleryModalWithSync,
  });

  app.slots.experimental_messageMetadata({
    id: "chat-gif-player",
    placement: "above",
    component: ChatGifPlayer,
  });
});
