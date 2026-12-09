import { describe, it, expect, vi } from "vitest";
import { cursorsEnabled, setCursorsEnabled, CURSORS_EVENT } from "@/ui/preferences";

const memory = (): Storage => {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; }, clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k),
  };
};

describe("cursors preference", () => {
  it("is off by default", () => {
    expect(cursorsEnabled(memory())).toBe(false);
    expect(cursorsEnabled(null)).toBe(false);
  });

  it("remembers the choice and announces changes", () => {
    const s = memory();
    const target = new EventTarget();
    const heard = vi.fn();
    target.addEventListener(CURSORS_EVENT, (e) => heard((e as CustomEvent<boolean>).detail));
    setCursorsEnabled(false, s, target);
    expect(cursorsEnabled(s)).toBe(false);
    setCursorsEnabled(true, s, target);
    expect(cursorsEnabled(s)).toBe(true);
    expect(heard.mock.calls).toEqual([[false], [true]]);
  });

  it("survives unavailable storage", () => {
    const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } } as unknown as Storage;
    expect(cursorsEnabled(broken)).toBe(false);
    expect(() => setCursorsEnabled(false, broken, new EventTarget())).not.toThrow();
  });
});
