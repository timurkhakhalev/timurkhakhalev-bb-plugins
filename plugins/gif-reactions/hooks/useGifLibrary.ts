import { useCallback, useEffect, useState } from "react";
import { experimental_showErrorToast, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { LocalGif, RecentGif, rpcContract } from "@/server";

type Library = { recent: RecentGif[]; saved: LocalGif[] };

// Outlives the popup, which unmounts on every close, so reopening paints at once.
let cachedLibrary: Library | null = null;

/** Recent and saved GIFs. `library` is null only before the first load. */
export function useGifLibrary() {
  const rpc = useRpc<typeof rpcContract>();
  const [library, setLibrary] = useState<Library | null>(cachedLibrary);

  const reload = useCallback(async () => {
    try {
      const [recent, saved] = await Promise.all([
        rpc.call("recent_list"),
        rpc.call("local_list", {}),
      ]);
      cachedLibrary = { recent: recent.items, saved: saved.items };
    } catch (error) {
      experimental_showErrorToast({ error, fallbackMessage: "Failed to load GIFs" });
      cachedLibrary ??= { recent: [], saved: [] };
    }
    setLibrary(cachedLibrary);
  }, [rpc]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useRealtime("local-gifs-changed", () => {
    void reload();
  });

  return { library, reload };
}

export function filterSaved(items: LocalGif[], query: string): LocalGif[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return items;
  return items.filter((item) =>
    `${item.title}\n${item.tags}\n${item.filename}`.toLowerCase().includes(needle),
  );
}
