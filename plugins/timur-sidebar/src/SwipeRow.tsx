// iOS Mail-style row swipe: drag a row left to reveal its actions; a long
// drag runs the last (rightmost) one. Only one row stays open at a time, and
// a tap on an open row closes it instead of opening the thread.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import { cx } from "./ui";

export interface SwipeAction {
  id: string;
  label: string;
  icon: string;
  /** Tailwind background for the button. */
  tone: string;
  run(): void;
}

const ACTION_W = 64;
const LOCK_PX = 8;

/** Closes whichever row is open, so opening another row closes it. */
let closeOpenRow: (() => void) | null = null;

export function SwipeRow({ actions, children }: { actions: readonly SwipeAction[]; children: ReactNode }) {
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; base: number; lock: "x" | "y" | null; width: number } | null>(null);
  const swallowClick = useRef(false);
  const revealW = actions.length * ACTION_W;
  const open = offset !== 0;

  const close = () => setOffset(0);
  useEffect(() => {
    if (!open) return;
    const mine = close;
    closeOpenRow?.();
    closeOpenRow = mine;
    return () => {
      if (closeOpenRow === mine) closeOpenRow = null;
    };
  }, [open]);

  if (actions.length === 0) return <>{children}</>;

  const width = () => ref.current?.getBoundingClientRect().width ?? 280;
  const fullAt = () => Math.max(revealW + 48, width() * 0.62);
  const full = -offset >= fullAt();
  const last = actions[actions.length - 1]!;

  const run = (action: SwipeAction) => {
    setOffset(0);
    action.run();
  };

  return (
    <div ref={ref} className="relative overflow-hidden rounded-md">
      {open && (
        <div className="absolute inset-y-0 right-0 flex" style={{ width: Math.max(revealW, -offset) }} aria-hidden={!open}>
          {actions.map((action) => {
            const isLast = action === last;
            return (
              <button
                key={action.id}
                type="button"
                data-no-sidebar-swipe=""
                onClick={() => run(action)}
                className={cx(
                  "flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-white transition-[flex-grow] duration-200",
                  action.tone,
                  full ? (isLast ? "flex-[100_1_0%] items-end pr-5" : "w-0 flex-[0_1_0%] overflow-hidden opacity-0") : "flex-1",
                )}
              >
                <Icon name={action.icon} fallback="More" className="size-4" aria-hidden />
                {action.label}
              </button>
            );
          })}
        </div>
      )}
      <div
        data-no-sidebar-swipe=""
        className={cx(
          "relative bg-sidebar [touch-action:pan-y]",
          !dragging && "transition-transform duration-200 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none",
        )}
        style={offset ? { transform: `translateX(${offset}px)` } : undefined}
        onTouchStart={(e) => {
          if (e.touches.length !== 1) return;
          const t = e.touches[0]!;
          drag.current = { x: t.clientX, y: t.clientY, base: offset, lock: null, width: width() };
        }}
        onTouchMove={(e) => {
          const d = drag.current;
          const t = e.touches[0];
          if (!d || !t) return;
          const dx = t.clientX - d.x;
          const dy = t.clientY - d.y;
          if (d.lock === null) {
            if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return;
            d.lock = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
            if (d.lock === "x") setDragging(true);
          }
          if (d.lock !== "x") return;
          // Rubber band past the row's width and when pulling right.
          let next = d.base + dx;
          if (next > 0) next = next / 4;
          if (next < -d.width) next = -d.width + (next + d.width) / 4;
          setOffset(next);
        }}
        onTouchEnd={() => {
          const d = drag.current;
          drag.current = null;
          if (!d || d.lock !== "x") return;
          setDragging(false);
          // Swallow the click a swipe may end with, but not the next real tap.
          swallowClick.current = true;
          window.setTimeout(() => {
            swallowClick.current = false;
          }, 400);
          if (-offset >= fullAt()) run(last);
          else setOffset(-offset > revealW / 2 ? -revealW : 0);
        }}
        onTouchCancel={() => {
          drag.current = null;
          setDragging(false);
          setOffset(0);
        }}
        onClickCapture={(e) => {
          // A swipe that ends on the link, or a tap on an open row, doesn't navigate.
          if (swallowClick.current || open) {
            swallowClick.current = false;
            e.preventDefault();
            e.stopPropagation();
            if (open && !dragging) close();
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}
