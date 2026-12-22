import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import {
  fetchKlipyMedia,
  isAllowedKlipyMediaUrl,
  maskApiKey,
  parseKlipyResponse,
} from "../lib/klipy.js";
import {
  buildRangeMediaResponse,
  LOCAL_GIF_MIGRATIONS,
  LocalGifStore,
  normalizeMediaMimeType,
} from "../lib/local-store.js";
import { isModelGifSupported } from "../lib/model-support.js";

describe("isModelGifSupported", () => {
  test("allows Gemini models and Codex GPT-6.3-Astra+", () => {
    expect(isModelGifSupported("gemini-4-neon").supported).toBe(true);
    expect(isModelGifSupported("gemini-4-carbon").supported).toBe(true);
    expect(isModelGifSupported("gemini-helium").supported).toBe(true);
    expect(isModelGifSupported("google/gemini-3-pro").supported).toBe(true);
    expect(isModelGifSupported("gpt-6.3-astra").supported).toBe(true);
    expect(isModelGifSupported("gpt-6.4-astra").supported).toBe(true);
    expect(isModelGifSupported("gpt-7-astra").supported).toBe(true);
  });

  test("blocks unsupported models by default", () => {
    expect(isModelGifSupported("claude-opus-5-5").supported).toBe(false);
    expect(isModelGifSupported("gpt-6.2-astra").supported).toBe(false);
    expect(isModelGifSupported(null).supported).toBe(false);
  });

  test("honors allowAllModels and extraModelPatterns", () => {
    expect(isModelGifSupported("claude-opus-5-5", { allowAllModels: true }).supported).toBe(true);
    expect(
      isModelGifSupported("custom-video-v2", { extraModelPatterns: "custom-video-*" }).supported,
    ).toBe(true);
  });
});

describe("Klipy parsing and URL validation", () => {
  test("masks the API key without revealing short ones", () => {
    expect(maskApiKey("abcd1234567890wxyz")).toBe("abcd••••••••wxyz");
    expect(maskApiKey("short-key")).toBe("••••••••");
    expect(maskApiKey("  ")).toBeNull();
    expect(maskApiKey(undefined)).toBeNull();
  });

  test("accepts only HTTPS klipy.com hosts", () => {
    expect(isAllowedKlipyMediaUrl("https://static.klipy.com/ii/abc/test.mp4")).toBe(true);
    expect(isAllowedKlipyMediaUrl("http://static.klipy.com/ii/abc/test.mp4")).toBe(false);
    expect(isAllowedKlipyMediaUrl("https://evil.example.com/test.mp4")).toBe(false);
  });

  test("normalizes tiered Klipy GIF responses", () => {
    const parsed = parseKlipyResponse({
      result: true,
      data: {
        data: [
          {
            id: 12345,
            slug: "hello-wave",
            title: "Hello Wave",
            file: {
              hd: {
                mp4: {
                  url: "https://static.klipy.com/ii/1/hd.mp4",
                  width: 480,
                  height: 360,
                  size: 120000,
                },
              },
              sm: {
                mp4: {
                  url: "https://static.klipy.com/ii/1/sm.mp4",
                  width: 220,
                  height: 165,
                  size: 45000,
                },
              },
            },
          },
        ],
        has_next: true,
      },
    });

    expect(parsed.hasNext).toBe(true);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.id).toBe("12345");
    expect(parsed.items[0]?.previewUrl).toBe("https://static.klipy.com/ii/1/sm.mp4");
    expect(parsed.items[0]?.mp4Url).toBe("https://static.klipy.com/ii/1/hd.mp4");
  });
});

describe("fetchKlipyMedia", () => {
  const realFetch = globalThis.fetch;
  const start = "https://static.klipy.com/a.mp4";
  let requested: string[] = [];

  function stubFetch(respond: (url: string) => Response) {
    requested = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      requested.push(String(input));
      return respond(String(input));
    }) as typeof fetch;
  }

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("follows redirects inside klipy.com only", async () => {
    stubFetch((url) =>
      url === start
        ? new Response(null, { status: 302, headers: { location: "/b.mp4" } })
        : new Response(new Uint8Array([1, 2]), { headers: { "content-type": "video/mp4" } }),
    );
    const media = await fetchKlipyMedia(start, 10);
    expect(media.bytes).toEqual(new Uint8Array([1, 2]));
    expect(media.contentType).toBe("video/mp4");
    expect(requested).toEqual([start, "https://static.klipy.com/b.mp4"]);

    stubFetch(
      () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/x" } }),
    );
    await expect(fetchKlipyMedia(start, 10)).rejects.toThrow("klipy.com");
    expect(requested).toEqual([start]);
  });

  test("stops at the size limit", async () => {
    stubFetch(() => new Response(new Uint8Array(11)));
    await expect(fetchKlipyMedia(start, 10)).rejects.toThrow("too large");
  });
});

describe("LocalGifStore and range responses", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  test("saves, searches, deduplicates, reads, and deletes local GIFs", () => {
    const root = mkdtempSync(path.join(tmpdir(), "bb-gif-reactions-"));
    tempDirs.push(root);
    const db = new Database(path.join(root, "data.db"));
    for (const stmt of LOCAL_GIF_MIGRATIONS) {
      db.exec(stmt);
    }

    const store = new LocalGifStore(db, path.join(root, "files"));
    const sample = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);

    const saved = store.save({
      bytes: sample,
      mimeType: "video/mp4",
      filename: "judy-hopps.mp4",
      title: "Judy Hopps",
      tags: "zootopia ticket",
      sourceKind: "klipy",
      sourceId: "klipy-42",
    });

    const deduped = store.save({
      bytes: sample,
      mimeType: "video/mp4",
      filename: "judy-hopps.mp4",
      title: "Judy Hopps",
      sourceKind: "klipy",
      sourceId: "klipy-42",
    });

    expect(deduped.id).toBe(saved.id);
    expect(store.list("zootopia")).toHaveLength(1);
    expect(store.list("unmatched")).toHaveLength(0);

    const loaded = store.readBytes(saved.id);
    expect(loaded?.bytes.byteLength).toBe(8);

    expect(store.delete(saved.id)).toBe(true);
    expect(store.list()).toHaveLength(0);
    db.close();
  });

  test("lists recently used GIFs once each, newest first", () => {
    const root = mkdtempSync(path.join(tmpdir(), "bb-gif-reactions-"));
    tempDirs.push(root);
    const db = new Database(path.join(root, "data.db"));
    for (const stmt of LOCAL_GIF_MIGRATIONS) db.exec(stmt);
    const store = new LocalGifStore(db, path.join(root, "files"));
    const klipy = (id: string) => ({
      id,
      slug: id,
      title: id,
      previewUrl: `https://static.klipy.com/${id}.mp4`,
      previewMimeType: "video/mp4" as const,
      mp4Url: `https://static.klipy.com/${id}.mp4`,
      width: 100,
      height: 100,
      sizeBytes: null,
    });
    const upload = store.save({
      bytes: new Uint8Array([1]),
      mimeType: "video/mp4",
      filename: "mine.mp4",
      sourceKind: "upload",
    });
    expect(store.listRecent()).toEqual([]);

    store.recordRecent({ kind: "klipy", gif: klipy("a") });
    store.recordRecent({ kind: "local", gif: upload });
    expect(store.listRecent().map((item) => item.gif.id)).toEqual([upload.id, "a"]);

    // Saving a used KLIPY GIF swaps its entry for the saved file; deleting swaps it back.
    const saved = store.save({
      bytes: new Uint8Array([2]),
      mimeType: "video/mp4",
      filename: "a.mp4",
      sourceKind: "klipy",
      sourceId: "a",
    });
    store.recordRecent({ kind: "local", gif: saved });
    expect(store.listRecent()).toHaveLength(2);
    expect(store.listRecent().some((item) => item.gif.id === saved.id)).toBe(true);
    store.delete(saved.id);
    store.delete(upload.id);
    expect(store.listRecent()).toEqual([{ kind: "klipy", gif: klipy("a") }]);

    for (let i = 0; i < 50; i += 1) store.recordRecent({ kind: "klipy", gif: klipy(`k${i}`) });
    expect(store.listRecent()).toHaveLength(40);
    db.close();
  });

  test("builds 200 and 206 Range responses", async () => {
    const bytes = new Uint8Array([10, 20, 30, 40, 50]);
    const full = buildRangeMediaResponse(bytes, "video/mp4", null);
    expect(full.status).toBe(200);
    expect(full.headers.get("content-length")).toBe("5");

    const partial = buildRangeMediaResponse(bytes, "video/mp4", "bytes=1-3");
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe("bytes 1-3/5");
    expect(new Uint8Array(await partial.arrayBuffer())).toEqual(new Uint8Array([20, 30, 40]));
  });

  test("normalizes supported media mime types", () => {
    expect(normalizeMediaMimeType("video/mp4; codecs=avc1")).toBe("video/mp4");
    expect(normalizeMediaMimeType("", "funny.gif")).toBe("image/gif");
    expect(normalizeMediaMimeType("text/plain", "notes.txt")).toBeNull();
  });
});
