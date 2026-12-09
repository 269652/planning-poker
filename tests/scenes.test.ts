import { describe, it, expect, vi } from "vitest";
import type { RoomView, TicketView, RoundView } from "@/core/room";
import { emitScene, onScene } from "@/scenes/bus";
import { sceneEventsFor } from "@/scenes/events";
import { cardPattern } from "@/ui/cardPattern";

describe("cardPattern (procedural card backs)", () => {
  it("is deterministic for an id and differs between ids", () => {
    const a = cardPattern("0b1e6f1c-1111-4a2b-9c3d-000000000001");
    expect(cardPattern("0b1e6f1c-1111-4a2b-9c3d-000000000001")).toEqual(a);
    const others = new Set(Array.from({ length: 30 }, (_, i) => cardPattern(`id-${i}`).backgroundImage));
    expect(others.size).toBe(30);
  });

  it("produces a CSS background with an inline SVG and an accent colour", () => {
    const p = cardPattern("x");
    expect(p.backgroundImage).toMatch(/^url\("data:image\/svg\+xml,/);
    expect(p.accent).toMatch(/^hsl\(/);
    expect(decodeURIComponent(p.backgroundImage)).toContain("<svg");
  });
});

describe("scene event bus", () => {
  it("delivers events to subscribers until they unsubscribe", () => {
    const fn = vi.fn();
    const off = onScene(fn);
    emitScene({ kind: "sparkle" });
    off();
    emitScene({ kind: "sparkle" });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

const round = (over: Partial<RoundView>): RoundView => ({
  number: 1, status: "voting", voted: [], votes: null, myVote: null, scale: "fibonacci", stats: null, rule: null, startedAt: 0, revealedAt: null, patterns: {}, ...over,
});
const ticket = (over: Partial<TicketView>): TicketView => ({
  id: "t1", title: "T", source: "jira", key: "K-1", currentEstimate: null, status: "open", estimate: null, resolution: null,
  rounds: [round({})], writeback: { status: "none" }, convergence: {} as TicketView["convergence"], ...over,
});
const person = (id: string, over: Partial<RoomView["participants"][number]> = {}) =>
  ({ id, name: id.toUpperCase(), role: "voter" as const, connected: true, isHost: id === "a", isModerator: false, hasVoted: false, handRaised: false, ...over });
const view = (over: Partial<RoomView>): RoomView => ({
  id: "R", name: "R", board: null, rule: "unanimous", scale: "fibonacci", cursors: false, you: "a", hostId: "a", currentTicketId: "t1",
  participants: [person("a")], tickets: [ticket({})], chat: [], ...over,
});
const stats = (agreed: boolean, spreadSteps: number) => ({ agreed, spreadSteps } as unknown as RoundView["stats"]);

describe("sceneEventsFor (room changes become the organism's moods)", () => {
  it("nothing on the first state", () => {
    expect(sceneEventsFor(null, view({}))).toEqual([]);
  });

  it("a reveal with agreement brings harmony; a wide spread brings turbulence", () => {
    const agreed = view({ tickets: [ticket({ rounds: [round({ status: "revealed", stats: stats(true, 0) })] })] });
    expect(sceneEventsFor(view({}), agreed)).toEqual([{ kind: "reveal", agreed: true, spread: 0 }]);
    const split = view({ tickets: [ticket({ rounds: [round({ status: "revealed", stats: stats(false, 6) })] })] });
    expect(sceneEventsFor(view({}), split)).toEqual([{ kind: "reveal", agreed: false, spread: 6 }]);
  });

  it("a new round calms back to neutral; an accepted estimate settles; a synced write-back shimmers", () => {
    const revealed = view({ tickets: [ticket({ rounds: [round({ status: "revealed", stats: stats(false, 3) })] })] });
    const next = view({ tickets: [ticket({ rounds: [round({ status: "revealed", stats: stats(false, 3) }), round({ number: 2 })] })] });
    expect(sceneEventsFor(revealed, next)).toEqual([{ kind: "new-round" }]);
    const est = view({ tickets: [ticket({ status: "estimated", estimate: 5, writeback: { status: "pending" } })] });
    expect(sceneEventsFor(view({}), est)).toEqual([{ kind: "settle" }]);
    const synced = view({ tickets: [ticket({ status: "estimated", estimate: 5, writeback: { status: "synced" } })] });
    expect(sceneEventsFor(est, synced)).toEqual([{ kind: "shimmer" }]);
  });

  it("someone joining sparkles; moving to another ticket is a new chapter", () => {
    const joined = view({ participants: [person("a"), person("b")] });
    expect(sceneEventsFor(view({}), joined)).toEqual([{ kind: "sparkle" }]);
    const other = view({ currentTicketId: "t2", tickets: [ticket({}), ticket({ id: "t2" })] });
    expect(sceneEventsFor(view({ tickets: [ticket({}), ticket({ id: "t2" })] }), other)).toEqual([{ kind: "next-scene" }]);
  });

  it("a raised hand makes the organism reach for that person", () => {
    const before = view({ participants: [person("a"), person("b")] });
    const raised = view({ participants: [person("a"), person("b", { handRaised: true })] });
    expect(sceneEventsFor(before, raised)).toEqual([{ kind: "hand", participantId: "b" }]);
    expect(sceneEventsFor(raised, before)).toEqual([]);
  });
});
