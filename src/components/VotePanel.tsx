"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type ScaleId, deckOf } from "@/core/deck";
import type { ClientMessage } from "@/core/protocol";
import type { ParticipantView, TicketView } from "@/core/room";
import { pulseFrom } from "@/scenes/bus";
import { cardPattern } from "@/ui/cardPattern";
import { cardLabel, formatEstimate } from "@/ui/format";

const HIDDEN_KEY = "poker:cards-hidden";

/** The card deck (right sidebar), your card's back for this round, and raising your hand. */
export default function VotePanel({ ticket, me, scale: roomScale, send }: {
  ticket: TicketView | null; me: ParticipantView | null; scale: ScaleId; send: (m: ClientMessage) => void;
}) {
  const isObserver = me?.role === "observer";
  const round = ticket?.rounds[ticket.rounds.length - 1];
  // The running round keeps the deck it started with, even if the scale was changed since.
  const scale = round && ticket?.status !== "estimated" ? round.scale : roomScale;
  const deck = deckOf(scale);
  const revealed = round?.status === "revealed";
  const closed = !ticket || ticket.status === "estimated";
  const myPattern = me && round?.patterns?.[me.id] ? cardPattern(round.patterns[me.id]) : null;
  const hint = !ticket ? "Waiting for a ticket"
    : ticket.status === "estimated" ? `Estimated: ${formatEstimate(ticket.estimate, ticket.scale)}`
    : isObserver ? "You are observing"
    : revealed ? "Votes are revealed"
    : round?.myVote != null ? `Your vote: ${cardLabel(round.myVote, scale)} — you can still change it`
    : "Pick your card";

  // Screen sharing: the cards can be hidden here (nothing about your choice stays visible), or
  // moved to a window of their own that you simply don't share.
  const [hidden, setHidden] = useState(false);
  useEffect(() => { try { setHidden(sessionStorage.getItem(HIDDEN_KEY) === "1"); } catch { /* not remembered */ } }, []);
  const hide = (on: boolean) => { setHidden(on); try { sessionStorage.setItem(HIDDEN_KEY, on ? "1" : "0"); } catch { /* not remembered */ } };
  const [popout, setPopout] = useState<Window | null>(null);
  const openPopout = useCallback(() => {
    const win = window.open("", "poker-cards", "popup=yes,width=460,height=420");
    if (!win) return; // blocked: nothing changes
    win.document.title = "Your cards";
    win.document.head.innerHTML = "";
    // The same look: every stylesheet of this page, with absolute URLs.
    document.querySelectorAll<HTMLElement>('link[rel="stylesheet"], style').forEach((n) => {
      if (n instanceof HTMLLinkElement) {
        const l = win.document.createElement("link");
        l.rel = "stylesheet"; l.href = n.href;
        win.document.head.appendChild(l);
      } else win.document.head.appendChild(n.cloneNode(true));
    });
    const meta = win.document.createElement("meta");
    meta.name = "viewport"; meta.content = "width=device-width, initial-scale=1";
    win.document.head.appendChild(meta);
    win.document.documentElement.className = document.documentElement.className;
    win.document.body.className = `${document.body.className} popout-cards`;
    win.document.body.innerHTML = "";
    setPopout(win);
  }, []);
  // The window is closed (by hand, or because this page goes away): the cards come back here.
  useEffect(() => {
    if (!popout) return;
    const back = () => setPopout(null);
    popout.addEventListener("pagehide", back);
    const poll = setInterval(() => { if (popout.closed) back(); }, 700);
    const closeWith = () => { try { popout.close(); } catch { /* already gone */ } };
    window.addEventListener("pagehide", closeWith);
    return () => { popout.removeEventListener("pagehide", back); clearInterval(poll); window.removeEventListener("pagehide", closeWith); };
  }, [popout]);
  const away = hidden || !!popout;

  // Phones: the deck is a bottom sheet you can stash with a swipe down (and bring back with a swipe
  // up or a tap). It comes back by itself when a new round or ticket starts.
  const [stashed, setStashed] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  // The whole sheet is the swipe area, cards included: a vertical drag moves the sheet, a tap still
  // plays a card (or raises your hand). A drag only starts after a few pixels of mostly-vertical
  // movement, and the click that follows a drag is swallowed.
  const gesture = useRef<{ x: number; y: number; t: number; lastY: number; dragging: boolean } | null>(null);
  const swiped = useRef(false);
  const roundKey = `${ticket?.id}:${round?.number}`;
  useEffect(() => { setStashed(false); }, [roundKey]);

  const onDown = (e: React.PointerEvent) => {
    if (!window.matchMedia("(max-width: 640px)").matches || (e.pointerType === "mouse" && e.button !== 0)) return;
    gesture.current = { x: e.clientX, y: e.clientY, t: performance.now(), lastY: e.clientY, dragging: false };
    swiped.current = false;
  };
  const onMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    g.lastY = e.clientY;
    const dy = e.clientY - g.y, dx = e.clientX - g.x;
    if (!g.dragging) {
      if (Math.abs(dy) < 8 || Math.abs(dy) < Math.abs(dx)) return;
      g.dragging = true;
      // Keep receiving moves even when the finger/mouse leaves the sheet.
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* already released */ }
    }
    setDrag(dy);
  };
  const onUp = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g?.dragging) return; // a tap: buttons handle it
    const dy = g.lastY - g.y;
    const speed = dy / Math.max(1, performance.now() - g.t); // px per ms
    setDrag(null);
    swiped.current = true;
    if (dy > 50 || speed > 0.5) setStashed(true);
    else if (dy < -50 || speed < -0.5) setStashed(false);
  };
  // While dragging, the sheet follows the finger (never above its open position).
  const dragStyle = drag === null ? undefined : {
    transform: stashed ? `translateY(calc(100% - var(--sheet-peek) + ${Math.min(0, drag)}px))` : `translateY(${Math.max(0, drag)}px)`,
    transition: "none",
  };

  const deckEl = (
      <div className="deck sidebar-deck">
        {deck.map((c, i) => (
          <button
            key={String(c)}
            className={`card ${round?.myVote === c ? "selected" : ""}`}
            disabled={closed || isObserver || revealed}
            onClick={(e) => { pulseFrom(e.currentTarget, 1, i / deck.length); send({ type: "vote", card: c }); }}
            aria-pressed={round?.myVote === c}
            aria-label={c === "coffee" ? "coffee break" : `card ${cardLabel(c, scale)}`}
          >
            {cardLabel(c, scale)}
          </button>
        ))}
      </div>
  );
  const backEl = myPattern && !revealed && (
    <p className="my-back small">
      <span className="back-swatch" style={{ backgroundImage: myPattern.backgroundImage, borderColor: myPattern.accent }} />
      Your card&apos;s back this round. Everyone&apos;s back is different, so nobody can tell who picked what.
    </p>
  );
  const handBtn = me && (
    <button
      className={`hand-btn ${me.handRaised ? "raised" : ""}`}
      aria-pressed={me.handRaised}
      title={me.handRaised ? "Lower your hand" : "Raise your hand: you want to say something before the team moves on"}
      onClick={(e) => { pulseFrom(e.currentTarget, 1.1, 0.12); send({ type: "raiseHand", raised: !me.handRaised }); }}
    >
      ✋ {me.handRaised ? "Lower hand" : "Raise hand"}
    </button>
  );

  return (
    <section
      className={`panel vote-panel ${isObserver ? "observing" : ""} ${stashed ? "stashed" : ""} ${drag !== null ? "dragging" : ""}`}
      // Private: others only see *that* someone is in here, never where (it would hint at the card).
      data-cursor-private="cards"
      style={dragStyle}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onClickCapture={(e) => { if (swiped.current) { swiped.current = false; e.preventDefault(); e.stopPropagation(); } }}
    >
      <div className="sheet-grip">
        <button
          type="button" className="sheet-handle" aria-label={stashed ? "Show your cards" : "Hide your cards"} aria-expanded={!stashed}
          onClick={() => setStashed((s) => !s)}
        />
      <div className="ticket-head">
        <h3>Your card <span className="pane-presence" data-cursor-slot="cards" /></h3>
        <span className="card-tools">
          {!away && handBtn}
          {!popout && (
            <button
              type="button" className="hand-btn tool-btn" onClick={() => hide(!hidden)} aria-pressed={hidden}
              title={hidden ? "Show your cards again" : "Hide your cards (e.g. while sharing your screen)"}
            >
              {hidden ? "👁 Show" : "🙈 Hide"}
            </button>
          )}
          {!hidden && (
            <button
              type="button" className="hand-btn tool-btn popout-btn"
              onClick={() => (popout ? popout.close() : openPopout())}
              title={popout ? "Bring the cards back into this window" : "Open the cards in a window of their own — leave it out when you share your screen"}
            >
              {popout ? "⤵ Bring back" : "⧉ Pop out"}
            </button>
          )}
        </span>
      </div>
      <p className="muted small">
        {popout ? "Your cards are in their own window." : hidden ? "Cards hidden — nothing here shows your choice." : hint}
      </p>
      </div>
      {!away && deckEl}
      {!away && backEl}
      {popout && createPortal(
        <div className="popout-picker">
          <div className="ticket-head"><h3>Your card</h3>{handBtn}</div>
          <p className="muted small">{hint}</p>
          {deckEl}
          {backEl}
        </div>,
        popout.document.body,
      )}
    </section>
  );
}
