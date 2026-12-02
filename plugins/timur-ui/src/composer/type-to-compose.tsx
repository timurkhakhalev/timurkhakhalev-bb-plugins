// Type to compose: a printable key pressed while nothing editable has focus goes into
// the composer, so typing starts a message without ⌘⇧C first (as in Codex).
//
// bb picks the target: `experimental_useActiveComposer()` is the composer that held
// the caret last in the focused surface (pane), else that surface's main composer.
// The key is inserted through the SDK (`insert` at the end, then `focus`), so it does
// not depend on the browser routing a keystroke into a just-focused editor.
import { useEffect, useRef } from "react";
import { experimental_useActiveComposer as useActiveComposer, useSettings } from "@get-bb/plugin-sdk/app";
import { shouldCapture } from "./type-to-compose-policy";

/** App overlay with no UI: one document keydown listener while the setting is on. */
export function TypeToCompose() {
  const { values = {}, isLoading } = useSettings();
  const enabled = !isLoading && values.typeToCompose !== false;
  const composer = useActiveComposer();
  // The listener reads the latest handle without re-subscribing on every draft change.
  const active = useRef(composer);
  active.current = composer;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = active.current;
      if (!target || !shouldCapture(event, document.activeElement, document)) return;
      event.preventDefault();
      try {
        target.insert(event.key, { at: "end" });
        target.focus();
      } catch {
        // The composer went away between render and keydown; the next key retries.
      }
    };
    // Bubble phase: bb's own shortcuts and any focused widget see the key first and
    // can claim it with preventDefault.
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [enabled]);

  return null;
}
