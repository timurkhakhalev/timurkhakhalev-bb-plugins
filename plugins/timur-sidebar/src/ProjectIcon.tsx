import { useEffect, useState } from "react";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import { PROJECT_ICON_MISSING_HEADER, projectIconUrl } from "./project-icons";

// projectId → loaded | retry time. A project without an icon is asked again
// after an hour; a failed read (host still starting) after a minute.
const loaded = new Set<string>();
const failed = new Map<string, number>();
const MISSING_RETRY = 60 * 60_000;
const ERROR_RETRY = 60_000;

/** Leading words many project names share; skipped so bb-plugins reads as P. */
const GENERIC_WORDS = new Set(["bb", "plugin", "plugins", "the", "my"]);

/** The one letter that stands for a project without an icon. */
export function monogramLetter(name: string): string {
  const base = name.trim().replace(/^@[^/]+\//u, "").split("/").at(-1) ?? "";
  const words = base
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const word = words.find((w, i) => i === words.length - 1 || !GENERIC_WORDS.has(w.toLowerCase())) ?? "";
  return word ? [...word][0]!.toLocaleUpperCase() : "#";
}

/** A stable hue per project name (FNV-1a), the same on every device. */
export function monogramHue(name: string): number {
  let hash = 0x811c9dc5;
  for (const char of name.trim().toLocaleLowerCase()) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) % 12) * 30 + 15;
}

function Monogram({ name }: { name: string }) {
  const hue = monogramHue(name);
  return (
    <span
      aria-hidden
      data-letter={monogramLetter(name)}
      style={{
        backgroundColor: `color-mix(in oklch, oklch(0.65 0.15 ${hue}) 28%, transparent)`,
        color: `oklch(0.66 0.15 ${hue})`,
      }}
      className="flex size-4 shrink-0 items-center justify-center rounded-[3px] text-[9px] font-semibold leading-none before:content-[attr(data-letter)]"
    />
  );
}

/** The project's own icon, or a letter tile when it has none. */
export function ProjectIcon({ projectId, name, personal }: { projectId: string; name: string; personal?: boolean }) {
  const [, rerender] = useState(0);
  const retryAt = failed.get(projectId);
  const waiting = retryAt !== undefined && retryAt > Date.now();
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => rerender((n) => n + 1), retryAt! - Date.now());
    return () => clearTimeout(timer);
  }, [waiting, retryAt]);

  const fallback = personal ? (
    <Icon name="MessageSquare" fallback="Folder" className="size-4 shrink-0 text-muted-foreground" aria-hidden />
  ) : (
    <Monogram name={name} />
  );
  if (personal || waiting) return fallback;
  const src = projectIconUrl(projectId, 0);
  const img = (hidden: boolean) => (
    <img
      src={src}
      alt=""
      draggable={false}
      className={hidden ? "hidden" : "size-4 shrink-0 rounded-[3px] object-contain"}
      onLoad={() => {
        if (loaded.has(projectId)) return;
        loaded.add(projectId);
        failed.delete(projectId);
        rerender((n) => n + 1);
      }}
      onError={() => {
        loaded.delete(projectId);
        failed.set(projectId, Date.now() + ERROR_RETRY);
        rerender((n) => n + 1);
        void fetch(src, { cache: "no-store" })
          .then((r) => {
            void r.body?.cancel();
            if (r.status === 404 && r.headers.get(PROJECT_ICON_MISSING_HEADER) === "1") {
              failed.set(projectId, Date.now() + MISSING_RETRY);
            }
          })
          .catch(() => undefined);
      }}
    />
  );
  if (loaded.has(projectId)) return img(false);
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {fallback}
      {img(true)}
    </span>
  );
}
