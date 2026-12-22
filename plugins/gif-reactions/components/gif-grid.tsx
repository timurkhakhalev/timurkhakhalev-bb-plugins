import { useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

const ROW_HEIGHT = 124;
const MIN_RATIO = 0.6;
const MAX_RATIO = 2.4;
const SKELETON_RATIOS = [1.4, 1, 1.8, 0.8, 1.2, 1.6, 1, 1.5];

// Older saved files have no stored dimensions, so remember what the media reports.
const measuredRatios = new Map<string, number>();

function clampRatio(ratio: number): number {
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
}

/** Width grows in proportion to the ratio, so every tile in a row ends up equally tall. */
function tileStyle(ratio: number) {
  return { flexGrow: ratio, flexBasis: ratio * ROW_HEIGHT, aspectRatio: ratio };
}

export function GifGrid({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {children}
      {/* Takes the leftover width so the last row is not stretched. */}
      <div aria-hidden="true" className="h-0" style={{ flexGrow: 9999, flexBasis: 0 }} />
    </div>
  );
}

/** Fades in late, so a fast reply never flashes placeholders. */
export function GifGridSkeleton() {
  return (
    <div className="opacity-100 transition-opacity delay-250 duration-200 starting:opacity-0">
      <GifGrid>
        {SKELETON_RATIOS.map((ratio, index) => (
          <div
            key={index}
            style={tileStyle(ratio)}
            className="animate-pulse rounded-md bg-muted motion-reduce:animate-none"
          />
        ))}
      </GifGrid>
    </div>
  );
}

export interface GifTileProps {
  src: string;
  mimeType: string;
  title: string;
  hint: string;
  width: number | null;
  height: number | null;
  busy: boolean;
  leaving?: boolean;
  onPick: (event: MouseEvent) => void;
  onMeasure?: (width: number, height: number) => void;
  action?: {
    icon: string;
    label: string;
    pinned?: boolean;
    disabled?: boolean;
    destructive?: boolean;
    onClick: () => void;
  };
}

/** True while the tile is on or near screen: browsers cap how many videos a page may hold. */
function useNearViewport() {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        // A hidden tab reports an empty rect; keep its media so switching back is instant.
        if (!entry || entry.boundingClientRect.height === 0) return;
        setNear(entry.isIntersecting);
      },
      { root: element.closest("[data-gif-scroller]"), rootMargin: "300px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, near };
}

export function GifTile({
  src,
  mimeType,
  title,
  hint,
  width,
  height,
  busy,
  leaving = false,
  onPick,
  onMeasure,
  action,
}: GifTileProps) {
  const { ref, near } = useNearViewport();
  const [loaded, setLoaded] = useState(false);
  const [measured, setMeasured] = useState(() => measuredRatios.get(src));
  const ratio = clampRatio(width && height ? width / height : (measured ?? 1));

  useEffect(() => {
    if (!near) setLoaded(false);
  }, [near]);

  const measure = (mediaWidth: number, mediaHeight: number) => {
    if (!mediaWidth || !mediaHeight || (width && height) || measuredRatios.has(src)) return;
    measuredRatios.set(src, mediaWidth / mediaHeight);
    setMeasured(mediaWidth / mediaHeight);
    onMeasure?.(mediaWidth, mediaHeight);
  };

  const mediaClass = cn(
    "pointer-events-none absolute inset-0 size-full object-cover transition-[opacity,scale] duration-300 ease-out",
    loaded ? "opacity-100" : "opacity-0",
    "motion-safe:group-hover:scale-105",
  );

  return (
    // overflow-clip, not hidden: a hidden box is a scroll container, and with
    // `overscroll-behavior: contain` on it the wheel never reaches the list.
    <div
      ref={ref}
      style={tileStyle(ratio)}
      className={cn(
        "group relative min-w-0 overflow-clip rounded-md bg-muted transition-[opacity,scale] duration-200 ease-out motion-safe:active:scale-[0.97]",
        busy && "pointer-events-none",
        leaving && "opacity-0 motion-safe:scale-90",
      )}
    >
      {near &&
        (mimeType === "image/gif" ? (
          <img
            src={src}
            alt=""
            onLoad={(event) => {
              measure(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight);
              setLoaded(true);
            }}
            className={mediaClass}
          />
        ) : (
          <video
            src={src}
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            onLoadedMetadata={(event) =>
              measure(event.currentTarget.videoWidth, event.currentTarget.videoHeight)
            }
            onLoadedData={() => setLoaded(true)}
            className={mediaClass}
          />
        ))}
      <button
        type="button"
        title={`${title}\n${hint}`}
        aria-label={title}
        onClick={onPick}
        className="absolute inset-0 cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      />
      {busy ? (
        <div className="absolute inset-0 flex items-center justify-center bg-black/45 text-white transition-opacity duration-150 starting:opacity-0">
          <Icon name="Spinner" className="size-5 animate-spin" />
        </div>
      ) : (
        action && (
          <button
            type="button"
            title={action.label}
            aria-label={`${action.label}: ${title}`}
            disabled={action.disabled}
            onClick={action.onClick}
            className={cn(
              "absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full bg-black/60 text-white transition-[opacity,scale,background-color] duration-150 ease-out focus-visible:scale-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:scale-100 [@media(hover:none)]:opacity-100",
              action.pinned
                ? "opacity-100 motion-safe:starting:scale-50"
                : "opacity-0 group-hover:scale-100 group-hover:opacity-100 motion-safe:scale-75",
              action.destructive && "hover:bg-destructive",
            )}
          >
            <Icon name={action.icon} className="size-3.5" />
          </button>
        )
      )}
    </div>
  );
}
