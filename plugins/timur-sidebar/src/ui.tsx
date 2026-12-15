// Shared primitives: class helpers, the open/close animation, section headers,
// icon buttons and per-batch "Show more".
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { LOADER_CLASS, installLoaderStyle } from "./loader";
import {
  experimental_Icon as Icon,
  experimental_ThreadStatusGlyph as ThreadStatusGlyph,
  type PluginThreadStatus,
} from "@get-bb/plugin-sdk/app";

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

/** Single-line row height; taller on touch. */
export const ROW = "h-[var(--bb-sidebar-row-height,28px)] [[data-touch]_&]:h-10";
/** Hover and selection fade; the host's rows snap, ours ease a little. */
export const FADE = "transition-colors duration-150 ease-out motion-reduce:transition-none";
/** Unread rows: a light green tint from the theme's success colour. */
export const UNREAD_BG =
  "bg-[color-mix(in_oklch,var(--success)_12%,transparent)] [@media(hover:hover)]:hover:bg-[color-mix(in_oklch,var(--success)_18%,transparent)]";
/**
 * What a row is asking of you, most urgent first. Colours come from the
 * theme: attention (question), destructive (failed), success (unread),
 * primary (working).
 */
export type Tone = "question" | "error" | "unread" | "working" | null;

export function toneOf(status: PluginThreadStatus | null, unread: boolean): Tone {
  if (status?.indicator === "waiting-for-input") return "question";
  if (status?.indicator === "unread-error" || status?.indicator === "queued-failed") return "error";
  if (unread) return "unread";
  if (status?.isWorking) return "working";
  return null;
}

export const TONE_BG: Record<Exclude<Tone, null>, string> = {
  question:
    "bg-[color-mix(in_oklch,var(--attention,var(--warning))_14%,transparent)] [@media(hover:hover)]:hover:bg-[color-mix(in_oklch,var(--attention,var(--warning))_20%,transparent)]",
  error:
    "bg-[color-mix(in_oklch,var(--destructive)_12%,transparent)] [@media(hover:hover)]:hover:bg-[color-mix(in_oklch,var(--destructive)_18%,transparent)]",
  unread: UNREAD_BG,
  working:
    "bg-[color-mix(in_oklch,var(--timur-working,var(--primary))_7%,transparent)] [@media(hover:hover)]:hover:bg-[color-mix(in_oklch,var(--timur-working,var(--primary))_13%,transparent)]",
};

/** The selected row keeps its tone: mixed over the selection colour, a step louder than TONE_BG. */
export const TONE_ACTIVE_BG: Record<Exclude<Tone, null>, string> = {
  question: "bg-[color-mix(in_oklch,var(--attention,var(--warning))_22%,var(--sidebar-accent))]",
  error: "bg-[color-mix(in_oklch,var(--destructive)_20%,var(--sidebar-accent))]",
  unread: "bg-[color-mix(in_oklch,var(--success)_20%,var(--sidebar-accent))]",
  working: "bg-[color-mix(in_oklch,var(--timur-working,var(--primary))_16%,var(--sidebar-accent))]",
};

const TONE_BAR: Record<Exclude<Tone, null>, string> = {
  question: "bg-[var(--attention,var(--warning))]",
  error: "bg-[var(--destructive)]",
  unread: "bg-[var(--success)]",
  working: "bg-[var(--timur-working,var(--primary))] animate-pulse motion-reduce:animate-none",
};

/** A bar on the left edge of a row; the tint alone is easy to miss. */
export function ToneBar({ tone }: { tone: Tone }) {
  if (!tone) return null;
  return (
    <span aria-hidden className={cx("pointer-events-none absolute bottom-2 left-[3px] top-2 w-[3px] rounded-full", TONE_BAR[tone])} />
  );
}

/**
 * bb's status glyph, louder for the two states worth noticing: a coloured
 * spinner while working, a pulsing "?" when the agent waits for an answer.
 */
export function StatusMark({ status, compact }: { status: PluginThreadStatus; compact?: boolean }) {
  if (status.indicator === "waiting-for-input") {
    return (
      <span className="relative flex size-4 items-center justify-center" aria-label={status.label ?? undefined}>
        <span className="absolute inset-0 rounded-full bg-[var(--attention,var(--warning))] opacity-50 animate-ping [animation-duration:1.6s] motion-reduce:animate-none" />
        <span className="relative flex size-4 items-center justify-center rounded-full bg-[var(--attention,var(--warning))] text-[11px] font-bold leading-none text-background">
          ?
        </span>
      </span>
    );
  }
  if (status.indicator === "runtime" && status.rowStatus === null) {
    installLoaderStyle();
    return <span aria-label={status.label ?? undefined} className={cx(LOADER_CLASS, "size-[18px]")} />;
  }
  return (
    <span className={cx("flex items-center", status.isWorking && "text-[var(--timur-working,var(--primary))]")}>
      <ThreadStatusGlyph
        indicator={status.indicator}
        rowStatus={status.rowStatus}
        hideIdleDraftLabel
        size={compact ? "compact" : undefined}
      />
    </span>
  );
}

/**
 * A column whose children slide to their new places when `keys` reorder
 * (FLIP). Children must be exactly one element per key, in order; new ones
 * fade in. Height changes inside a child don't animate here, only reorders.
 */
export function FlipList({ keys, className, children }: { keys: readonly string[]; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const order = keys.join("\n");
  const last = useRef({ order, keys });
  const before = useRef<Map<string, number> | null>(null);
  // Read the old positions during render, while the DOM still shows them.
  if (order !== last.current.order && ref.current && !before.current) {
    before.current = measure(ref.current, last.current.keys);
  }
  useLayoutEffect(() => {
    const el = ref.current;
    const from = before.current;
    before.current = null;
    if (last.current.order === order) return;
    last.current = { order, keys };
    if (!el || !from || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const to = measure(el, keys);
    keys.forEach((key, i) => {
      const item = el.children[i] as HTMLElement | undefined;
      if (!item) return;
      const a = from.get(key);
      if (a === undefined) {
        item.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
        return;
      }
      const dy = a - to.get(key)!;
      if (Math.abs(dy) < 1) return;
      item.animate(
        [
          { transform: `translateY(${dy}px)`, zIndex: dy > 0 ? 1 : 0 },
          { transform: "translateY(0)", zIndex: dy > 0 ? 1 : 0 },
        ],
        { duration: 420, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
      );
    });
  });
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

function measure(el: HTMLElement, keys: readonly string[]): Map<string, number> {
  const top = el.getBoundingClientRect().top;
  const out = new Map<string, number>();
  keys.forEach((key, i) => {
    const item = el.children[i];
    if (item) out.set(key, item.getBoundingClientRect().top - top);
  });
  return out;
}

export const MUTED_BUTTON =
  "rounded-md text-muted-foreground outline-none transition-colors duration-150 [@media(hover:hover)]:hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-ring";

/**
 * Height + fade animation for anything that opens and closes. Content mounts
 * on open and unmounts once the close animation ends; content that starts
 * open shows without animating.
 */
export function Collapse({
  open,
  appear,
  children,
  className,
}: {
  open: boolean;
  /** Animate in on mount too, for rows added by "Show more". */
  appear?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const [mounted, setMounted] = useState(open);
  const ref = useRef<HTMLDivElement>(null);
  const skipFirst = useRef(open && !appear);
  const running = useRef<Animation | null>(null);

  if (open && !mounted) setMounted(true);

  // Runs before paint, so the first frame on screen is already the start of
  // the animation: no flash of the full height and no frame of delay.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (skipFirst.current) {
      skipFirst.current = false;
      return;
    }
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const from = running.current ? el.getBoundingClientRect().height : open ? 0 : el.scrollHeight;
    running.current?.cancel();
    const to = open ? el.scrollHeight : 0;
    // Clip only while animating, so menus inside can overflow at rest.
    el.style.overflow = "hidden";
    const animation = el.animate(
      [
        { height: `${from}px`, opacity: open ? 0 : 1 },
        { height: `${to}px`, opacity: open ? 1 : 0 },
      ],
      { duration: reduce ? 0 : open ? 220 : 180, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "forwards" },
    );
    running.current = animation;
    animation.onfinish = () => {
      if (running.current !== animation) return;
      running.current = null;
      el.style.overflow = "";
      if (open) animation.cancel();
      else setMounted(false);
    };
  }, [open, mounted]);

  if (!mounted) return null;
  return (
    <div ref={ref} aria-hidden={!open || undefined}>
      <div className={className}>{children}</div>
    </div>
  );
}

export function Chevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <Icon
      name="ChevronRight"
      className={cx(
        "size-3 transition-transform duration-200 ease-out motion-reduce:transition-none",
        open && "rotate-90",
        className,
      )}
      aria-hidden
    />
  );
}

export function SectionHeader({
  label,
  count,
  open,
  onToggle,
  action,
}: {
  label: string;
  count?: number;
  open: boolean;
  onToggle(): void;
  action?: ReactNode;
}) {
  return (
    <div className="group/section mb-1 mt-4 flex h-7 [[data-touch]_&]:mt-5 [[data-touch]_&]:h-9 items-center justify-between pl-2 pr-1">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex h-6 items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none transition-colors duration-150 hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-ring"
      >
        {label}
        {count !== undefined && <span className="tabular-nums font-normal opacity-70">{count}</span>}
        <Chevron
          open={open}
          className="opacity-0 [[data-touch]_&]:opacity-100 transition-[opacity,transform] [@media(hover:hover)]:group-hover/section:opacity-100"
        />
      </button>
      {action && <div className="flex items-center gap-0.5">{action}</div>}
    </div>
  );
}

export function IconButton({ icon, label, onClick }: { icon: string; label: string; onClick(): void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      className={cx("relative z-10 flex size-6 [[data-touch]_&]:size-10 items-center justify-center", MUTED_BUTTON)}
    >
      <Icon name={icon} fallback="More" className="size-3.5" aria-hidden />
    </button>
  );
}

const PAGE_BUTTON =
  "flex h-7 [[data-touch]_&]:h-11 [[data-touch]_&]:text-sm items-center gap-1 rounded-md text-xs text-muted-foreground outline-none transition-colors duration-150 hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-ring";

/**
 * The first `base` items, then one more page per "Show more". The page count
 * lives here, so closing the folder (which unmounts this) starts it over.
 */
export function Paged<R>({
  rows,
  base,
  pageSize,
  render,
  rowKey,
  indent = true,
}: {
  rows: readonly R[];
  base: number;
  pageSize: number;
  render(row: R): ReactNode;
  rowKey(row: R): string;
  indent?: boolean;
}) {
  const [pages, setPages] = useState(0);
  // Batches stay mounted while "Show less" animates them closed.
  const [mountedPages, setMountedPages] = useState(0);
  const shown = Math.min(rows.length, base + pages * pageSize);
  const remaining = rows.length - shown;
  const batches: ReactNode[] = [];
  for (let page = 1; page <= mountedPages; page += 1) {
    const start = base + (page - 1) * pageSize;
    if (start >= rows.length) break;
    batches.push(
      <Collapse key={page} appear open={page <= pages} className="flex flex-col gap-0.5">
        {rows.slice(start, start + pageSize).map(render)}
      </Collapse>,
    );
  }
  return (
    <>
      <FlipList keys={rows.slice(0, base).map(rowKey)} className="flex flex-col gap-0.5">
        {rows.slice(0, base).map(render)}
      </FlipList>
      {batches}
      {(remaining > 0 || pages > 0) && (
        <div className={cx("flex items-center gap-3", indent ? "pl-[34px]" : "pl-2")}>
          {remaining > 0 && (
            <button
              type="button"
              className={PAGE_BUTTON}
              onClick={() => {
                setPages(pages + 1);
                setMountedPages(Math.max(mountedPages, pages + 1));
              }}
            >
              Show {Math.min(pageSize, remaining)} more
              <Icon name="ChevronDown" className="size-3" aria-hidden />
            </button>
          )}
          {pages > 0 && (
            <button type="button" className={PAGE_BUTTON} onClick={() => setPages(0)}>
              Show less
              <Icon name="ChevronUp" className="size-3" aria-hidden />
            </button>
          )}
        </div>
      )}
    </>
  );
}

/** A provider's working colours: `color` for the bar and tint, `fill` (may be a gradient) for the loader. */
export interface ProviderTint {
  color: string;
  fill?: string;
}

/**
 * Logo colours for providers whose bb icon is monochrome, so their loader
 * still looks like them. Matched on the provider id.
 */
const LOGO_TINTS: { match: RegExp; tint: ProviderTint }[] = [
  {
    // Google Antigravity: the "A" runs blue → green → yellow → red.
    match: /antigravity|(^|-)agy$/,
    tint: { color: "#4285f4", fill: "conic-gradient(from 200deg, #4285f4, #34a853, #fbbc05, #ea4335, #4285f4)" },
  },
  {
    // Codex: the blue-violet cloud.
    match: /^codex$|(^|-)codex/,
    tint: { color: "#5b5ff5", fill: "linear-gradient(135deg, #9db0ff 0%, #6a6cf8 50%, #3b35d8 100%)" },
  },
];

export function providerTint(
  provider: { id: string; strings?: { iconTint?: { light: string; dark: string } } } | null | undefined,
): ProviderTint | null {
  if (!provider) return null;
  const tint = provider.strings?.iconTint;
  if (tint) return { color: `light-dark(${tint.light}, ${tint.dark})` };
  return LOGO_TINTS.find((t) => t.match.test(provider.id))?.tint ?? null;
}

/** Inline style that colours a row's working state. */
export function workingStyle(tint: ProviderTint | null): CSSProperties | undefined {
  if (!tint) return undefined;
  return { "--timur-working": tint.color, ...(tint.fill ? { "--timur-working-fill": tint.fill } : {}) } as CSSProperties;
}
