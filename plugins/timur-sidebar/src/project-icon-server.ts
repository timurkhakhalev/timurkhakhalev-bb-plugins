// Finds a project's icon in its checkout: package.json bb branding, common
// favicon paths, the <link rel="icon"> of an index page, then a file search.
// Adapted from bb-sidebar (MIT, see THIRD_PARTY_NOTICES.md), without the
// per-project overrides and uploads.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  PROJECT_ICON_CANDIDATES,
  PROJECT_ICON_MISSING_HEADER,
  PROJECT_ICON_SEARCH_QUERIES,
  extractProjectIconHref,
  iconPathsForHref,
  manifestProjectIconPath,
  normalizeProjectIconPath,
  rankDiscoveredProjectIcons,
} from "./project-icons";

interface ResolvedIcon {
  content: string;
  contentEncoding: "base64" | "utf8";
  mimeType: string;
}

const SOURCE_FILES = [
  "index.html",
  "public/index.html",
  "app/routes/__root.tsx",
  "src/routes/__root.tsx",
  "app/root.tsx",
  "src/root.tsx",
  "src/index.html",
];
const MAX_BYTES = 1_000_000;
const HIT_CACHE_MS = 30 * 60_000;
const MISS_CACHE_MS = 5 * 60_000;

function isMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { status, code, message } = error as { status?: unknown; code?: unknown; message?: unknown };
  return (
    status === 404 ||
    code === "ENOENT" ||
    (typeof message === "string" && /ENOENT|not found|does not exist/i.test(message))
  );
}

function mimeFor(path: string, reported: string): string {
  const ext = path.toLowerCase().split(".").at(-1);
  const known: Record<string, string> = {
    svg: "image/svg+xml",
    png: "image/png",
    ico: "image/x-icon",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    avif: "image/avif",
    webp: "image/webp",
  };
  return (ext && known[ext]) || reported;
}

export function registerProjectIcons(bb: BbPluginApi) {
  const cache = new Map<string, { expiresAt: number; icon: ResolvedIcon | null }>();
  const pending = new Map<string, Promise<ResolvedIcon | null>>();
  const hostIds = new Map<string, Promise<string | null>>();

  const hostOf = (projectId: string) => {
    let host = hostIds.get(projectId);
    if (!host) {
      host = bb.sdk.projects
        .get({ projectId })
        .then((p) => p.sources.find((s) => s.isDefault)?.hostId ?? p.sources[0]?.hostId ?? null);
      hostIds.set(projectId, host);
      host.catch(() => hostIds.delete(projectId));
    }
    return host;
  };

  const readFile = async (projectId: string, path: string) => {
    const hostId = await hostOf(projectId);
    return hostId
      ? bb.sdk.projects.fileContent({ projectId, hostId, path })
      : bb.sdk.projects.fileContent({ projectId, path });
  };

  const search = async (projectId: string, query: string) => {
    const hostId = await hostOf(projectId);
    const request = { projectId, query, limit: "100" };
    return hostId ? bb.sdk.projects.files({ ...request, hostId }) : bb.sdk.projects.files(request);
  };

  // null: no such file. Throws when the host can't be read, so a miss caused
  // by an offline machine is not cached.
  const tryIcon = async (projectId: string, path: string): Promise<ResolvedIcon | null> => {
    const normalized = normalizeProjectIconPath(path);
    if (!normalized) return null;
    try {
      const file = await readFile(projectId, normalized);
      if (file.sizeBytes > MAX_BYTES) return null;
      return { content: file.content, contentEncoding: file.contentEncoding, mimeType: mimeFor(normalized, file.mimeType) };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  };

  const resolveUncached = async (projectId: string): Promise<ResolvedIcon | null> => {
    let unavailable = false;
    const candidates: string[] = [];
    try {
      const manifest = manifestProjectIconPath(await readFile(projectId, "package.json"));
      if (manifest) candidates.push(manifest);
    } catch (error) {
      if (!isMissing(error)) unavailable = true;
    }
    candidates.push(...PROJECT_ICON_CANDIDATES);
    for (const path of new Set(candidates)) {
      try {
        const icon = await tryIcon(projectId, path);
        if (icon) return icon;
      } catch {
        unavailable = true;
      }
    }
    for (const source of SOURCE_FILES) {
      try {
        const file = await readFile(projectId, source);
        if (file.contentEncoding !== "utf8" || file.sizeBytes > MAX_BYTES) continue;
        const href = extractProjectIconHref(file.content);
        if (!href) continue;
        for (const path of iconPathsForHref(href)) {
          const icon = await tryIcon(projectId, path);
          if (icon) return icon;
        }
      } catch (error) {
        if (!isMissing(error)) unavailable = true;
      }
    }
    try {
      const results = await Promise.all(PROJECT_ICON_SEARCH_QUERIES.map((q) => search(projectId, q)));
      for (const path of rankDiscoveredProjectIcons(results.flatMap((r) => r.files.map((f) => f.path)))) {
        if (candidates.includes(path)) continue;
        try {
          const icon = await tryIcon(projectId, path);
          if (icon) return icon;
        } catch {
          unavailable = true;
        }
      }
    } catch {
      unavailable = true;
    }
    if (unavailable) throw new Error(`Project icon files for ${projectId} could not be read`);
    return null;
  };

  const resolve = (projectId: string): Promise<ResolvedIcon | null> => {
    const cached = cache.get(projectId);
    if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.icon);
    let running = pending.get(projectId);
    if (!running) {
      running = resolveUncached(projectId)
        .then((icon) => {
          cache.set(projectId, { expiresAt: Date.now() + (icon ? HIT_CACHE_MS : MISS_CACHE_MS), icon });
          return icon;
        })
        .finally(() => pending.delete(projectId));
      pending.set(projectId, running);
    }
    return running;
  };

  bb.http.route("GET", "/project-icon", async (c) => {
    const projectId = c.req.query("projectId")?.trim();
    if (!projectId) return c.text("Missing projectId", 400);
    let icon: ResolvedIcon | null;
    try {
      icon = await resolve(projectId);
    } catch {
      return c.body(null, 503, { "cache-control": "no-store" });
    }
    if (!icon) return c.body(null, 404, { "cache-control": "no-store", [PROJECT_ICON_MISSING_HEADER]: "1" });
    const body =
      icon.contentEncoding === "base64" ? Uint8Array.from(Buffer.from(icon.content, "base64")).buffer : icon.content;
    return new Response(body, {
      headers: {
        "cache-control": "private, max-age=600",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "content-type": icon.mimeType,
        "x-content-type-options": "nosniff",
      },
    });
  });
}
