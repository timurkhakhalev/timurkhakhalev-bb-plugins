// Animates the composer's height when bb collapses or expands it. bb swaps the
// layout in one commit (it toggles data-promptbox-compact on the form), so
// this plays a FLIP: the last observed height → the height after the swap.

const FORM = "form[data-promptbox]";
const COMPACT_ATTR = "data-promptbox-compact";
export const ATTR_NO_ANIMATE = "data-cc-no-animate";
const DURATION_MS = 220;
/** Composer growing or shrinking by a line or two. */
const LINE_DURATION_MS = 170;
const EASING = "cubic-bezier(0.16, 1, 0.3, 1)";
const COMPOSER = "[data-follow-up-composer]";

export function startCollapseAnimation(signal: AbortSignal): () => void {
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const stopKeyboard = touch ? trackKeyboard() : undefined;
  // On phones the footer occupies a separate row below the form.
  const box = (form: Element) => (touch && form.closest<HTMLElement>(COMPOSER)) || form;
  const footerOf = (el: Element) =>
    touch && el.matches(COMPOSER) ? el.querySelector<HTMLElement>(":scope > [data-follow-up-composer-footer]") : null;
  type Size = { total: number; footer: number };
  const measure = (el: Element): Size => ({
    total: el.getBoundingClientRect().height,
    footer: footerOf(el)?.getBoundingClientRect().height ?? 0,
  });
  const sizes = new WeakMap<Element, Size>();
  type Running = { animations: Animation[]; to: Size; startedAt: number; duration: number; easing: string };
  const running = new WeakMap<Element, Running>();
  const cancel = (el: Element) => {
    const active = running.get(el);
    running.delete(el);
    active?.animations.forEach((a) => a.cancel());
    return active;
  };

  const widths = new WeakMap<Element, number>();
  // Also eases the composer when its text gains or loses lines (typing, clearing after
  // send). ResizeObserver runs after layout and before paint, so the animation starts
  // from the old height in the very frame the height changed. Width changes (window
  // resize) are left alone.
  const resizes = new ResizeObserver((entries) => {
    for (const entry of entries) {
      // Ignore the frames of our own animation; keep the settled height.
      if (running.has(entry.target)) continue;
      const width = entry.target.getBoundingClientRect().width;
      const before = sizes.get(entry.target);
      const sameWidth = widths.get(entry.target) === width;
      const now = measure(entry.target);
      sizes.set(entry.target, now);
      widths.set(entry.target, width);
      if (before !== undefined && sameWidth && entry.target instanceof HTMLElement) {
        play(entry.target, before, now, LINE_DURATION_MS);
      }
    }
  });
  const track = (root: ParentNode) => {
    if (root instanceof Element && root.matches(FORM)) resizes.observe(box(root));
    root.querySelectorAll?.(FORM).forEach((form) => resizes.observe(box(form)));
  };

  const animate = (el: HTMLElement) => {
    const from = running.has(el) ? measure(el) : sizes.get(el);
    if (from === undefined) return;
    cancel(el);
    const to = measure(el);
    sizes.set(el, to);
    if (touch) play(el, from, to, 180, "cubic-bezier(0.25, 0.5, 0.3, 1)");
    else play(el, from, to, DURATION_MS);
  };

  // If the composer's natural height changes mid-animation, fold the new
  // target into the active animation instead of playing a second jump.
  const retarget = (el: HTMLElement) => {
    if (!running.has(el)) return;
    const from = measure(el);
    const active = cancel(el)!;
    const to = measure(el);
    sizes.set(el, to);
    const minRemaining = Math.abs(to.total - active.to.total) < 1 ? 16 : 80;
    const remaining = Math.max(minRemaining, active.duration - (performance.now() - active.startedAt));
    play(el, from, to, remaining, active.easing);
  };

  function play(el: HTMLElement, from: Size, to: Size, duration: number, easing = EASING) {
    if (!enabled() || Math.abs(to.total - from.total) < 1) return;
    const timing = { duration, easing };
    const animations: Animation[] = [];
    // Phones: the composer is a bordered card (the form) plus a footer row
    // below it. Clipping the whole composer cut either the footer (shown last)
    // or the card's top border. Instead the card clips its own content inside
    // its border, and a newly mounted footer grows in step with it.
    const card = touch && el.matches(COMPOSER) ? el.querySelector<HTMLElement>(FORM) : null;
    if (card) {
      const footer = footerOf(el);
      const growFooter = footer !== null && Math.abs(to.footer - from.footer) >= 1;
      const cardTo = to.total - to.footer;
      // A footer that just went away leaves its space to the card, which then shrinks.
      const cardFrom = from.total - (growFooter ? from.footer : to.footer);
      if (Math.abs(cardTo - cardFrom) >= 1) {
        const clip = { overflow: "hidden", alignContent: "end" };
        animations.push(card.animate([{ height: `${cardFrom}px`, ...clip }, { height: `${cardTo}px`, ...clip }], timing));
      }
      if (growFooter && footer) {
        const row = { minHeight: "0px", maxHeight: "none", overflow: "hidden" };
        animations.push(
          footer.animate(
            [
              { height: `${from.footer}px`, opacity: from.footer > 0 ? 1 : 0, ...row },
              { height: `${to.footer}px`, opacity: 1, ...row },
            ],
            timing,
          ),
        );
      }
    } else {
      animations.push(
        el.animate(
          [
            { height: `${from.total}px`, overflow: "hidden" },
            { height: `${to.total}px`, overflow: "hidden" },
          ],
          timing,
        ),
      );
    }
    const first = animations[0];
    if (!first) return;
    const entry: Running = { animations, to, startedAt: performance.now(), duration, easing };
    running.set(el, entry);
    const settle = () => {
      if (running.get(el) !== entry) return;
      running.delete(el);
      const now = measure(el);
      sizes.set(el, now);
      // Lines typed or deleted while it ran: ease on to the real height, don't snap.
      if (first.playState === "finished") play(el, to, now, LINE_DURATION_MS);
    };
    first.addEventListener("finish", settle);
    first.addEventListener("cancel", settle);
  }

  const mutations = new MutationObserver((records) => {
    const retargeted = new Set<HTMLElement>();
    for (const record of records) {
      if (record.type === "childList") {
        record.addedNodes.forEach((node) => {
          if (node instanceof Element) track(node);
        });
        if (touch && record.target instanceof Element && record.target.matches(`[data-follow-up-composer], ${FORM}`)) {
          const composer = record.target.closest<HTMLElement>("[data-follow-up-composer]");
          if (composer && running.has(composer)) retargeted.add(composer);
        }
      } else if (record.target instanceof HTMLElement && record.target.matches(FORM)) {
        const composer = box(record.target);
        if (composer instanceof HTMLElement) {
          retargeted.delete(composer);
          animate(composer);
        }
      } else if (touch && record.target instanceof HTMLElement && record.target.matches("[data-follow-up-composer]")) {
        if (running.has(record.target)) retargeted.add(record.target);
      }
    }
    retargeted.forEach(retarget);
  });

  track(document);
  mutations.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [COMPACT_ATTR, "data-follow-up-composer-footer-visible"],
  });

  const stop = () => {
    stopKeyboard?.();
    mutations.disconnect();
    resizes.disconnect();
  };
  signal.addEventListener("abort", stop, { once: true });
  return stop;
}

// iOS pans the page to reveal the caret. BB listens to the visual viewport,
// but the window can scroll independently during both keyboard transitions.
function trackKeyboard() {
  const viewport = window.visualViewport;
  if (!viewport) return;

  // Focus before the tap's default mouse action can pan the whole page.
  // Leave the tap intact so the editor still places the caret at the touch.
  const focusOnTap = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || !event.isPrimary || event.defaultPrevented || viewport.scale !== 1) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest("button, a, [role=button], [contenteditable=false]")) return;
    const region = target.closest("[data-promptbox-editor-scroll]");
    if (!region?.closest(FORM) || region.getAttribute("aria-busy") === "true" || region.contains(document.activeElement)) return;
    region.querySelector<HTMLElement>('[contenteditable="true"]')?.focus({ preventScroll: true });
  };

  // iOS reports the smaller viewport after the keyboard has already started
  // moving. Reuse the last measurement only for the same window size.
  let keyboard: { width: number; height: number; visible: number } | undefined;
  let transition: AbortController | undefined;
  const focus = (event: FocusEvent) => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.isContentEditable || !target.closest(FORM)) return;
    if (!enabled() || viewport.scale !== 1) return;
    const shell = target.closest<HTMLElement>("[data-app-content-shell]");
    if (!shell) return;

    transition?.abort();
    const opening = event.type === "focusin";
    const width = window.innerWidth;
    const height = window.innerHeight;
    const visible = Math.round(viewport.height);
    const controller = new AbortController();
    transition = controller;
    const { signal } = controller;
    const stop = () => controller.abort();
    let timer = 0;
    const predict = opening && Math.abs(visible - height) <= 1 &&
      keyboard?.width === width && keyboard.height === height ? keyboard.visible : undefined;
    const gpuAnims: Animation[] = [];
    let animDone = !predict;
    let resizeSeen = false;
    let handoffFrame = 0;
    let viewportEl: HTMLElement | null = null;
    let wasPinned = false;

    if (predict) {
      // Discard a stale measurement if a hardware keyboard took over.
      keyboard = undefined;
      const pb = parseFloat(getComputedStyle(shell).paddingBottom) || 0;
      shell.style.setProperty("--cc-keyboard-pb", `${pb}px`);
      viewportEl = shell.querySelector<HTMLElement>("[data-page-scroll-viewport]");
      const content = viewportEl?.firstElementChild as HTMLElement | null;
      const scrollFooter =
        viewportEl?.querySelector<HTMLElement>("[data-scroll-footer]") ??
        (content?.lastElementChild as HTMLElement | null);
      const column =
        Array.from(content?.children ?? []).find(
          (child): child is HTMLElement =>
            child instanceof HTMLElement && child.querySelector("[data-timeline-row-id]") !== null,
        ) ?? null;
      const travel = Math.max(0, height - pb - predict);
      wasPinned = viewportEl ? viewportEl.scrollHeight - viewportEl.scrollTop - viewportEl.clientHeight < 4 : false;
      const contentNeeded = (column?.offsetHeight ?? 0) + (scrollFooter?.offsetHeight ?? 0);
      const msgTravel =
        wasPinned && viewportEl
          ? Math.min(travel, Math.max(0, contentNeeded - (viewportEl.clientHeight - travel) - viewportEl.scrollTop))
          : 0;
      const timing: KeyframeAnimationOptions = {
        duration: 260,
        easing: "cubic-bezier(0.38, 0.7, 0.125, 1)",
        fill: "forwards",
      };
      if (scrollFooter && travel >= 1) {
        const anim = scrollFooter.animate(
          [{ transform: "translate3d(0, 0, 0)" }, { transform: `translate3d(0, ${-travel}px, 0)` }],
          timing,
        );
        gpuAnims.push(anim);
        anim.addEventListener("finish", () => {
          animDone = true;
          maybeHandoff();
        });
      } else {
        animDone = true;
      }
      if (column && msgTravel >= 1) {
        gpuAnims.push(
          column.animate(
            [{ transform: "translate3d(0, 0, 0)" }, { transform: `translate3d(0, ${-msgTravel}px, 0)` }],
            timing,
          ),
        );
      }
    }

    const maybeHandoff = () => {
      if (!predict || !animDone || !resizeSeen || signal.aborted || handoffFrame) return;
      handoffFrame = requestAnimationFrame(() => {
        handoffFrame = 0;
        if (signal.aborted) return;
        stop();
        if (wasPinned && viewportEl) {
          viewportEl.scrollTop = viewportEl.scrollHeight - viewportEl.clientHeight;
        }
      });
    };

    const sync = () => {
      if (viewport.scale !== 1) return stop();
      const current = Math.round(viewport.height);
      if (opening && window.innerWidth === width && window.innerHeight === height && height - current >= 80) {
        keyboard = { width, height, visible: current };
        resizeSeen = true;
        maybeHandoff();
      }
      shell.style.setProperty("--cc-keyboard-top", `${Math.round(viewport.pageTop)}px`);
      // Allow the last height transition to finish even after a late iOS resize.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (predict && !resizeSeen) {
          // Hardware keyboard or no resize: release cleanly.
          stop();
        } else stop();
      }, 380);
    };
    signal.addEventListener("abort", () => {
      window.clearTimeout(timer);
      if (handoffFrame) cancelAnimationFrame(handoffFrame);
      gpuAnims.forEach((a) => a.cancel());
      shell.style.removeProperty("--cc-keyboard-height");
      shell.style.removeProperty("--cc-keyboard-pb");
      shell.style.removeProperty("--cc-keyboard-top");
      shell.removeAttribute("data-cc-keyboard");
    });
    window.addEventListener("scroll", sync, { signal });
    viewport.addEventListener("scroll", sync, { signal });
    viewport.addEventListener("resize", sync, { signal });
    // On open with a predicted keyboard height, hold shell layout steady while
    // GPU-composited transforms glide the composer (and pinned messages) up.
    // On blur, hold height at 100% so intermediate iOS visualViewport resizes
    // cannot pause the closing transition short of the bottom.
    shell.setAttribute("data-cc-keyboard", predict ? "opening" : opening ? "" : "closing");
    sync();
  };
  document.addEventListener("pointerup", focusOnTap);
  document.addEventListener("focusin", focus, true);
  document.addEventListener("focusout", focus, true);
  return () => {
    transition?.abort();
    document.removeEventListener("pointerup", focusOnTap);
    document.removeEventListener("focusin", focus, true);
    document.removeEventListener("focusout", focus, true);
  };
}

function enabled(): boolean {
  return (
    !document.documentElement.hasAttribute(ATTR_NO_ANIMATE) &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
