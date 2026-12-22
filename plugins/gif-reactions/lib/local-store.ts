import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { klipyGifSchema, type KlipyGif } from "./klipy.js";

export interface GifStoreStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): unknown;
}

export interface GifStoreDatabase {
  prepare(sql: string): GifStoreStatement;
}

export const ALLOWED_MEDIA_MIME_TYPES = ["video/mp4", "image/gif", "video/webm"] as const;
export type AllowedMediaMimeType = (typeof ALLOWED_MEDIA_MIME_TYPES)[number];

export const MAX_LOCAL_GIF_BYTES = 20 * 1024 * 1024;

export const localGifSchema = z.object({
  id: z.string(),
  title: z.string(),
  tags: z.string(),
  filename: z.string(),
  mimeType: z.enum(ALLOWED_MEDIA_MIME_TYPES),
  sizeBytes: z.number().int().nonnegative(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  sourceKind: z.enum(["upload", "klipy", "chat"]),
  sourceId: z.string().nullable(),
  createdAt: z.number().int(),
  lastUsedAt: z.number().int(),
});

export type LocalGif = z.infer<typeof localGifSchema>;

/** A GIF that was attached or sent: a saved one, or a KLIPY one that was never saved. */
export const recentGifSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("local"), gif: localGifSchema }),
  z.object({ kind: z.literal("klipy"), gif: klipyGifSchema }),
]);

export type RecentGif = z.infer<typeof recentGifSchema>;

const MAX_RECENT_GIFS = 40;

interface LocalGifRow {
  id: string;
  title: string;
  tags: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  source_kind: string;
  source_id: string | null;
  created_at: number;
  last_used_at: number;
}

export const LOCAL_GIF_MIGRATIONS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS local_gifs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '',
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    source_kind TEXT NOT NULL DEFAULT 'upload',
    source_id TEXT,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_local_gifs_last_used ON local_gifs(last_used_at DESC, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_local_gifs_source ON local_gifs(source_kind, source_id);`,
  // `key` is klipy:<id> for anything from KLIPY, saved or not, so one GIF is listed once.
  `CREATE TABLE IF NOT EXISTS recent_gifs (
    key TEXT PRIMARY KEY,
    klipy_json TEXT,
    used_at INTEGER NOT NULL
  );`,
  `INSERT OR IGNORE INTO recent_gifs (key, klipy_json, used_at)
    SELECT CASE WHEN source_kind = 'klipy' AND source_id IS NOT NULL
      THEN 'klipy:' || source_id ELSE 'local:' || id END, NULL, last_used_at
    FROM local_gifs WHERE last_used_at > created_at;`,
];

export function extensionForMimeType(mimeType: AllowedMediaMimeType): string {
  switch (mimeType) {
    case "video/mp4":
      return "mp4";
    case "image/gif":
      return "gif";
    case "video/webm":
      return "webm";
  }
}

export function normalizeMediaMimeType(
  mimeType: string | undefined,
  filename?: string,
): AllowedMediaMimeType | null {
  const cleanMime = (mimeType ?? "").split(";")[0]?.trim().toLowerCase();
  if (cleanMime === "video/mp4") return "video/mp4";
  if (cleanMime === "image/gif") return "image/gif";
  if (cleanMime === "video/webm") return "video/webm";

  const ext = filename ? path.extname(filename).toLowerCase() : "";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".gif") return "image/gif";
  if (ext === ".webm") return "video/webm";
  return null;
}

export function sanitizeFilename(raw: string, mimeType: AllowedMediaMimeType): string {
  const ext = extensionForMimeType(mimeType);
  const base = path
    .basename(raw, path.extname(raw))
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return `${base || "gif"}.${ext}`;
}

function rowToLocalGif(row: LocalGifRow): LocalGif {
  return {
    id: row.id,
    title: row.title,
    tags: row.tags,
    filename: row.filename,
    mimeType: (normalizeMediaMimeType(row.mime_type, row.filename) ?? "video/mp4") as AllowedMediaMimeType,
    sizeBytes: row.size_bytes,
    width: row.width,
    height: row.height,
    sourceKind:
      row.source_kind === "klipy" || row.source_kind === "chat" ? row.source_kind : "upload",
    sourceId: row.source_id,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

export class LocalGifStore {
  constructor(
    private readonly db: GifStoreDatabase,
    private readonly filesDir: string,
  ) {
    mkdirSync(this.filesDir, { recursive: true });
  }

  private filePath(id: string, mimeType: AllowedMediaMimeType): string {
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "");
    return path.join(this.filesDir, `${safeId}.${extensionForMimeType(mimeType)}`);
  }

  list(query?: string): LocalGif[] {
    const trimmed = (query ?? "").trim().toLowerCase();
    if (!trimmed) {
      const rows = this.db
        .prepare(
          `SELECT * FROM local_gifs ORDER BY last_used_at DESC, created_at DESC LIMIT 200`,
        )
        .all() as LocalGifRow[];
      return rows.map(rowToLocalGif);
    }

    const pattern = `%${trimmed}%`;
    const rows = this.db
      .prepare(
        `SELECT * FROM local_gifs
         WHERE lower(title) LIKE ? OR lower(tags) LIKE ? OR lower(filename) LIKE ?
         ORDER BY last_used_at DESC, created_at DESC
         LIMIT 200`,
      )
      .all(pattern, pattern, pattern) as LocalGifRow[];
    return rows.map(rowToLocalGif);
  }

  get(id: string): LocalGif | null {
    const row = this.db
      .prepare(`SELECT * FROM local_gifs WHERE id = ?`)
      .get(id) as LocalGifRow | undefined;
    return row ? rowToLocalGif(row) : null;
  }

  findBySource(sourceKind: "klipy" | "chat", sourceId: string): LocalGif | null {
    const row = this.db
      .prepare(`SELECT * FROM local_gifs WHERE source_kind = ? AND source_id = ? LIMIT 1`)
      .get(sourceKind, sourceId) as LocalGifRow | undefined;
    return row ? rowToLocalGif(row) : null;
  }

  save(input: {
    bytes: Uint8Array;
    mimeType: AllowedMediaMimeType;
    filename: string;
    title?: string;
    tags?: string;
    width?: number | null;
    height?: number | null;
    sourceKind: "upload" | "klipy" | "chat";
    sourceId?: string | null;
  }): LocalGif {
    if (input.bytes.byteLength === 0) {
      throw new Error("Cannot save an empty GIF file.");
    }
    if (input.bytes.byteLength > MAX_LOCAL_GIF_BYTES) {
      throw new Error(`GIF exceeds maximum allowed size (${MAX_LOCAL_GIF_BYTES / (1024 * 1024)} MB).`);
    }

    if (input.sourceKind !== "upload" && input.sourceId) {
      const existing = this.findBySource(input.sourceKind, input.sourceId);
      if (existing) {
        this.markUsed(existing.id);
        return this.get(existing.id) ?? existing;
      }
    }

    const id = randomUUID().replace(/-/g, "").slice(0, 12);
    const filename = sanitizeFilename(input.filename, input.mimeType);
    const title =
      (input.title ?? "").trim() ||
      path.basename(filename, path.extname(filename)).replace(/[-_]+/g, " ");
    const tags = (input.tags ?? "").trim();
    const now = Date.now();
    const targetPath = this.filePath(id, input.mimeType);

    writeFileSync(targetPath, input.bytes);

    try {
      this.db
        .prepare(
          `INSERT INTO local_gifs (
            id, title, tags, filename, mime_type, size_bytes, width, height,
            source_kind, source_id, created_at, last_used_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          title,
          tags,
          filename,
          input.mimeType,
          input.bytes.byteLength,
          input.width ?? null,
          input.height ?? null,
          input.sourceKind,
          input.sourceId ?? null,
          now,
          now,
        );
    } catch (error) {
      try {
        unlinkSync(targetPath);
      } catch {
        // Ignore cleanup failure
      }
      throw error;
    }

    return {
      id,
      title,
      tags,
      filename,
      mimeType: input.mimeType,
      sizeBytes: input.bytes.byteLength,
      width: input.width ?? null,
      height: input.height ?? null,
      sourceKind: input.sourceKind,
      sourceId: input.sourceId ?? null,
      createdAt: now,
      lastUsedAt: now,
    };
  }

  readBytes(id: string): { item: LocalGif; bytes: Uint8Array } | null {
    const item = this.get(id);
    if (!item) return null;
    const targetPath = this.filePath(item.id, item.mimeType);
    if (!existsSync(targetPath)) return null;
    return { item, bytes: new Uint8Array(readFileSync(targetPath)) };
  }

  markUsed(id: string): void {
    this.db
      .prepare(`UPDATE local_gifs SET last_used_at = ? WHERE id = ?`)
      .run(Date.now(), id);
  }

  /** Stores what the media itself reported, once, for files saved without dimensions. */
  setSize(id: string, width: number, height: number): void {
    this.db
      .prepare(`UPDATE local_gifs SET width = ?, height = ? WHERE id = ? AND width IS NULL`)
      .run(width, height, id);
  }

  recordRecent(used: RecentGif): void {
    const isKlipy = used.kind === "klipy" || used.gif.sourceKind === "klipy";
    const klipyId = used.kind === "klipy" ? used.gif.id : used.gif.sourceId;
    const key = isKlipy && klipyId ? `klipy:${klipyId}` : `local:${used.gif.id}`;
    this.db
      .prepare(
        `INSERT INTO recent_gifs (key, klipy_json, used_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           klipy_json = coalesce(excluded.klipy_json, klipy_json),
           used_at = excluded.used_at`,
      )
      .run(key, used.kind === "klipy" ? JSON.stringify(used.gif) : null, Date.now());
    this.db
      .prepare(
        `DELETE FROM recent_gifs WHERE key NOT IN (
           SELECT key FROM recent_gifs ORDER BY used_at DESC, rowid DESC LIMIT ${MAX_RECENT_GIFS}
         )`,
      )
      .run();
  }

  /** Newest first. Entries whose saved file is gone are skipped. */
  listRecent(): RecentGif[] {
    const rows = this.db
      .prepare(`SELECT key, klipy_json FROM recent_gifs ORDER BY used_at DESC, rowid DESC`)
      .all() as { key: string; klipy_json: string | null }[];
    const items: RecentGif[] = [];
    for (const row of rows) {
      const separator = row.key.indexOf(":");
      const id = row.key.slice(separator + 1);
      const saved = row.key.startsWith("klipy:") ? this.findBySource("klipy", id) : this.get(id);
      if (saved) {
        items.push({ kind: "local", gif: saved });
      } else if (row.klipy_json) {
        items.push({ kind: "klipy", gif: JSON.parse(row.klipy_json) as KlipyGif });
      }
    }
    return items;
  }

  delete(id: string): boolean {
    const item = this.get(id);
    if (!item) return false;
    this.db.prepare(`DELETE FROM local_gifs WHERE id = ?`).run(id);
    const targetPath = this.filePath(item.id, item.mimeType);
    if (existsSync(targetPath)) {
      try {
        unlinkSync(targetPath);
      } catch {
        // Ignore unlink errors
      }
    }
    return true;
  }
}

/**
 * Builds an HTTP Response for binary media with full byte-range support
 * (required by browsers/Safari/Electron for looping <video> playback).
 */
export function buildRangeMediaResponse(
  bytes: Uint8Array,
  mimeType: string,
  rangeHeader: string | null,
): Response {
  const total = bytes.byteLength;
  const baseHeaders: Record<string, string> = {
    "Content-Type": mimeType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=86400",
    "X-Content-Type-Options": "nosniff",
  };

  if (!rangeHeader || !rangeHeader.startsWith("bytes=")) {
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        ...baseHeaders,
        "Content-Length": String(total),
      },
    });
  }

  const [rawStart = "", rawEnd = ""] = rangeHeader.slice("bytes=".length).split("-", 2);
  let start: number;
  let end: number;

  if (rawStart === "") {
    const suffix = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${total}` },
      });
    }
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number.parseInt(rawStart, 10);
    end = rawEnd === "" ? total - 1 : Number.parseInt(rawEnd, 10);
  }

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end < start ||
    start >= total
  ) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${total}` },
    });
  }

  end = Math.min(end, total - 1);
  const chunk = bytes.subarray(start, end + 1);

  return new Response(new Uint8Array(chunk), {
    status: 206,
    headers: {
      ...baseHeaders,
      "Content-Range": `bytes ${start}-${end}/${total}`,
      "Content-Length": String(chunk.byteLength),
    },
  });
}
