import { useEffect, useState } from "react";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import { PROJECT_ICON_MISSING_HEADER, projectIconUrl } from "./project-icons";

// projectId → loaded | retry time. A project without an icon is asked again
// after an hour; a failed read (host still starting) after a minute.
const loaded = new Set<string>();
const failed = new Map<string, number>();
const MISSING_RETRY = 60 * 60_000;
const ERROR_RETRY = 60_000;

/** The project's own icon, or a folder (open or closed) when it has none. */
export function ProjectIcon({ projectId, open, personal }: { projectId: string; open?: boolean; personal?: boolean }) {
  const [, rerender] = useState(0);
  const retryAt = failed.get(projectId);
  const waiting = retryAt !== undefined && retryAt > Date.now();
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => rerender((n) => n + 1), retryAt! - Date.now());
    return () => clearTimeout(timer);
  }, [waiting, retryAt]);

  const fallback = (
    <Icon
      name={personal ? "MessageSquare" : open ? "FolderOpen" : "Folder"}
      fallback="Folder"
      className="size-4 shrink-0 text-muted-foreground"
      aria-hidden
    />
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
