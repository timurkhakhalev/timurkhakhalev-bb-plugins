// Pure parts of the file-link menu rework (file-open-menu.ts), kept DOM-free for tests.

/** bb's open-target icon: an app artwork bundled with bb, a host-provided image, or a symbol. */
export type TargetIcon =
  | { kind: "builtin"; name: string }
  | { kind: "data-url"; dataUrl: string }
  | { kind: "symbol"; name: string };

/** One "Open in <App>" entry of bb's file-link menu. */
export type OpenTarget = { id: string; label: string; onSelect: () => void };

export const OPEN_IN_KEY = "open-in";
export const TARGET_KEY_PREFIX = "open-target:";

/** Targets that move out of the "Open in" submenu onto the menu itself. */
const REVEAL: Record<string, string> = { finder: "Reveal in Finder" };

export function revealLabel(target: OpenTarget): string | null {
  return REVEAL[target.id] ?? null;
}

type ElementLike = { key?: unknown; props?: { onSelect?: unknown; children?: unknown } };

function isElementLike(value: unknown): value is ElementLike {
  return typeof value === "object" && value !== null && "props" in value;
}

/** `Open in` submenu element → its targets. bb renders the submenu as
 *  Sub[SubTrigger(label), SubContent(items)], each item keyed `open-target:<id>`. */
export function targetsOf(elements: unknown): OpenTarget[] {
  if (!Array.isArray(elements)) return [];
  const out: OpenTarget[] = [];
  for (const el of elements) {
    if (!isElementLike(el) || typeof el.key !== "string" || !el.key.startsWith(TARGET_KEY_PREFIX)) continue;
    const { onSelect, children } = el.props ?? {};
    if (typeof onSelect !== "function") continue;
    out.push({
      id: el.key.slice(TARGET_KEY_PREFIX.length),
      label: typeof children === "string" ? children : "",
      onSelect: onSelect as () => void,
    });
  }
  return out;
}

/** The `Open in` element among a menu's top-level item elements, if any. */
export function openInElement(elements: unknown): ElementLike | null {
  if (!Array.isArray(elements)) return null;
  return elements.find((el): el is ElementLike => isElementLike(el) && el.key === OPEN_IN_KEY) ?? null;
}

/** Items of the `Open in` submenu element (children[1] is SubContent). */
export function openInTargets(openIn: ElementLike | null): OpenTarget[] {
  const parts = openIn?.props?.children;
  if (!Array.isArray(parts)) return [];
  const content = parts.find((part) => isElementLike(part) && Array.isArray(part.props?.children));
  return isElementLike(content) ? targetsOf(content.props?.children) : [];
}

/** Icon for a target id, as bb picks it, but Finder uses its app artwork. */
export function iconFor(id: string, icon: TargetIcon | undefined): TargetIcon {
  if (id === "finder") return { kind: "builtin", name: "finder" };
  if (icon) return icon;
  switch (id) {
    case "default-app":
      return { kind: "symbol", name: "default-app" };
    case "file-manager":
      return { kind: "symbol", name: "file-manager" };
    default:
      return { kind: "builtin", name: id };
  }
}

/** bb's hashed app-icon assets referenced from a JS chunk: name → URL
 *  (`/assets/vscode-insiders-Bx9NvRY3.png` → `vscode-insiders`). */
export function parseAssetIcons(source: string, into = new Map<string, string>()): Map<string, string> {
  const re = /["'`](\/assets\/([a-z0-9]+(?:-[a-z0-9]+)*)-[A-Za-z0-9_-]{8}\.(?:png|svg))["'`]/g;
  for (const m of source.matchAll(re)) if (!into.has(m[2])) into.set(m[2], m[1]);
  return into;
}

/** Is this a list of bb open targets (the `{ id, label, capabilities }` records)? */
export function isTargetList(value: unknown): value is Array<{ id: string; icon?: TargetIcon }> {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((t) => typeof t === "object" && t !== null && typeof t.id === "string" && "capabilities" in t)
  );
}
