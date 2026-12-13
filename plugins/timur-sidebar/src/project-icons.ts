// Ported from bb-sidebar (MIT, see THIRD_PARTY_NOTICES.md).
const PROJECT_ICON_ROUTE = "/api/v1/plugins/timur-sidebar/http/project-icon";

/** Set on the icon route's 404 when the project has no icon, as opposed to a route bb has not loaded yet. */
export const PROJECT_ICON_MISSING_HEADER = "x-timur-sidebar-icon-missing";

export const PROJECT_ICON_EXTENSIONS = [".svg", ".png", ".ico", ".jpg", ".jpeg", ".gif", ".avif", ".webp"] as const;

// Mirrors T3 Code's useful, framework-agnostic candidates. The root icon
// wins, then public assets, framework app icons, and finally generic assets.
export const PROJECT_ICON_CANDIDATES = [
  "favicon.svg",
  "favicon.ico",
  "favicon.png",
  "icon.svg",
  "icon.png",
  "icon.ico",
  "public/favicon.svg",
  "public/favicon.ico",
  "public/favicon.png",
  "app/favicon.ico",
  "app/favicon.png",
  "app/icon.svg",
  "app/icon.png",
  "app/icon.ico",
  "src/favicon.ico",
  "src/favicon.svg",
  "src/app/favicon.ico",
  "src/app/icon.svg",
  "src/app/icon.png",
  "assets/icon.svg",
  "assets/icon.png",
  "assets/logo.svg",
  "assets/logo.png",
  ".idea/icon.svg",
] as const;

export function normalizeProjectIconPath(input: string): string | null {
  const value = input.trim().replaceAll("\\", "/");
  if (
    value.length === 0 ||
    value.startsWith("/") ||
    /^[a-zA-Z]:\//.test(value) ||
    /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(value)
  ) {
    return null;
  }
  const parts = value.split("/").filter((part) => part !== ".");
  if (parts.length === 0 || parts.some((part) => part === ".." || !part)) {
    return null;
  }
  const path = parts.join("/");
  const lower = path.toLowerCase();
  return PROJECT_ICON_EXTENSIONS.some((extension) => lower.endsWith(extension)) ? path : null;
}

const LINK_ICON_RE = /<link\b(?=[^>]*\brel=["'](?:icon|shortcut icon)["'])(?=[^>]*\bhref=["']([^"'?]+))[^>]*>/i;
const ICON_REL_RE = /\brel\s*:\s*["'](?:icon|shortcut icon)["']/i;
const ICON_HREF_RE = /\bhref\s*:\s*["']([^"'?]+)/i;

export function extractProjectIconHref(source: string): string | null {
  const htmlHref = source.match(LINK_ICON_RE)?.[1];
  if (htmlHref) return htmlHref;
  for (const run of source.split("}")) {
    if (!ICON_REL_RE.test(run)) continue;
    const href = run.match(ICON_HREF_RE)?.[1];
    if (href) return href;
  }
  return null;
}

export function iconPathsForHref(href: string): string[] {
  const withoutSuffix = href.split(/[?#]/, 1)[0]?.trim() ?? "";
  if (withoutSuffix.length === 0 || withoutSuffix.startsWith("//") || /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(withoutSuffix)) {
    return [];
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(withoutSuffix);
  } catch {
    return [];
  }
  const clean = decoded.replace(/^\/+/, "").replace(/^\.\//, "");
  const normalized = normalizeProjectIconPath(clean);
  if (!normalized) return [];
  return [...new Set([`public/${normalized}`, normalized])];
}

export function projectIconUrl(projectId: string, revision: number): string {
  const query = new URLSearchParams({
    projectId,
    revision: String(revision),
  });
  return `${PROJECT_ICON_ROUTE}?${query}`;
}


export const PROJECT_ICON_SEARCH_QUERIES = ["icon", "logo"] as const;

const PROJECT_MANIFEST_MAX_BYTES = 1_000_000;

const IGNORED_DIRECTORIES = ["node_modules", ".git", "dist", "build", "coverage"];

const DISCOVERABLE_NAME_RE =
  /^(?:favicon|icon|logo|apple-touch-icon)(?:[-_.](?:\d+(?:x\d+)?|dark|light|maskable|monochrome|precomposed))*\.(?:svg|png|webp|jpe?g|ico)$/i;

export function isDiscoverableProjectIcon(path: string): boolean {
  const parts = path.toLowerCase().split("/");
  if (parts.slice(0, -1).some((part) => IGNORED_DIRECTORIES.includes(part))) return false;
  return DISCOVERABLE_NAME_RE.test(parts.at(-1) ?? "");
}

function projectIconScore(path: string): number {
  const lower = path.toLowerCase();
  const name = lower.split("/").at(-1) ?? lower;
  const depth = lower.split("/").length - 1;
  let score = 0;

  if (name.startsWith("favicon.")) score += 900;
  else if (name.startsWith("icon.")) score += 850;
  else if (name.startsWith("apple-touch-icon.")) score += 825;
  else if (name.startsWith("logo.")) score += 800;
  else if (name.includes("icon")) score += 650;
  else if (name.includes("logo")) score += 600;

  if (lower.startsWith("public/")) score += 120;
  else if (lower.startsWith("app/") || lower.startsWith("src/app/")) score += 100;
  else if (depth === 0) score += 90;

  if (lower.endsWith(".svg")) score += 60;
  else if (lower.endsWith(".png")) score += 50;
  else if (lower.endsWith(".webp")) score += 40;
  else if (lower.endsWith(".ico")) score += 30;

  if (/(dark|light|maskable|monochrome)/.test(name)) score -= 80;
  return score - depth * 5;
}

export function rankDiscoveredProjectIcons(paths: Iterable<string>): string[] {
  const candidates = new Set<string>();
  for (const path of paths) {
    const normalized = normalizeProjectIconPath(path);
    if (normalized && isDiscoverableProjectIcon(normalized)) candidates.add(normalized);
  }
  return [...candidates].sort(
    (left, right) => projectIconScore(right) - projectIconScore(left) || left.localeCompare(right),
  );
}

export function manifestProjectIconPath(file: { content: string; contentEncoding: string; sizeBytes: number }) {
  if (file.contentEncoding !== "utf8" || file.sizeBytes > PROJECT_MANIFEST_MAX_BYTES) return null;
  let manifest: { bb?: { branding?: { icon?: unknown; logo?: { light?: unknown } } } } | null;
  try {
    manifest = JSON.parse(file.content);
  } catch {
    return null;
  }
  const branding = manifest?.bb?.branding;
  const icon = typeof branding?.icon === "string" ? normalizeProjectIconPath(branding.icon) : null;
  if (icon) return icon;
  return typeof branding?.logo?.light === "string" ? normalizeProjectIconPath(branding.logo.light) : null;
}
