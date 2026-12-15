// Search palette: bb shows "project · age" under a thread title only when the
// match has no message excerpt; with an excerpt the line is replaced. This adds
// it back as a third line under the excerpt.
//
// No extension point: the row data comes from the React props on bb's
// `[role=option]` element. If bb changes that shape, the line just stops showing.
import { paletteMetaOf } from "./palette-meta-model";

const MARK = "data-tui-palette-meta";
const EXCERPT = "[data-palette-thread-excerpt]";

const CSS = `
[${MARK}] { display: flex; align-items: center; gap: 4px; min-width: 0; margin-top: 2px;
  font-size: 11px; line-height: 14px; color: var(--subtle-foreground); }
[${MARK}] > svg { width: 12px; height: 12px; flex-shrink: 0; opacity: .8; }
[${MARK}] > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

const FOLDER =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>';

function reactProps(el: Element): unknown {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? (el as unknown as Record<string, unknown>)[key] : undefined;
}

function sync() {
  // Drop lines whose row no longer has an excerpt (React reuses rows by index).
  document.querySelectorAll(`[${MARK}]`).forEach((line) => {
    if (!line.parentElement?.querySelector(EXCERPT)) line.remove();
  });
  document.querySelectorAll(EXCERPT).forEach((excerpt) => {
    const option = excerpt.closest('[role="option"]');
    const body = excerpt.parentElement?.parentElement; // title + details column
    if (!option || !body) return;
    const meta = paletteMetaOf(reactProps(option));
    let line = body.querySelector<HTMLElement>(`:scope > [${MARK}]`);
    if (!meta) return void line?.remove();
    const text = [meta.project, meta.age].filter(Boolean).join(" · ");
    const key = `${meta.project ? "p" : ""}${text}`;
    if (line?.dataset.key === key) return;
    if (!line) {
      line = document.createElement("span");
      line.setAttribute(MARK, "");
      body.appendChild(line);
    }
    line.dataset.key = key;
    line.innerHTML = meta.project ? FOLDER : "";
    const label = document.createElement("span");
    label.textContent = text;
    line.title = text;
    line.appendChild(label);
  });
}

export function mountPaletteMeta(): () => void {
  const style = document.createElement("style");
  style.dataset.bbPlugin = "timur-ui";
  style.textContent = CSS;
  document.head.appendChild(style);
  let frame = 0;
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), sync()));
  };
  const observer = new MutationObserver((records) => {
    // Our own writes only touch [MARK] lines; skip them to avoid a loop.
    if (records.every((r) => inOwnLine(r.target) || isOwn(r))) return;
    schedule();
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  schedule();
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    document.querySelectorAll(`[${MARK}]`).forEach((line) => line.remove());
    style.remove();
  };
}

function inOwnLine(node: Node): boolean {
  const el = node instanceof Element ? node : node.parentElement;
  return el?.closest(`[${MARK}]`) != null;
}

function isOwn(r: MutationRecord): boolean {
  const nodes = [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)];
  return nodes.length > 0 && nodes.every((n) => n instanceof Element && n.hasAttribute(MARK));
}
