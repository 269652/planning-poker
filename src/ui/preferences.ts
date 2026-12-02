const KEY = "poker:background";
/** Fired on window when the animated background is switched on/off (detail: boolean). */
export const BACKGROUND_EVENT = "poker:background-change";

function local(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

/** Whether this browser shows the animated background. Off unless switched on (in ⚙ Settings). */
export function backgroundEnabled(storage: Storage | null = local()): boolean {
  try { return storage?.getItem(KEY) === "on"; } catch { return false; }
}

export function setBackgroundEnabled(on: boolean, storage: Storage | null = local(), target: EventTarget = window): void {
  try { storage?.setItem(KEY, on ? "on" : "off"); } catch { /* not remembered, still applied */ }
  target.dispatchEvent(new CustomEvent(BACKGROUND_EVENT, { detail: on }));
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
