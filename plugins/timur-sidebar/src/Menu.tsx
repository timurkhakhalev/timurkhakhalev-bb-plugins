// A small anchored menu and a long-press hook, for menus bb doesn't provide
// (a project folder's). The menu sits in the list's own flow, so it scrolls
// with the row it belongs to and keeps the plugin's styles.
import { useEffect, useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent, type TouchEvent as ReactTouchEvent } from "react";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import { cx } from "./ui";

export interface MenuItem {
  id: string;
  label: string;
  icon: string;
  run(): void;
}

export function Menu({ items, onClose, label }: { items: readonly MenuItem[]; onClose(): void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    el.animate(
      [
        { opacity: 0, transform: "scale(0.96) translateY(-4px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 140, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
  }, []);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const all = Array.from(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
      const i = all.indexOf(document.activeElement as HTMLElement);
      all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
    };
    // Next tick: the press that opened the menu must not close it.
    const timer = window.setTimeout(() => {
      document.addEventListener("pointerdown", away, true);
      document.addEventListener("keydown", key, true);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      data-no-sidebar-swipe=""
      className="absolute right-1 top-full z-50 mt-1 flex min-w-52 origin-top-right flex-col rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            item.run();
          }}
          className={cx(
            "flex h-8 [[data-touch]_&]:h-11 items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none",
            "[@media(hover:hover)]:hover:bg-accent focus-visible:bg-accent active:bg-accent",
          )}
        >
          <Icon name={item.icon} fallback="More" className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          {item.label}
        </button>
      ))}
    </div>
  );
}

const HOLD_MS = 450;
const SLOP_PX = 8;

/**
 * Long-press on touch (and right-click with a mouse) calls `onHold`. The tap
 * that ends a long press is swallowed so it doesn't also toggle the row.
 */
export function useLongPress(onHold: () => void) {
  const state = useRef<{ x: number; y: number; timer: number } | null>(null);
  const held = useRef(false);
  const cancel = () => {
    if (state.current) window.clearTimeout(state.current.timer);
    state.current = null;
  };
  useEffect(() => cancel, []);
  return {
    onTouchStart(e: ReactTouchEvent) {
      if (e.touches.length !== 1) return cancel();
      const t = e.touches[0]!;
      held.current = false;
      cancel();
      state.current = {
        x: t.clientX,
        y: t.clientY,
        timer: window.setTimeout(() => {
          state.current = null;
          held.current = true;
          onHold();
        }, HOLD_MS),
      };
    },
    onTouchMove(e: ReactTouchEvent) {
      const t = e.touches[0];
      if (state.current && t && Math.hypot(t.clientX - state.current.x, t.clientY - state.current.y) > SLOP_PX) cancel();
    },
    onTouchEnd: cancel,
    onTouchCancel: cancel,
    onContextMenu(e: ReactMouseEvent) {
      e.preventDefault();
      cancel();
      onHold();
    },
    onClickCapture(e: ReactMouseEvent) {
      if (!held.current) return;
      held.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
