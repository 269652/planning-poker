import { describe, it, expect } from "vitest";
import { parseClientMessage, ProtocolError } from "@/core/protocol";

const p = (o: unknown) => parseClientMessage(JSON.stringify(o));

describe("parseClientMessage", () => {
  it("parses join with defaults and trims", () => {
    expect(p({ type: "join", roomId: "ABC", name: " Al " })).toEqual({ type: "join", roomId: "ABC", name: "Al", role: "voter", token: undefined });
  });

  it("accepts observer role and token", () => {
    expect(p({ type: "join", roomId: "ABC", name: "Al", role: "observer", token: "t" })).toMatchObject({ role: "observer", token: "t" });
  });

  it("rejects bad json, non-objects, unknown types", () => {
    expect(() => parseClientMessage("{nope")).toThrow(ProtocolError);
    expect(() => parseClientMessage("42")).toThrow(ProtocolError);
    expect(() => p({ type: "explode" })).toThrow(ProtocolError);
  });

  it("validates cards on vote", () => {
    expect(p({ type: "vote", card: 13 })).toEqual({ type: "vote", card: 13 });
    expect(p({ type: "vote", card: "coffee" })).toEqual({ type: "vote", card: "coffee" });
    expect(() => p({ type: "vote", card: 7 })).toThrow(ProtocolError);
    expect(() => p({ type: "vote" })).toThrow(ProtocolError);
  });

  it("parses simple host commands", () => {
    for (const type of ["reveal", "nextRound", "nextTicket", "ping"] as const) expect(p({ type })).toEqual({ type });
  });

  it("finalize value is optional but must be numeric card when present", () => {
    expect(p({ type: "finalize" })).toEqual({ type: "finalize", value: undefined });
    expect(p({ type: "finalize", value: 8 })).toEqual({ type: "finalize", value: 8 });
    expect(() => p({ type: "finalize", value: "?" })).toThrow(ProtocolError);
  });

  it("validates ticket commands", () => {
    expect(p({ type: "addTicket", title: " Do it ", description: "d" })).toEqual({ type: "addTicket", title: "Do it", description: "d" });
    expect(() => p({ type: "addTicket", title: "" })).toThrow(ProtocolError);
    expect(p({ type: "selectTicket", ticketId: "x" })).toEqual({ type: "selectTicket", ticketId: "x" });
    expect(() => p({ type: "selectTicket" })).toThrow(ProtocolError);
    expect(p({ type: "setCursors", on: true })).toEqual({ type: "setCursors", on: true });
    expect(() => p({ type: "setCursors", on: "yes" })).toThrow(ProtocolError);
    expect(p({ type: "quickRound" })).toEqual({ type: "quickRound", title: undefined });
    expect(p({ type: "quickRound", title: " Naming " })).toEqual({ type: "quickRound", title: "Naming" });
  });

  it("validates importJira keys (non-empty, bounded, well-formed)", () => {
    expect(p({ type: "importJira", issueKeys: ["A-1", "PROJ-22"] })).toEqual({ type: "importJira", issueKeys: ["A-1", "PROJ-22"] });
    expect(() => p({ type: "importJira", issueKeys: [] })).toThrow(ProtocolError);
    expect(() => p({ type: "importJira", issueKeys: ["not a key"] })).toThrow(ProtocolError);
    expect(() => p({ type: "importJira", issueKeys: Array.from({ length: 201 }, (_, i) => `A-${i + 1}`) })).toThrow(ProtocolError);
  });

  it("validates nudge (everyone who hasn't voted, or one participant)", () => {
    expect(p({ type: "nudge" })).toEqual({ type: "nudge", participantId: undefined });
    expect(p({ type: "nudge", participantId: "p1" })).toEqual({ type: "nudge", participantId: "p1" });
    expect(() => p({ type: "nudge", participantId: 42 })).toThrow(ProtocolError);
  });

  it("validates raiseHand", () => {
    expect(p({ type: "raiseHand", raised: true })).toEqual({ type: "raiseHand", raised: true });
    expect(p({ type: "raiseHand", raised: false })).toEqual({ type: "raiseHand", raised: false });
    expect(() => p({ type: "raiseHand", raised: "yes" })).toThrow(ProtocolError);
  });

  it("validates editTicket", () => {
    expect(p({ type: "editTicket", reqId: "r", ticketId: "t", description: "" })).toEqual({ type: "editTicket", reqId: "r", ticketId: "t", description: "" });
    expect(p({ type: "editTicket", reqId: "r", ticketId: "t", title: " T ", description: "h2. x" }))
      .toEqual({ type: "editTicket", reqId: "r", ticketId: "t", title: " T ", description: "h2. x" }); // the host trims
    expect(() => p({ type: "editTicket", reqId: "r", ticketId: "t" })).toThrow(ProtocolError); // nothing to change
    // A blank title reaches the host, which answers with an editResult (the editor waits for one).
    expect(p({ type: "editTicket", reqId: "r", ticketId: "t", title: "" })).toMatchObject({ title: "" });
    expect(() => p({ type: "editTicket", reqId: "r", ticketId: "t", title: 5 })).toThrow(ProtocolError);
    expect(() => p({ type: "editTicket", reqId: "r", ticketId: "t", title: "x".repeat(256) })).toThrow(ProtocolError);
    expect(() => p({ type: "editTicket", reqId: "r", ticketId: "t", description: 5 })).toThrow(ProtocolError);
  });

  it("validates setScale", () => {
    expect(p({ type: "setScale", scale: "hours" })).toEqual({ type: "setScale", scale: "hours" });
    expect(() => p({ type: "setScale", scale: "furlongs" })).toThrow(ProtocolError);
    expect(() => p({ type: "setScale" })).toThrow(ProtocolError);
  });

  it("validates setRule", () => {
    expect(p({ type: "setRule", rule: "adjacent" })).toEqual({ type: "setRule", rule: "adjacent" });
    expect(() => p({ type: "setRule", rule: "majority" })).toThrow(ProtocolError);
  });

  it("rejects oversize messages", () => {
    expect(() => parseClientMessage(JSON.stringify({ type: "addTicket", title: "x".repeat(70_000) }))).toThrow(ProtocolError);
  });
});

describe("message type registry", () => {
  it("every registered client type is accepted by the parser (no drift)", async () => {
    const { CLIENT_MESSAGE_TYPES } = await import("@/core/protocol");
    const samples: Record<string, unknown> = {
      join: { roomId: "R", name: "n" }, vote: { card: 1 }, reveal: {}, nextRound: {}, nextTicket: {}, finalize: {},
      reopen: { ticketId: "t" }, selectTicket: { ticketId: "t" }, removeTicket: { ticketId: "t" },
      addTicket: { title: "t" }, quickRound: {}, setCursors: { on: true }, importJira: { issueKeys: ["A-1"] }, retryWriteback: { ticketId: "t" },
      setRule: { rule: "adjacent" }, setScale: { scale: "tshirt" }, raiseHand: { raised: true }, nudge: {}, chat: { text: "hi" }, react: { messageId: "m", emoji: "👍" }, leave: {}, ping: {},
      setModerator: { participantId: "p", moderator: true }, jira: { reqId: "r1", op: "searchBoards", args: ["BMG"] },
      stream: { kind: "end" }, cursor: { spot: null }, editTicket: { reqId: "r", ticketId: "t", title: "New" },
    };
    expect(Object.keys(samples).sort()).toEqual([...CLIENT_MESSAGE_TYPES].sort());
    for (const type of CLIENT_MESSAGE_TYPES) expect(() => p({ type, ...(samples[type] as object) }), type).not.toThrow();
  });
});
