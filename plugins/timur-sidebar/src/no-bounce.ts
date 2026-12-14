// Native-app feel on iOS: only lists bounce, never the app.
//
// iOS rubber-bands the whole page when a drag has nothing left to scroll: a
// drag on the header or composer, or a chat already at its end. bb's page
// doesn't scroll, but the bounce still slides the whole app, header and
// composer included, off a blank strip, like a web page.
//   - Every scroll container keeps its overscroll to itself (contain), so a
//     list at its end bounces alone instead of handing the pull to the page.
//     Except inside the timeline: a code block or subagent box there must hand
//     the scroll on to the conversation at its end, or the chat gets stuck
//     whenever the pointer or finger is over one.
//     The conversation doesn't bounce at all (none): the composer lives
//     inside it, and a bouncing composer is the most web-like thing there is.
//   - A drag over something that can't scroll that way is cancelled, so the
//     page itself never moves.

const STYLE_ID = "timur-sidebar-no-bounce";
const EDITABLE = "input, textarea, select, [contenteditable=''], [contenteditable='true']";

function canScroll(el: Element, axis: "x" | "y"): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const style = getComputedStyle(el);
  const overflow = axis === "y" ? style.overflowY : style.overflowX;
  if (overflow !== "auto" && overflow !== "scroll") return false;
  return axis === "y" ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1;
}

/** Whether something under the finger can take a drag along this axis. */
function hasScroller(target: EventTarget | null, axis: "x" | "y"): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== document.body; el = el.parentElement) {
    if (canScroll(el, axis)) return true;
  }
  return false;
}

export function installNoBounce(): () => void {
  const style = document.createElement("style");
  style.id = STYLE_ID;
  // Root and every scroller outside the timeline: no chaining, no page-level bounce.
  // The conversation gets none: bb's composer sits sticky inside it, so its
  // bounce would drag the composer up off a blank strip.
  style.textContent =
    "html, body { overscroll-behavior: none; } *:not([data-timeline-row-list] *) { overscroll-behavior: contain; } [data-page-scroll-viewport] { overscroll-behavior: none; }";
  document.head.appendChild(style);

  let start: { x: number; y: number; target: EventTarget | null; decided: boolean } | null = null;

  const onStart = (event: TouchEvent) => {
    start = null;
    if (event.touches.length !== 1) return;
    const t = event.touches[0]!;
    start = { x: t.clientX, y: t.clientY, target: event.target, decided: false };
  };

  const onMove = (event: TouchEvent) => {
    if (!start || event.touches.length !== 1 || !event.cancelable) return;
    if (event.target instanceof Element && event.target.closest(EDITABLE)) return;
    const t = event.touches[0]!;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (!start.decided && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
    const axis = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
    // Horizontal drags are app gestures (drawer, row swipe) or code blocks;
    // only vertical ones bounce the page.
    if (axis === "y" && !hasScroller(start.target, "y")) event.preventDefault();
    start.decided = true;
  };

  const onEnd = () => {
    start = null;
  };

  window.addEventListener("touchstart", onStart, { capture: true, passive: true });
  window.addEventListener("touchmove", onMove, { capture: true, passive: false });
  window.addEventListener("touchend", onEnd, { capture: true });
  window.addEventListener("touchcancel", onEnd, { capture: true });
  return () => {
    style.remove();
    window.removeEventListener("touchstart", onStart, { capture: true });
    window.removeEventListener("touchmove", onMove, { capture: true });
    window.removeEventListener("touchend", onEnd, { capture: true });
    window.removeEventListener("touchcancel", onEnd, { capture: true });
  };
}
