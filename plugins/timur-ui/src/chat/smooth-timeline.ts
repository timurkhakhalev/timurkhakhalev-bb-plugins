// Smoother conversation pane.
//
// Thread switch: bb remounts the scroll viewport, then rows keep measuring and the
// pinned-to-bottom scroll jumps for ~150 ms. A new viewport is held invisible
// (data-tui-settling) until its scrollHeight stops changing, then app.css fades it in.
//
// New rows: a row appended at the end of its list while the viewport is settled gets
// data-tui-enter, which app.css animates. Rows already seen in this viewport (remounts,
// windowing) and rows that replace a removed sibling (id swaps) are left alone.
//
// Follow glide: see `follow` below.
//
// Attributes are set from the MutationObserver callback, i.e. before the next paint.
const VIEWPORT = "[data-page-scroll-viewport]";
const ROW = "data-timeline-row-id";
const SETTLING = "data-tui-settling";
const ENTER = "data-tui-enter";

/** Frames with an unchanged scrollHeight that count as settled. */
const STABLE_FRAMES = 2;
/** Never hold a viewport longer than this. */
const MAX_HOLD_MS = 320;
/** Fallback cleanup if animationend never fires (display:none, animation off). */
const ENTER_CLEANUP_MS = 700;

/** Follow glide: a critically damped spring (ω = 17/s, settles in ~0.35 s). Each new
    jump adds to the running offset, so streamed chunks never restart the motion. */
const SPRING_K = 289;
const SPRING_C = 34;
/** A content shrink waits this long before gliding down, in case the next block (e.g.
    the message just sent) arrives and turns both into one move up. */
const SHRINK_HOLD_MS = 140;
/** Frames a composer height change may wait for bb's matching scroll. */
const DEBT_FRAMES = 2;
/** After the composer or the viewport changes size (keyboard, composer expand or
    collapse and its own animation), scroll jumps are layout, not new content: the
    conversation stays glued to the composer instead of gliding after it. */
const LAYOUT_QUIET_MS = 350;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
/** `glide` in data-bui-off is the scrollGlide setting turned off. */
const glideEnabled = () =>
  !reducedMotion.matches &&
  !(document.documentElement.getAttribute("data-bui-off") ?? "").split(" ").includes("glide");

type ViewportState = { seen: Set<string>; settling: boolean; cancel: () => void };

export function mountSmoothTimeline(): () => void {
  const states = new Map<Element, ViewportState>();

  const rememberRows = (viewport: Element, state: ViewportState) => {
    viewport.querySelectorAll(`[${ROW}]`).forEach((row) => state.seen.add(row.getAttribute(ROW)!));
  };

  const settle = (viewport: HTMLElement) => {
    const state: ViewportState = { seen: new Set(), settling: true, cancel: () => {} };
    states.set(viewport, state);
    viewport.setAttribute(SETTLING, "");
    const start = performance.now();
    let last = -1;
    let stable = 0;
    let frame = 0;

    // Glide: bb pins the scroll to the bottom in the same task that grows the content,
    // so the whole conversation jumps by the new row's height. rAF callbacks run before
    // that frame is painted, so offsetting the message column by the scroll delta here
    // hides the jump, and a spring then brings the offset back to zero.
    //
    // The column moves, not the content root: a transform on the root grows the
    // scrollable overflow, bb pins to the new bottom, and the offset feeds itself. The
    // root clips the column while it is offset, so its overflow doesn't count either.
    //
    // Resizing the composer or the viewport (e.g. the on-screen keyboard)
    // keeps the conversation glued to the composer, with no glide for
    // LAYOUT_QUIET_MS after the last size change. bb
    // pins that scroll up to a frame later, so the footer's height change is kept as a
    // short-lived debt that the next scroll deltas pay off first.
    let height = 0;
    let top = 0;
    let footer: HTMLElement | null = null;
    let footerHeight = 0;
    let viewportHeight = 0;
    let debt = 0;
    let debtAge = 0;
    let layoutAt = -Infinity;
    let viewportWidth = 0;
    let offset = 0;
    let velocity = 0;
    let holdUntil = 0;
    let lastTime = 0;
    let content: HTMLElement | null = null;
    let column: HTMLElement | null = null;

    const footerNow = () => {
      if (!footer?.isConnected) footer = (viewport.firstElementChild?.lastElementChild as HTMLElement | null) ?? null;
      return footer?.offsetHeight ?? 0;
    };
    const release = () => {
      if (column) column.style.transform = "";
      if (content) content.style.overflowY = "";
      column = content = null;
      offset = velocity = 0;
    };
    const attach = () => {
      if (column?.isConnected && content?.isConnected) return true;
      release();
      content = viewport.firstElementChild as HTMLElement | null;
      column =
        Array.from(content?.children ?? []).find(
          (child): child is HTMLElement => child instanceof HTMLElement && child.querySelector(`[${ROW}]`) !== null,
        ) ?? null;
      return column !== null;
    };
    const push = (delta: number, now: number) => {
      if (!attach()) return;
      // A block taller than the screen glides from one screen away, not its full height.
      const limit = viewport.clientHeight;
      offset = Math.max(-limit, Math.min(limit, offset + delta));
      if (delta < 0) holdUntil = now + SHRINK_HOLD_MS;
    };
    const step = (now: number, integrate: boolean) => {
      const dt = Math.min((now - lastTime) / 1000, 1 / 30);
      lastTime = now;
      if (offset === 0 && velocity === 0) return;
      if (!attach()) return;
      // The frame of a new jump shows the full offset: that is what hides the jump.
      if (!integrate || now < holdUntil) {
        if (now < holdUntil) velocity = 0;
      } else {
        velocity += (-SPRING_K * offset - SPRING_C * velocity) * dt;
        offset += velocity * dt;
        if (Math.abs(offset) < 0.5 && Math.abs(velocity) < 10) {
          release();
          return;
        }
      }
      content!.style.overflowY = "clip";
      column!.style.transform = `translate3d(0, ${offset.toFixed(2)}px, 0)`;
    };
    const follow = (now: number) => {
      frame = requestAnimationFrame(follow);
      const nextHeight = viewport.scrollHeight;
      const nextTop = viewport.scrollTop;
      const nextFooter = footerNow();
      const grew = nextHeight !== height;
      const nextViewport = viewport.clientHeight;
      const nextWidth = viewport.clientWidth;
      const layoutDelta = nextFooter - footerHeight - (nextViewport - viewportHeight);
      if (nextFooter !== footerHeight || nextViewport !== viewportHeight || nextWidth !== viewportWidth) layoutAt = now;
      viewportWidth = nextWidth;
      let delta = nextTop - top;
      height = nextHeight;
      top = nextTop;
      footerHeight = nextFooter;
      viewportHeight = nextViewport;
      if (layoutDelta !== 0) {
        debt += layoutDelta;
        debtAge = 0;
      } else if (++debtAge > DEBT_FRAMES) {
        debt = 0;
      }
      if (delta !== 0 && debt !== 0 && Math.sign(delta) === Math.sign(debt)) {
        const paid = Math.sign(delta) * Math.min(Math.abs(delta), Math.abs(debt));
        delta -= paid;
        debt -= paid;
      }
      // Scroll without a size change is the user scrolling: never animate that.
      const pinned = nextHeight - nextTop - nextViewport < 2;
      const settledLayout = now - layoutAt > LAYOUT_QUIET_MS;
      const jumped = grew && delta !== 0 && pinned && settledLayout && glideEnabled();
      if (jumped) push(delta, now);
      step(now, !jumped);
    };

    const finish = () => {
      state.settling = false;
      rememberRows(viewport, state);
      viewport.removeAttribute(SETTLING);
      height = viewport.scrollHeight;
      top = viewport.scrollTop;
      footerHeight = footerNow();
      viewportHeight = viewport.clientHeight;
      viewportWidth = viewport.clientWidth;
      lastTime = performance.now();
      frame = requestAnimationFrame(follow);
    };
    const tick = () => {
      const height = viewport.scrollHeight;
      const hasRows = viewport.querySelector(`[${ROW}]`) !== null;
      stable = height === last && hasRows ? stable + 1 : 0;
      last = height;
      if (stable >= STABLE_FRAMES || performance.now() - start > MAX_HOLD_MS) finish();
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    state.cancel = () => {
      cancelAnimationFrame(frame);
      release();
      viewport.removeAttribute(SETTLING);
    };
  };

  const scanViewports = () => {
    document.querySelectorAll<HTMLElement>(VIEWPORT).forEach((viewport) => {
      if (!states.has(viewport)) settle(viewport);
    });
    for (const [viewport, state] of states) {
      if (!viewport.isConnected) {
        state.cancel();
        states.delete(viewport);
      }
    }
  };

  const animate = (row: HTMLElement) => {
    row.setAttribute(ENTER, "");
    const done = () => {
      clearTimeout(timer);
      row.removeEventListener("animationend", onEnd);
      row.removeAttribute(ENTER);
    };
    const onEnd = (event: AnimationEvent) => {
      if (event.target === row) done();
    };
    const timer = setTimeout(done, ENTER_CLEANUP_MS);
    row.addEventListener("animationend", onEnd);
  };

  const isLastRow = (row: Element) => {
    for (let next = row.nextElementSibling; next; next = next.nextElementSibling) {
      if (next.hasAttribute(ROW)) return false;
    }
    return true;
  };

  const onMutations = (records: MutationRecord[]) => {
    scanViewports();
    // Parents that lost a row in this batch: an added row there is a replacement.
    const replaced = new Set<Node>();
    for (const record of records) {
      record.removedNodes.forEach((node) => {
        if (node instanceof Element && node.hasAttribute(ROW)) replaced.add(record.target);
      });
    }
    for (const record of records) {
      record.addedNodes.forEach((node) => {
        if (!(node instanceof HTMLElement) || !node.hasAttribute(ROW)) return;
        const viewport = node.closest(VIEWPORT);
        const state = viewport && states.get(viewport);
        if (!state || state.settling) return;
        const id = node.getAttribute(ROW)!;
        const seen = state.seen.has(id);
        state.seen.add(id);
        if (seen || replaced.has(record.target) || !isLastRow(node)) return;
        animate(node);
      });
    }
  };

  scanViewports();
  const observer = new MutationObserver(onMutations);
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    states.forEach((state) => state.cancel());
    states.clear();
    document.querySelectorAll(`[${ENTER}]`).forEach((el) => el.removeAttribute(ENTER));
  };
}
