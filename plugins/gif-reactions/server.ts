import { randomUUID } from "node:crypto";
import {
  defineRpcContract,
  experimental_PluginRpcRefusal,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  fetchKlipyMedia,
  fetchKlipyTrending,
  isAllowedKlipyMediaUrl,
  KlipyMediaError,
  klipyGifSchema,
  maskApiKey,
  searchKlipyGifs,
} from "./lib/klipy.js";
import {
  ALLOWED_MEDIA_MIME_TYPES,
  buildRangeMediaResponse,
  LOCAL_GIF_MIGRATIONS,
  LocalGifStore,
  type RecentGif,
  localGifSchema,
  MAX_LOCAL_GIF_BYTES,
  normalizeMediaMimeType,
  recentGifSchema,
  sanitizeFilename,
} from "./lib/local-store.js";
import { REACTION_NOTE, REACTION_PROVIDER_ID } from "./lib/reaction.js";

const LOCAL_GIFS_CHANGED = "local-gifs-changed";

const preparedAttachmentSchema = z.object({
  type: z.enum(["localFile", "localImage"]),
  path: z.string(),
  name: z.string(),
  mimeType: z.enum(ALLOWED_MEDIA_MIME_TYPES),
  sizeBytes: z.number().int().nonnegative(),
  sourceProjectId: z.string(),
});

const chatMediaItemSchema = z.object({
  path: z.string(),
  name: z.string(),
  mimeType: z.enum(ALLOWED_MEDIA_MIME_TYPES),
});

export type PreparedGifAttachment = z.infer<typeof preparedAttachmentSchema>;
export type ChatMediaItem = z.infer<typeof chatMediaItemSchema>;
export type { LocalGif, RecentGif } from "./lib/local-store.js";
export type { KlipyGif } from "./lib/klipy.js";

export const rpcContract = defineRpcContract({
  config_status: {
    input: z.null(),
    output: z.object({
      /** For display only; null when no key is stored. */
      maskedKlipyKey: z.string().nullable(),
    }),
  },
  local_list: {
    input: z.object({ query: z.string().max(200).optional() }).strict(),
    output: z.object({
      items: z.array(localGifSchema),
    }),
  },
  recent_list: {
    input: z.null(),
    output: z.object({
      items: z.array(recentGifSchema),
    }),
  },
  local_set_size: {
    input: z
      .object({
        id: z.string().min(1).max(64),
        width: z.number().int().min(1).max(20000),
        height: z.number().int().min(1).max(20000),
      })
      .strict(),
    output: z.object({ ok: z.boolean() }),
  },
  local_upload: {
    input: z
      .object({
        filename: z.string().min(1).max(200),
        mimeType: z.string().max(100).optional(),
        base64: z.string().min(1),
        title: z.string().max(120).optional(),
        tags: z.string().max(300).optional(),
      })
      .strict(),
    output: z.object({
      item: localGifSchema,
    }),
  },
  local_save_klipy: {
    input: z
      .object({
        klipyId: z.string().min(1).max(120),
        title: z.string().max(200),
        mp4Url: z.string().url(),
        width: z.number().int().positive().nullable().optional(),
        height: z.number().int().positive().nullable().optional(),
        tags: z.string().max(300).optional(),
      })
      .strict(),
    output: z.object({
      item: localGifSchema,
    }),
  },
  local_save_attachment: {
    input: z
      .object({
        projectId: z.string().min(1).max(120),
        path: z.string().min(1).max(300),
        title: z.string().max(200).optional(),
      })
      .strict(),
    output: z.object({
      item: localGifSchema,
    }),
  },
  local_delete: {
    input: z.object({ id: z.string().min(1).max(64) }).strict(),
    output: z.object({ deleted: z.boolean() }),
  },
  klipy_trending: {
    input: z
      .object({
        page: z.number().int().min(1).max(20).optional(),
        perPage: z.number().int().min(8).max(50).optional(),
      })
      .strict(),
    output: z.object({
      configured: z.boolean(),
      items: z.array(klipyGifSchema),
      hasNext: z.boolean(),
    }),
  },
  klipy_search: {
    input: z
      .object({
        query: z.string().trim().min(1).max(160),
        page: z.number().int().min(1).max(20).optional(),
        perPage: z.number().int().min(8).max(50).optional(),
      })
      .strict(),
    output: z.object({
      configured: z.boolean(),
      items: z.array(klipyGifSchema),
      hasNext: z.boolean(),
    }),
  },
  prepare_attachment: {
    input: z
      .object({
        projectId: z.string().min(1).max(120),
        source: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("local"), id: z.string().min(1).max(64) }).strict(),
          z
            .object({
              kind: z.literal("klipy"),
              gif: klipyGifSchema,
            })
            .strict(),
        ]),
      })
      .strict(),
    output: z.object({
      attachment: preparedAttachmentSchema,
    }),
  },
  message_media: {
    input: z
      .object({
        threadId: z.string().min(1).max(120),
        messageSeq: z.number().int().min(1),
      })
      .strict(),
    output: z.object({
      projectId: z.string().nullable(),
      items: z.array(chatMediaItemSchema),
      /** The message is nothing but these GIFs: no text, no other attachments. */
      mediaOnly: z.boolean(),
    }),
  },
});

async function downloadKlipyMedia(
  mp4Url: string,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; mimeType: "video/mp4" | "image/gif" | "video/webm" }> {
  const { bytes, contentType } = await fetchKlipyMedia(mp4Url, MAX_LOCAL_GIF_BYTES, signal).catch(
    (error: unknown) => {
      if (error instanceof KlipyMediaError) {
        throw new experimental_PluginRpcRefusal({ code: "invalid", message: error.message });
      }
      throw error;
    },
  );
  const mimeType = normalizeMediaMimeType(contentType, new URL(mp4Url).pathname) ?? "video/mp4";
  return { bytes, mimeType };
}

const reactionMentionSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  resource: z.object({
    kind: z.literal("plugin"),
    itemId: z.string().startsWith(`${REACTION_PROVIDER_ID}:`),
    pluginId: z.literal("gif-reactions"),
  }),
});

/** The user's own words: a message of just a GIF still carries the gallery's pill as text. */
function textWithoutReactionPills(block: Record<string, unknown>): string {
  let text = typeof block.text === "string" ? block.text : "";
  const mentions: unknown[] = Array.isArray(block.mentions) ? block.mentions : [];
  const pills = mentions
    .map((mention) => reactionMentionSchema.safeParse(mention).data)
    .filter((mention) => mention !== undefined)
    .sort((a, b) => b.start - a.start);
  for (const { start, end } of pills) text = text.slice(0, start) + text.slice(end);
  return text;
}

function extractMediaFromTurnEvent(eventData: unknown): {
  items: ChatMediaItem[];
  mediaOnly: boolean;
} {
  const input =
    typeof eventData === "object" && eventData !== null
      ? (eventData as { input?: unknown }).input
      : null;
  if (!Array.isArray(input)) return { items: [], mediaOnly: false };

  const items: ChatMediaItem[] = [];
  let hasOther = false;
  for (const block of input) {
    if (typeof block !== "object" || block === null) continue;
    const record = block as Record<string, unknown>;
    if (record.visibility === "agent-only") continue;
    if (record.type === "text") {
      if (textWithoutReactionPills(record).trim()) hasOther = true;
      continue;
    }
    const filePath = typeof record.path === "string" ? record.path : "";
    const name = typeof record.name === "string" ? record.name : filePath;
    const rawMime = typeof record.mimeType === "string" ? record.mimeType : undefined;
    const isFile = record.type === "localFile" || record.type === "localImage";
    const mimeType = isFile && filePath ? normalizeMediaMimeType(rawMime, name || filePath) : null;
    if (!mimeType) {
      hasOther = true;
      continue;
    }
    items.push({ path: filePath, name, mimeType });
  }
  return { items, mediaOnly: items.length > 0 && !hasOther };
}

export default async function plugin(bb: BbPluginApi) {
  bb.log.info("loaded");

  const settings = bb.settings.define({
    klipyApiKey: {
      type: "string",
      label: "KLIPY API key",
      secret: true,
    },
    klipyLocale: {
      type: "string",
      label: "KLIPY locale (ISO 2-letter, e.g. en, ru, us)",
      default: "en",
    },
    sendImmediately: {
      type: "boolean",
      label: "Send GIF immediately on click",
      default: false,
    },
    allowAllModels: {
      type: "boolean",
      label: "Allow all models (skip Gemini / Codex Astra 6.3+ check)",
      default: false,
    },
    extraModelPatterns: {
      type: "string",
      label: "Additional supported model patterns (one per line or comma-separated)",
      experimental_multiline: true,
      default: "",
    },
  });

  settings.onChange((next, prev) => {
    if (next.klipyApiKey !== prev.klipyApiKey) bb.realtime.publish("klipy-key-changed", {});
  });

  const db = bb.storage.database();
  bb.storage.migrate(db, [...LOCAL_GIF_MIGRATIONS]);
  const filesDir = bb.storage.experimental_directory();
  const store = new LocalGifStore(db, filesDir);

  async function getCustomerId(): Promise<string> {
    const existing = await bb.storage.kv.get<string>("klipy_customer_id");
    if (typeof existing === "string" && existing.length > 0) {
      return existing;
    }
    const created = `bb-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    await bb.storage.kv.set("klipy_customer_id", created);
    return created;
  }

  // Lightweight in-memory caches for chat message media lookups
  const threadProjectCache = new Map<string, string>();
  const messageMediaCache = new Map<
    string,
    { projectId: string | null; items: ChatMediaItem[]; mediaOnly: boolean }
  >();

  function setBoundedCache<K, V>(cache: Map<K, V>, key: K, value: V, maxSize: number): void {
    if (cache.size >= maxSize) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(key, value);
  }

  bb.http.route(
    "GET",
    "/local",
    (context) => {
      const id = context.req.query("id")?.trim() ?? "";
      if (!id) {
        return new Response("Missing id", { status: 400 });
      }
      const loaded = store.readBytes(id);
      if (!loaded) {
        return new Response("Not found", { status: 404 });
      }
      return buildRangeMediaResponse(
        loaded.bytes,
        loaded.item.mimeType,
        context.req.header("range") ?? null,
      );
    },
    { auth: "local" },
  );

  bb.http.route(
    "GET",
    "/attachment",
    async (context) => {
      const projectId = context.req.query("projectId")?.trim() ?? "";
      const attachmentPath = context.req.query("path")?.trim() ?? "";
      if (!projectId || !attachmentPath) {
        return new Response("Missing projectId or path", { status: 400 });
      }
      if (attachmentPath.includes("..")) {
        return new Response("Invalid path", { status: 400 });
      }

      try {
        const result = await bb.sdk.projects.attachments.read({
          projectId,
          path: attachmentPath,
        });
        const mimeType = normalizeMediaMimeType(result.mimeType, attachmentPath);
        if (!mimeType) {
          return new Response("Unsupported media type", { status: 415 });
        }
        return buildRangeMediaResponse(
          result.bytes,
          mimeType,
          context.req.header("range") ?? null,
        );
      } catch (error) {
        bb.log.warn(`Failed to read attachment ${projectId}/${attachmentPath}: ${String(error)}`);
        return new Response("Attachment not found", { status: 404 });
      }
    },
    { auth: "local" },
  );

  bb.ui.registerMentionProvider({
    id: REACTION_PROVIDER_ID,
    label: "GIF",
    // Pills come only from the gallery, together with their file.
    search: () => [],
    resolve: () => ({ context: REACTION_NOTE }),
  });

  bb.rpc.register(rpcContract, {
    config_status: async () => {
      const current = await settings.get();
      return { maskedKlipyKey: maskApiKey(current.klipyApiKey) };
    },

    local_list: ({ query }) => ({
      items: store.list(query),
    }),

    recent_list: () => ({ items: store.listRecent() }),

    local_set_size: ({ id, width, height }) => {
      store.setSize(id, width, height);
      return { ok: true };
    },

    local_upload: ({ filename, mimeType: rawMime, base64, title, tags }) => {
      const mimeType = normalizeMediaMimeType(rawMime, filename);
      if (!mimeType) {
        throw new experimental_PluginRpcRefusal({
          code: "invalid",
          message: "Only MP4, GIF, and WebM files are supported.",
        });
      }

      const bytes = new Uint8Array(Buffer.from(base64, "base64"));
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_LOCAL_GIF_BYTES) {
        throw new experimental_PluginRpcRefusal({
          code: "invalid",
          message: `File must be between 1 byte and ${MAX_LOCAL_GIF_BYTES / (1024 * 1024)} MB.`,
        });
      }

      const item = store.save({
        bytes,
        mimeType,
        filename,
        title,
        tags,
        sourceKind: "upload",
      });
      bb.realtime.publish(LOCAL_GIFS_CHANGED, { id: item.id, action: "added" });
      return { item };
    },

    local_save_klipy: async ({ klipyId, title, mp4Url, width, height, tags }, ctx) => {
      const { bytes, mimeType } = await downloadKlipyMedia(mp4Url, ctx.experimental_signal);
      const item = store.save({
        bytes,
        mimeType,
        filename: sanitizeFilename(title || klipyId, mimeType),
        title,
        tags,
        width: width ?? null,
        height: height ?? null,
        sourceKind: "klipy",
        sourceId: klipyId,
      });
      bb.realtime.publish(LOCAL_GIFS_CHANGED, { id: item.id, action: "added" });
      return { item };
    },

    local_save_attachment: async ({ projectId, path: attachmentPath, title }) => {
      const loaded = await bb.sdk.projects.attachments.read({
        projectId,
        path: attachmentPath,
      });
      const mimeType = normalizeMediaMimeType(loaded.mimeType, attachmentPath);
      if (!mimeType) {
        throw new experimental_PluginRpcRefusal({
          code: "invalid",
          message: "Attachment is not a supported GIF/video file.",
        });
      }
      const item = store.save({
        bytes: loaded.bytes,
        mimeType,
        filename: sanitizeFilename(title || attachmentPath, mimeType),
        title,
        sourceKind: "chat",
        sourceId: `${projectId}:${attachmentPath}`,
      });
      bb.realtime.publish(LOCAL_GIFS_CHANGED, { id: item.id, action: "added" });
      return { item };
    },

    local_delete: ({ id }) => {
      const deleted = store.delete(id);
      if (deleted) {
        bb.realtime.publish(LOCAL_GIFS_CHANGED, { id, action: "deleted" });
      }
      return { deleted };
    },

    klipy_trending: async ({ page, perPage }, ctx) => {
      const current = await settings.get();
      const apiKey = current.klipyApiKey?.trim() ?? "";
      if (!apiKey) {
        return { configured: false, items: [], hasNext: false };
      }
      const customerId = await getCustomerId();
      const result = await fetchKlipyTrending({
        apiKey,
        customerId,
        locale: current.klipyLocale || "en",
        page,
        perPage,
        signal: ctx.experimental_signal,
      });
      return { configured: true, items: result.items, hasNext: result.hasNext };
    },

    klipy_search: async ({ query, page, perPage }, ctx) => {
      const current = await settings.get();
      const apiKey = current.klipyApiKey?.trim() ?? "";
      if (!apiKey) {
        return { configured: false, items: [], hasNext: false };
      }
      const customerId = await getCustomerId();
      const result = await searchKlipyGifs({
        apiKey,
        customerId,
        locale: current.klipyLocale || "en",
        query,
        page,
        perPage,
        signal: ctx.experimental_signal,
      });
      return { configured: true, items: result.items, hasNext: result.hasNext };
    },

    prepare_attachment: async ({ projectId, source }, ctx) => {
      let bytes: Uint8Array;
      let mimeType: "video/mp4" | "image/gif" | "video/webm";
      let filename: string;
      let used: RecentGif;

      if (source.kind === "local") {
        const loaded = store.readBytes(source.id);
        if (!loaded) {
          throw new experimental_PluginRpcRefusal({
            code: "not_found",
            message: "Saved GIF was not found.",
          });
        }
        bytes = loaded.bytes;
        mimeType = loaded.item.mimeType;
        filename = loaded.item.filename;
        store.markUsed(source.id);
        used = { kind: "local", gif: loaded.item };
      } else {
        // Kept and rendered later from Recent, so it gets the same host check as the file.
        if (!isAllowedKlipyMediaUrl(source.gif.previewUrl)) {
          throw new experimental_PluginRpcRefusal({
            code: "invalid",
            message: "Only HTTPS klipy.com media URLs are allowed.",
          });
        }
        const downloaded = await downloadKlipyMedia(source.gif.mp4Url, ctx.experimental_signal);
        bytes = downloaded.bytes;
        mimeType = downloaded.mimeType;
        filename = sanitizeFilename(source.gif.title || source.gif.id, mimeType);
        used = { kind: "klipy", gif: source.gif };
      }

      const uploaded = await bb.sdk.projects.attachments.upload({
        projectId,
        clientFile: bytes,
        filename,
        mimeType,
      });

      store.recordRecent(used);
      bb.realtime.publish(LOCAL_GIFS_CHANGED, { action: "used" });

      const attachmentType: "localImage" | "localFile" =
        mimeType === "image/gif" ? "localImage" : "localFile";
      return {
        attachment: {
          type: attachmentType,
          path: uploaded.path,
          name: uploaded.name || filename,
          mimeType,
          sizeBytes: uploaded.sizeBytes || bytes.byteLength,
          sourceProjectId: projectId,
        },
      };
    },

    message_media: async ({ threadId, messageSeq }) => {
      const cacheKey = `${threadId}:${messageSeq}`;
      const cached = messageMediaCache.get(cacheKey);
      if (cached) return cached;

      // Failures reach the client, which retries; an empty result would be cached as "no media".
      let projectId = threadProjectCache.get(threadId);
      if (!projectId) {
        projectId = (await bb.sdk.threads.get({ threadId })).projectId;
        setBoundedCache(threadProjectCache, threadId, projectId, 200);
      }

      const events = await bb.sdk.threads.events.list({
        threadId,
        afterSeq: Math.max(0, messageSeq - 1),
        limit: 3,
        types: ["client/turn/requested"],
      });
      const match = events.find((event) => event.seq === messageSeq) ?? events[0];
      const result = { projectId, ...extractMediaFromTurnEvent(match?.data) };
      setBoundedCache(messageMediaCache, cacheKey, result, 500);
      return result;
    },
  });
}
