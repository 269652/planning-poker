function local(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

const CURSORS_KEY = "poker:cursors";
/** Fired on window when showing everyone's cursors is switched on/off (detail: boolean). */
export const CURSORS_EVENT = "poker:cursors-change";

/** Whether this browser shows other people's cursors (and shares its own). Off unless switched on (in ⚙ Settings). */
export function cursorsEnabled(storage: Storage | null = local()): boolean {
  try { return storage?.getItem(CURSORS_KEY) === "on"; } catch { return false; }
}

export function setCursorsEnabled(on: boolean, storage: Storage | null = local(), target: EventTarget = window): void {
  try { storage?.setItem(CURSORS_KEY, on ? "on" : "off"); } catch { /* not remembered, still applied */ }
  target.dispatchEvent(new CustomEvent(CURSORS_EVENT, { detail: on }));
}
