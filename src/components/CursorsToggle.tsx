"use client";
import { useEffect, useState } from "react";
import { CURSORS_EVENT, cursorsEnabled, setCursorsEnabled } from "@/ui/preferences";

/** Shows everyone's mouse cursors in the room (and shares yours) — this browser only, off by default. */
export default function CursorsToggle() {
  const [on, setOn] = useState(false);

  useEffect(() => {
    setOn(cursorsEnabled());
    const onChange = (e: Event) => setOn((e as CustomEvent<boolean>).detail);
    window.addEventListener(CURSORS_EVENT, onChange);
    return () => window.removeEventListener(CURSORS_EVENT, onChange);
  }, []);

  return (
    <button
      type="button"
      className="bg-toggle small"
      role="switch"
      aria-checked={on}
      title={on ? "Stop showing and sharing cursors" : "Show everyone's cursors and share yours"}
      onClick={() => setCursorsEnabled(!on)}
    >
      <span className={`switch ${on ? "on" : ""}`} aria-hidden /> Show cursors
    </button>
  );
}
