// Thread switcher (Ctrl+Tab): the most-recently-used thread list. Pure so it can be
// tested; the stored list comes from localStorage and is untrusted.

export type Visit = { id: string; at: number };

export const DEFAULT_SIZE = 12;
export const DEFAULT_MAX_AGE_HOURS = 3;
const HOUR_MS = 60 * 60 * 1000;

export function clampSize(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : DEFAULT_SIZE;
  return Math.min(Math.max(n, 2), 50);
}

/** Hours a thread stays in the list after its last visit; 0 keeps it until it falls off the end. */
export function clampMaxAgeHours(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : DEFAULT_MAX_AGE_HOURS;
  return Math.min(Math.max(n, 0), 24 * 365);
}

export function parseVisits(raw: string | null): Visit[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const visits: Visit[] = [];
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const { id, at } = item as Record<string, unknown>;
      if (typeof id !== "string" || !id || typeof at !== "number" || !Number.isFinite(at)) continue;
      if (seen.has(id)) continue;
      seen.add(id);
      visits.push({ id, at });
    }
    return visits;
  } catch {
    return [];
  }
}

/** `id` moves to the front; the list is cut to `size`. */
export function recordVisit(visits: readonly Visit[], id: string, now: number, size: number): Visit[] {
  return [{ id, at: now }, ...visits.filter((visit) => visit.id !== id)].slice(0, size);
}

export function removeVisit(visits: readonly Visit[], id: string): Visit[] {
  return visits.filter((visit) => visit.id !== id);
}

/**
 * Drops visits older than `maxAgeHours` (0 = no limit) and, when `alive` is known,
 * threads that are gone (archived or deleted). `keep` (the open thread) always stays.
 */
export function pruneVisits(
  visits: readonly Visit[],
  options: { now: number; maxAgeHours: number; size: number; alive: ReadonlySet<string> | null; keep: string | null },
): Visit[] {
  const { now, maxAgeHours, size, alive, keep } = options;
  const oldest = maxAgeHours > 0 ? now - maxAgeHours * HOUR_MS : -Infinity;
  return visits
    .filter((visit) => visit.id === keep || ((alive === null || alive.has(visit.id)) && visit.at >= oldest))
    .slice(0, size);
}

export function sameVisits(a: readonly Visit[], b: readonly Visit[]): boolean {
  return a.length === b.length && a.every((visit, i) => visit.id === b[i].id && visit.at === b[i].at);
}

// Project monogram, same as bb-sidebar's (src/project-monogram.ts there), so a project
// without an icon gets the letter and tile colour its sidebar rows show.
const MONOGRAM_COLOR_COUNT = 8;
const GENERIC_WORDS = new Set(["bb", "plugin", "the", "my"]);

function monogramWords(name: string): string[] {
  const base = name.trim().replace(/^@[^/]+\//u, "").split("/").at(-1) ?? "";
  return base
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export function monogramLetter(name: string): string {
  const all = monogramWords(name);
  const first = all.find((word, index) => index === all.length - 1 || !GENERIC_WORDS.has(word.toLowerCase())) ?? "";
  return first ? [...first][0].toLocaleUpperCase() : "#";
}

/** Index of bb-sidebar's `--bb-sidebar-monogram-<n>-bg/-fg` pair (FNV-1a of the name). */
export function monogramColor(name: string): number {
  let hash = 0x811c9dc5;
  for (const char of name.trim().toLocaleLowerCase()) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % MONOGRAM_COLOR_COUNT;
}

/** Index after moving `delta` rows, wrapping around. */
export function stepIndex(index: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (((index + delta) % length) + length) % length;
}

/** Last activity: the latest status change (run started or ended), else `updatedAt` for legacy rows. */
export function lastActivityAt(thread: { experimental_statusChangedAt: number; updatedAt: number }): number {
  return thread.experimental_statusChangedAt > 0 ? thread.experimental_statusChangedAt : thread.updatedAt;
}

/** Compact age like bb's sidebar: "now", "5m", "3h", "2d", "4w", "1y". */
export function formatAge(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 365)}y`;
}
