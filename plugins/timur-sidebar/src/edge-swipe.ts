// Phone gestures for the app shell.
//
// Edge swipes: in a browser or an installed web app, a swipe that starts at
// the screen edge is the browser's back/forward gesture. bb leaves the first
// 24px to it and starts its drawer swipe further in, so a swipe from the very
// edge navigates instead of opening the sidebar. Here a touch that starts in
// an edge strip is claimed (cancelling its touchstart is what stops iOS
// Safari's history swipe) and then:
//   left edge, swipe right   → close the right panel when it covers the screen, else open the drawer
//   right edge, swipe left   → close the drawer when open, else open the right panel
//   vertical drag            → scrolls what is under the finger, with momentum
//   tap                      → clicks what it landed on
//
// Double tap on the thread header scrolls the conversation to the top, or to
// the bottom when it is already at the top.
//
// The page itself stays put: iOS leaves the window scrolled after the
// keyboard hides; it is scrolled back so the app feels native.

const EDGE_PX = 24; // the strip bb leaves to the browser
const SWIPE_PX = 36; // horizontal travel that counts as a swipe
const LOCK_PX = 8;
const TAP_PX = 10;
const TAP_MS = 600;
const DOUBLE_TAP_MS = 320;
const EDITABLE = "input, textarea, select, [contenteditable=''], [contenteditable='true']";
const INTERACTIVE = "button, a, input, textarea, select, [role=button], [role=menuitem]";

interface Track {
  id: number;
  side: "left" | "right";
  x: number;
  y: number;
  at: number;
  target: EventTarget | null;
  lock: "x" | "y" | null;
  moved: boolean;
  swiped: boolean;
  scroller: HTMLElement | null;
  lastY: number;
  lastT: number;
  velocity: number; // px per ms, positive = content moves up
}

const drawerOpen = () => document.querySelector('[data-sidebar="panel"][data-state="open"]') !== null;
const toggleDrawer = () => document.querySelector<HTMLButtonElement>('button[data-sidebar="trigger"]')?.click();
const visibleButton = (prefix: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-label^="' + prefix + '"]')).find(
    (b) => b.getBoundingClientRect().width > 0,
  );
const showRightPanel = () => visibleButton("Show right panel")?.click();
/** On a phone the right panel covers the screen; a left-edge swipe closes it. */
const hideRightPanel = () => {
  const button = visibleButton("Hide right panel");
  if (!button || window.innerWidth >= 768) return false;
  button.click();
  return true;
};

function touchById(list: TouchList, id: number): Touch | null {
  for (let i = 0; i < list.length; i += 1) if (list[i]!.identifier === id) return list[i]!;
  return null;
}

function scrollerOf(target: EventTarget | null): HTMLElement | null {
  let el = target instanceof Element ? target : null;
  while (el && el !== document.documentElement) {
    if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 1) {
      const y = getComputedStyle(el).overflowY;
      if (y === "auto" || y === "scroll") return el;
    }
    el = el.parentElement;
  }
  // Never the document itself: bb's page doesn't scroll, and moving it is
  // exactly the "web page slid away" look we want to avoid.
  return null;
}

/** Keeps a released drag gliding, like native momentum scrolling. */
function glide(el: HTMLElement, velocity: number): () => void {
  let v = velocity;
  let last = performance.now();
  let frame = requestAnimationFrame(function step(now) {
    const dt = Math.min(32, now - last);
    last = now;
    el.scrollTop += v * dt;
    v *= Math.pow(0.95, dt / 16);
    if (Math.abs(v) > 0.02) frame = requestAnimationFrame(step);
  });
  return () => cancelAnimationFrame(frame);
}

/** The conversation scroller in the same pane as a thread header. */
function conversationFor(header: Element): HTMLElement | null {
  for (let el: Element | null = header; el; el = el.parentElement) {
    const viewport = el.querySelector<HTMLElement>("[data-page-scroll-viewport]");
    if (viewport) return viewport;
  }
  return null;
}

function scrollConversation(header: Element) {
  const viewport = conversationFor(header);
  if (!viewport) return;
  const top = viewport.scrollTop > 40 ? 0 : viewport.scrollHeight;
  viewport.scrollTo({ top, behavior: "smooth" });
}

export function installEdgeSwipe(): () => void {
  // Chrome (Android, desktop touchpads): no overscroll history navigation.
  const root = document.documentElement;
  const previous = root.style.overscrollBehaviorX;
  root.style.overscrollBehaviorX = "none";

  // iOS scrolls the whole window to keep a focused field above the keyboard
  // and leaves it there once the keyboard hides, so the app sits shifted
  // with a blank strip below. bb's page never scrolls; put it back.
  const keyboardOpen = () => {
    const vv = window.visualViewport;
    return vv !== null && vv !== undefined && vv.height < window.innerHeight - 80;
  };
  let settleTimer = 0;
  const settle = () => {
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      if (keyboardOpen()) return;
      if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
      const scroller = document.scrollingElement;
      if (scroller && scroller.scrollTop !== 0) scroller.scrollTop = 0;
    }, 60);
  };
  window.visualViewport?.addEventListener("resize", settle);
  window.visualViewport?.addEventListener("scroll", settle);
  window.addEventListener("scroll", settle, { passive: true });
  document.addEventListener("focusout", settle);

  let track: Track | null = null;
  let stopGlide: (() => void) | null = null;
  let lastHeaderTap: { at: number; x: number; y: number } | null = null;

  const onStart = (event: TouchEvent) => {
    track = null;
    stopGlide?.();
    stopGlide = null;
    if (event.touches.length !== 1) return;
    const touch = event.touches[0]!;
    const side = touch.clientX < EDGE_PX ? "left" : touch.clientX > window.innerWidth - EDGE_PX ? "right" : null;
    if (side === null) return;
    if (event.target instanceof Element && event.target.closest(EDITABLE)) return;
    if (event.cancelable) event.preventDefault();
    track = {
      id: touch.identifier,
      side,
      x: touch.clientX,
      y: touch.clientY,
      at: event.timeStamp,
      target: event.target,
      lock: null,
      moved: false,
      swiped: false,
      scroller: null,
      lastY: touch.clientY,
      lastT: event.timeStamp,
      velocity: 0,
    };
  };

  const onMove = (event: TouchEvent) => {
    if (!track) return;
    const touch = touchById(event.touches, track.id);
    if (!touch) return;
    const dx = touch.clientX - track.x;
    const dy = touch.clientY - track.y;
    if (Math.hypot(dx, dy) > TAP_PX) track.moved = true;
    if (track.lock === null) {
      if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return;
      track.lock = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      if (track.lock === "y") track.scroller = scrollerOf(track.target);
    }
    if (track.lock === "y") {
      // The touch was claimed, so the browser won't scroll it: do it here.
      const step = track.lastY - touch.clientY;
      const dt = Math.max(1, event.timeStamp - track.lastT);
      if (track.scroller) track.scroller.scrollTop += step;
      track.velocity = 0.8 * (step / dt) + 0.2 * track.velocity;
      track.lastY = touch.clientY;
      track.lastT = event.timeStamp;
      return;
    }
    if (track.swiped || Math.abs(dx) < SWIPE_PX) return;
    track.swiped = true;
    const open = drawerOpen();
    if (track.side === "left" && dx > 0 && !open) {
      if (!hideRightPanel()) toggleDrawer();
    }
    else if (track.side === "right" && dx < 0) {
      if (open) toggleDrawer();
      else showRightPanel();
    }
  };

  const onEnd = (event: TouchEvent) => {
    if (!track) return;
    const ended = touchById(event.changedTouches, track.id);
    const done = track;
    track = null;
    if (!ended) return;
    if (done.lock === "y" && done.scroller && event.type === "touchend" && event.timeStamp - done.lastT < 80) {
      stopGlide = glide(done.scroller, done.velocity);
      return;
    }
    // Cancelling touchstart also cancels the click; give a tap its click back.
    if (event.type !== "touchend" || done.moved || event.timeStamp - done.at > TAP_MS) return;
    if (done.target instanceof Element) {
      done.target.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, view: window, clientX: ended.clientX, clientY: ended.clientY }),
      );
    }
  };

  // Double tap on the thread header: scroll the conversation to top / bottom.
  const onHeaderTap = (event: TouchEvent) => {
    if (event.changedTouches.length !== 1 || event.touches.length !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    const header = target?.closest("header");
    if (!header || !header.querySelector('[data-testid="app-page-header-content-row"]') || target!.closest(INTERACTIVE)) {
      lastHeaderTap = null;
      return;
    }
    const t = event.changedTouches[0]!;
    const prev = lastHeaderTap;
    if (prev && event.timeStamp - prev.at < DOUBLE_TAP_MS && Math.hypot(t.clientX - prev.x, t.clientY - prev.y) < 30) {
      lastHeaderTap = null;
      if (event.cancelable) event.preventDefault(); // no double-tap zoom
      scrollConversation(header);
      return;
    }
    lastHeaderTap = { at: event.timeStamp, x: t.clientX, y: t.clientY };
  };
  // Mouse: double-click the header does the same.
  const onHeaderDblClick = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    const header = target?.closest("header");
    if (!header || !header.querySelector('[data-testid="app-page-header-content-row"]') || target!.closest(INTERACTIVE)) return;
    scrollConversation(header);
  };

  const capture = { capture: true } as const;
  window.addEventListener("touchstart", onStart, { capture: true, passive: false });
  window.addEventListener("touchmove", onMove, { capture: true, passive: true });
  window.addEventListener("touchend", onEnd, capture);
  window.addEventListener("touchcancel", onEnd, capture);
  window.addEventListener("touchend", onHeaderTap, { capture: true, passive: false });
  window.addEventListener("dblclick", onHeaderDblClick, capture);
  return () => {
    stopGlide?.();
    window.clearTimeout(settleTimer);
    window.visualViewport?.removeEventListener("resize", settle);
    window.visualViewport?.removeEventListener("scroll", settle);
    window.removeEventListener("scroll", settle);
    document.removeEventListener("focusout", settle);
    window.removeEventListener("touchstart", onStart, capture);
    window.removeEventListener("touchmove", onMove, capture);
    window.removeEventListener("touchend", onEnd, capture);
    window.removeEventListener("touchcancel", onEnd, capture);
    window.removeEventListener("touchend", onHeaderTap, capture);
    window.removeEventListener("dblclick", onHeaderDblClick, capture);
    root.style.overscrollBehaviorX = previous;
  };
}
