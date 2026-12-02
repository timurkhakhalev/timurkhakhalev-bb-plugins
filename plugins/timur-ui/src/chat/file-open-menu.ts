// File-link context menu: "Reveal in Finder" sits on the menu itself instead of
// inside "Open in", and every app in "Open in" gets its icon.
//
// bb builds this menu from plain items ({ id, label, onSelect }) and renders it
// with Radix ContextMenu; there is no extension point. When a menu opens we read
// its item elements from React's fiber, so a click runs bb's own onSelect. The
// app icons are bb's own: host-provided images from the open-target list, or the
// hashed /assets/<app>-<hash>.png files referenced by bb's thread chunk.
import {
  type OpenTarget,
  type TargetIcon,
  iconFor,
  isTargetList,
  openInElement,
  openInTargets,
  parseAssetIcons,
  revealLabel,
  targetsOf,
} from "./file-open-menu-model";

const MARK = "data-tui-open-menu";
const HIDDEN = "data-tui-hidden";
const MENU = '[role="menu"]';

const CSS = `
[${HIDDEN}] { display: none !important; }
[role="menuitem"]:has(> .tui-app-icon) { display: flex; align-items: center; gap: 8px; }
.tui-app-icon { width: 16px; height: 16px; flex-shrink: 0; border-radius: 3px; object-fit: contain; }
span.tui-app-icon { display: inline-flex; align-items: center; justify-content: center; opacity: .7; }
span.tui-app-icon > svg { width: 14px; height: 14px; }
`;

// Lucide paths for bb's symbol icons (Folder, Terminal, ExternalLink, AppWindow).
const SYMBOLS: Record<string, string> = {
  "file-manager":
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
  "default-app":
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  app: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 4v4"/><path d="M2 8h20"/><path d="M6 4v4"/>',
};

type Fiber = {
  return: Fiber | null;
  memoizedProps?: { children?: unknown } | null;
  dependencies?: { firstContext?: ContextDep | null } | null;
};
type ContextDep = { memoizedValue?: unknown; next?: ContextDep | null };

function fiberOf(node: Element): Fiber | null {
  for (const key of Object.keys(node)) {
    if (key.startsWith("__reactFiber$")) return (node as unknown as Record<string, Fiber>)[key];
  }
  return null;
}

type Found =
  | { kind: "menu"; targets: OpenTarget[]; fiber: Fiber }
  | { kind: "submenu"; targets: OpenTarget[]; fiber: Fiber };

/** Nearest ancestor fiber holding the `Open in` items (submenu) or the item list with `Open in` (menu). */
function findMenu(node: Element): Found | null {
  let fiber = fiberOf(node);
  for (let i = 0; fiber && i < 80; i++, fiber = fiber.return) {
    const children = fiber.memoizedProps?.children;
    if (!Array.isArray(children)) continue;
    const sub = targetsOf(children);
    if (sub.length > 0) return { kind: "submenu", targets: sub, fiber };
    const openIn = openInElement(children);
    if (openIn) return { kind: "menu", targets: openInTargets(openIn), fiber };
  }
  return null;
}

/** bb's open-target records (with icons) from a context the link reads further up. */
function targetIcons(fiber: Fiber | null): Map<string, TargetIcon> {
  const icons = new Map<string, TargetIcon>();
  for (let i = 0; fiber && i < 120; i++, fiber = fiber.return) {
    for (let dep = fiber.dependencies?.firstContext; dep; dep = dep.next) {
      if (!isTargetList(dep.memoizedValue)) continue;
      for (const t of dep.memoizedValue) if (t.icon) icons.set(t.id, t.icon);
      return icons;
    }
  }
  return icons;
}

let assets: Promise<Map<string, string>> | null = null;

/** name → URL of bb's bundled app icons, read from the loaded JS chunks once. */
function assetIcons(): Promise<Map<string, string>> {
  assets ??= (async () => {
    const map = new Map<string, string>();
    const urls = new Set<string>();
    for (const entry of performance.getEntriesByType("resource")) {
      if (/\/assets\/[^/?#]+\.js(?:[?#]|$)/.test(entry.name)) urls.add(entry.name);
    }
    document.querySelectorAll<HTMLScriptElement>("script[src]").forEach((s) => urls.add(s.src));
    // The icons live next to the thread view; try that chunk first.
    const ordered = [...urls].sort((a, b) => Number(b.includes("thread-detail")) - Number(a.includes("thread-detail")));
    for (const url of ordered) {
      try {
        parseAssetIcons(await (await fetch(url)).text(), map);
      } catch {
        continue;
      }
      if (map.has("finder")) break;
    }
    if (map.size === 0) assets = null; // retry on the next menu
    return map;
  })();
  return assets;
}

function iconNode(icon: TargetIcon, assetMap: Map<string, string>): HTMLElement {
  const url = icon.kind === "data-url" ? icon.dataUrl : icon.kind === "builtin" ? assetMap.get(icon.name) : undefined;
  if (url) {
    const img = document.createElement("img");
    img.className = "tui-app-icon";
    img.alt = "";
    img.draggable = false;
    img.src = url;
    return img;
  }
  const name = icon.kind === "symbol" && icon.name in SYMBOLS ? icon.name : "app";
  const span = document.createElement("span");
  span.className = "tui-app-icon";
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${SYMBOLS[name]}</svg>`;
  return span;
}

function ownItems(menu: Element): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter((el) => el.closest(MENU) === menu);
}

function closeMenus() {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
}

/** A menu row that looks like bb's (shallow clone of a plain item) and runs `target`. */
function revealItem(template: HTMLElement, label: string, target: OpenTarget, icon: HTMLElement): HTMLElement {
  const item = template.cloneNode(false) as HTMLElement;
  item.removeAttribute("id");
  item.removeAttribute("data-highlighted");
  item.removeAttribute("data-last-hovered");
  item.removeAttribute("aria-haspopup");
  item.removeAttribute("aria-expanded");
  item.removeAttribute("aria-controls");
  item.removeAttribute("data-state");
  item.setAttribute(MARK, target.id);
  item.tabIndex = -1;
  item.append(icon, document.createTextNode(label));
  // bb highlights items through :focus, as Radix moves focus with the pointer.
  item.addEventListener("pointermove", () => {
    if (document.activeElement !== item) item.focus({ preventScroll: true });
  });
  item.addEventListener("pointerleave", () => item.closest<HTMLElement>(MENU)?.focus({ preventScroll: true }));
  const run = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    closeMenus();
    target.onSelect();
  };
  item.addEventListener("click", run);
  item.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") run(event);
  });
  return item;
}

const menuObservers = new Map<MutationObserver, HTMLElement>();

/** Decorate every menu in or under `node`. */
function scan(node: Node) {
  if (!(node instanceof HTMLElement)) return;
  const menus = node.matches(MENU) ? [node] : Array.from(node.querySelectorAll<HTMLElement>(MENU));
  menus.forEach((menu) => void decorate(menu));
}

/** The submenu mounts inside the menu's own DOM on hover, not in <body>. */
function watchSubmenus(menu: HTMLElement) {
  // Drop observers of menus that have closed since.
  for (const [o, m] of menuObservers) if (!m.isConnected) o.disconnect(), menuObservers.delete(o);
  const observer = new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach(scan)));
  observer.observe(menu, { childList: true, subtree: true });
  menuObservers.set(observer, menu);
}

async function decorate(menu: HTMLElement) {
  if (menu.hasAttribute(MARK)) return;
  const found = findMenu(menu);
  if (!found || found.targets.length === 0) return;
  menu.setAttribute(MARK, "");
  const icons = targetIcons(found.fiber);
  const assetMap = await assetIcons();
  if (!menu.isConnected) return;
  const items = ownItems(menu);

  if (found.kind === "submenu") {
    const byLabel = new Map(found.targets.map((t) => [t.label, t]));
    items.forEach((el, i) => {
      const target = items.length === found.targets.length ? found.targets[i] : byLabel.get(el.textContent?.trim() ?? "");
      if (!target) return;
      if (revealLabel(target)) el.setAttribute(HIDDEN, "");
      if (!el.querySelector(":scope > .tui-app-icon")) el.prepend(iconNode(iconFor(target.id, icons.get(target.id)), assetMap));
    });
    return;
  }

  watchSubmenus(menu);
  menu.querySelectorAll<HTMLElement>(MENU).forEach((sub) => void decorate(sub));
  const trigger = items.find((el) => el.getAttribute("aria-haspopup") === "menu");
  const template = items.find((el) => !el.hasAttribute("aria-haspopup"));
  if (!trigger || !template) return;
  const revealed = found.targets.filter((t) => revealLabel(t));
  for (const target of revealed) {
    const icon = iconNode(iconFor(target.id, icons.get(target.id)), assetMap);
    trigger.before(revealItem(template, revealLabel(target)!, target, icon));
  }
  if (revealed.length === found.targets.length) trigger.setAttribute(HIDDEN, "");
}

export function mountFileOpenMenu(): () => void {
  const style = document.createElement("style");
  style.dataset.bbPlugin = "timur-ui";
  style.textContent = CSS;
  document.head.appendChild(style);

  // Radix portals the menu straight into <body>.
  const observer = new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach(scan)));
  observer.observe(document.body, { childList: true });

  return () => {
    observer.disconnect();
    menuObservers.forEach((_, o) => o.disconnect());
    menuObservers.clear();
    style.remove();
    document.querySelectorAll(`[${MARK}]:not(${MENU})`).forEach((el) => el.remove());
    document.querySelectorAll(`[${HIDDEN}]`).forEach((el) => el.removeAttribute(HIDDEN));
  };
}
