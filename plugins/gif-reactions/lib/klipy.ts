import { z } from "zod";

export const klipyGifSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  previewUrl: z.string(),
  previewMimeType: z.enum(["video/mp4", "image/gif"]),
  mp4Url: z.string(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
});

export type KlipyGif = z.infer<typeof klipyGifSchema>;

export interface KlipyPageResult {
  items: KlipyGif[];
  hasNext: boolean;
}

interface KlipyMediaVariant {
  url: string;
  width: number | null;
  height: number | null;
  sizeBytes: number | null;
}

const KLIPY_API_BASE = "https://api.klipy.com/api/v1";
const PREFERRED_SEND_MAX_BYTES = 5 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asPositiveInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  return null;
}

function asNonNegativeInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  return null;
}

/** First and last 4 characters; short keys are hidden whole, since 8 would give most of them away. */
export function maskApiKey(rawKey: string | null | undefined): string | null {
  const key = rawKey?.trim() ?? "";
  if (!key) return null;
  return key.length < 16 ? "••••••••" : `${key.slice(0, 4)}••••••••${key.slice(-4)}`;
}

export function isAllowedKlipyMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "klipy.com" || host.endsWith(".klipy.com");
  } catch {
    return false;
  }
}

/** The media itself is unusable, as opposed to a failed download. */
export class KlipyMediaError extends Error {}

const MAX_MEDIA_REDIRECTS = 3;

/** Every redirect hop must stay on klipy.com, and reading stops as soon as maxBytes is passed. */
export async function fetchKlipyMedia(
  mediaUrl: string,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; contentType: string | undefined }> {
  let url = mediaUrl;
  for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop += 1) {
    if (!isAllowedKlipyMediaUrl(url)) {
      throw new KlipyMediaError("Only HTTPS klipy.com media URLs are allowed.");
    }
    const response = await fetch(url, { signal, redirect: "manual" });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, url).toString();
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`Failed to download GIF media (HTTP ${response.status}).`);
    }

    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new KlipyMediaError("GIF media is too large to upload.");
      }
      chunks.push(value);
    }
    if (size === 0) throw new Error("Downloaded GIF media is empty.");
    return {
      bytes: new Uint8Array(Buffer.concat(chunks)),
      contentType: response.headers.get("content-type") ?? undefined,
    };
  }
  throw new Error("Failed to download GIF media (too many redirects).");
}

function readVariant(node: unknown): KlipyMediaVariant | null {
  if (!isRecord(node)) return null;
  const url = typeof node.url === "string" ? node.url.trim() : "";
  if (!url || !isAllowedKlipyMediaUrl(url)) return null;
  return {
    url,
    width: asPositiveInt(node.width),
    height: asPositiveInt(node.height),
    sizeBytes: asNonNegativeInt(node.size),
  };
}

function extractTieredVariant(
  file: Record<string, unknown>,
  tiers: readonly string[],
  format: "mp4" | "gif",
): KlipyMediaVariant | null {
  for (const tier of tiers) {
    const tierNode = file[tier];
    if (!isRecord(tierNode)) continue;
    const variant = readVariant(tierNode[format]);
    if (variant) return variant;
  }
  return null;
}

export function normalizeKlipyItem(raw: unknown): KlipyGif | null {
  if (!isRecord(raw)) return null;
  const file = isRecord(raw.file) ? raw.file : null;
  if (!file) return null;

  const rawId = raw.id ?? raw.slug;
  const id =
    typeof rawId === "string"
      ? rawId.trim()
      : typeof rawId === "number" && Number.isFinite(rawId)
        ? String(rawId)
        : "";
  if (!id) return null;

  const slug = typeof raw.slug === "string" && raw.slug.trim() ? raw.slug.trim() : id;
  const title =
    typeof raw.title === "string" && raw.title.trim()
      ? raw.title.trim()
      : slug.replace(/[-_]+/g, " ");

  // Structure A: nested by quality tier (hd / md / sm / xs)
  const previewMp4 = extractTieredVariant(file, ["sm", "md", "xs", "hd"], "mp4");
  const hdMp4 = extractTieredVariant(file, ["md", "hd", "sm", "xs"], "mp4");
  const sendMp4 =
    hdMp4 && (hdMp4.sizeBytes === null || hdMp4.sizeBytes <= PREFERRED_SEND_MAX_BYTES)
      ? hdMp4
      : (previewMp4 ?? hdMp4);

  if (sendMp4) {
    const preview = previewMp4 ?? sendMp4;
    return {
      id,
      slug,
      title,
      previewUrl: preview.url,
      previewMimeType: "video/mp4",
      mp4Url: sendMp4.url,
      width: sendMp4.width ?? preview.width,
      height: sendMp4.height ?? preview.height,
      sizeBytes: sendMp4.sizeBytes,
    };
  }

  // Structure B: direct format mapping (e.g. clips)
  const directMp4 = typeof file.mp4 === "string" ? file.mp4.trim() : "";
  if (directMp4 && isAllowedKlipyMediaUrl(directMp4)) {
    const meta = isRecord(raw.file_meta) && isRecord(raw.file_meta.mp4) ? raw.file_meta.mp4 : null;
    return {
      id,
      slug,
      title,
      previewUrl: directMp4,
      previewMimeType: "video/mp4",
      mp4Url: directMp4,
      width: meta ? asPositiveInt(meta.width) : null,
      height: meta ? asPositiveInt(meta.height) : null,
      sizeBytes: null,
    };
  }

  // Fallback to GIF if no MP4 variant exists
  const gifVariant = extractTieredVariant(file, ["sm", "md", "hd", "xs"], "gif");
  if (gifVariant) {
    return {
      id,
      slug,
      title,
      previewUrl: gifVariant.url,
      previewMimeType: "image/gif",
      mp4Url: gifVariant.url,
      width: gifVariant.width,
      height: gifVariant.height,
      sizeBytes: gifVariant.sizeBytes,
    };
  }

  return null;
}

export function parseKlipyResponse(payload: unknown): KlipyPageResult {
  if (!isRecord(payload)) return { items: [], hasNext: false };
  const outerData = isRecord(payload.data) ? payload.data : payload;
  const rawList = Array.isArray(outerData.data)
    ? outerData.data
    : Array.isArray(payload.data)
      ? payload.data
      : [];

  const items: KlipyGif[] = [];
  const seen = new Set<string>();
  for (const entry of rawList) {
    const normalized = normalizeKlipyItem(entry);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    items.push(normalized);
  }

  const hasNext = Boolean(outerData.has_next);
  return { items, hasNext };
}

function buildKlipyUrl(
  apiKey: string,
  endpoint: "trending" | "search",
  params: {
    customerId: string;
    locale: string;
    page: number;
    perPage: number;
    query?: string;
  },
): string {
  const url = new URL(`${KLIPY_API_BASE}/${encodeURIComponent(apiKey)}/gifs/${endpoint}`);
  url.searchParams.set("page", String(Math.max(1, params.page)));
  url.searchParams.set("per_page", String(Math.min(50, Math.max(8, params.perPage))));
  url.searchParams.set("customer_id", params.customerId);
  if (params.locale.trim()) {
    url.searchParams.set("locale", params.locale.trim());
  }
  if (endpoint === "search" && params.query !== undefined) {
    url.searchParams.set("q", params.query);
  }
  return url.toString();
}

async function fetchKlipyEndpoint(url: string, signal?: AbortSignal): Promise<KlipyPageResult> {
  const response = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal,
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("KLIPY API key was rejected. Check your API key in GIF Reactions settings.");
    }
    if (response.status === 429) {
      throw new Error("KLIPY rate limit reached. Try again in a moment.");
    }
    throw new Error(`KLIPY API request failed (HTTP ${response.status}).`);
  }

  const payload: unknown = await response.json();
  return parseKlipyResponse(payload);
}

export async function fetchKlipyTrending(args: {
  apiKey: string;
  customerId: string;
  locale: string;
  page?: number;
  perPage?: number;
  signal?: AbortSignal;
}): Promise<KlipyPageResult> {
  const url = buildKlipyUrl(args.apiKey, "trending", {
    customerId: args.customerId,
    locale: args.locale,
    page: args.page ?? 1,
    perPage: args.perPage ?? 24,
  });
  return fetchKlipyEndpoint(url, args.signal);
}

export async function searchKlipyGifs(args: {
  apiKey: string;
  customerId: string;
  locale: string;
  query: string;
  page?: number;
  perPage?: number;
  signal?: AbortSignal;
}): Promise<KlipyPageResult> {
  const url = buildKlipyUrl(args.apiKey, "search", {
    customerId: args.customerId,
    locale: args.locale,
    page: args.page ?? 1,
    perPage: args.perPage ?? 24,
    query: args.query,
  });
  return fetchKlipyEndpoint(url, args.signal);
}
