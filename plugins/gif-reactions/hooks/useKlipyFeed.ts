import { useCallback, useEffect, useRef, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { KlipyGif, rpcContract } from "@/server";

const PER_PAGE = 24;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_QUERIES = 20;

export type KlipyFeed = {
  /** The query `items` belong to; trails the input while a new search loads. */
  query: string;
  status: "loading" | "ready" | "unconfigured" | "error";
  items: KlipyGif[];
  hasNext: boolean;
  page: number;
  error: string | null;
};

const INITIAL: KlipyFeed = {
  query: "",
  status: "loading",
  items: [],
  hasNext: false,
  page: 0,
  error: null,
};

// Outlives the popup, which unmounts on every close.
const cache = new Map<string, { feed: KlipyFeed; at: number }>();

function readCache(query: string): KlipyFeed | null {
  const hit = cache.get(query);
  return hit && Date.now() - hit.at < CACHE_TTL_MS ? hit.feed : null;
}

function writeCache(feed: KlipyFeed): void {
  cache.delete(feed.query);
  cache.set(feed.query, { feed, at: Date.now() });
  if (cache.size > CACHE_MAX_QUERIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

/**
 * Trending when `query` is empty, search results otherwise. The previous
 * results stay up (`refreshing`) until the next ones arrive, and late replies
 * to an older query are dropped.
 */
export function useKlipyFeed(query: string, enabled: boolean) {
  const rpc = useRpc<typeof rpcContract>();
  const [feed, setFeed] = useState<KlipyFeed>(() => readCache(query) ?? INITIAL);
  const [refreshing, setRefreshing] = useState(false);
  const requestRef = useRef(0);
  const inFlightRef = useRef(false);

  const load = useCallback(
    async (page: number, kept: KlipyGif[]) => {
      const request = ++requestRef.current;
      inFlightRef.current = true;
      if (page === 1) setRefreshing(true);
      try {
        const result = query
          ? await rpc.call("klipy_search", { query, page, perPage: PER_PAGE })
          : await rpc.call("klipy_trending", { page, perPage: PER_PAGE });
        if (request !== requestRef.current) return;
        const seen = new Set(kept.map((item) => item.id));
        const next: KlipyFeed = {
          query,
          status: result.configured ? "ready" : "unconfigured",
          items: [...kept, ...result.items.filter((item) => !seen.has(item.id))],
          hasNext: result.hasNext,
          page,
          error: null,
        };
        if (next.status === "ready") writeCache(next);
        setFeed(next);
      } catch (error) {
        if (request !== requestRef.current) return;
        setFeed({
          query,
          status: "error",
          items: kept,
          hasNext: false,
          page,
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        if (request === requestRef.current) {
          inFlightRef.current = false;
          setRefreshing(false);
        }
      }
    },
    [query, rpc],
  );

  useEffect(() => {
    if (!enabled) return;
    const cached = readCache(query);
    if (cached) {
      setFeed(cached);
      setRefreshing(false);
      return;
    }
    void load(1, []);
    return () => {
      requestRef.current += 1;
      inFlightRef.current = false;
    };
  }, [enabled, load, query]);

  const loadMore = useCallback(() => {
    if (inFlightRef.current || feed.query !== query) return;
    if (feed.status !== "ready" || !feed.hasNext) return;
    void load(feed.page + 1, feed.items);
  }, [feed, load, query]);

  const retry = useCallback(() => {
    setFeed(INITIAL);
    void load(1, []);
  }, [load]);

  return { feed, refreshing, loadMore, retry };
}
