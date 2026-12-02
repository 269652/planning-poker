import { scaleOf } from "@/core/deck";
import type { Ticket } from "@/core/room";
import { cardLabel } from "@/ui/format";

/**
 * Plain-text comment documenting how the estimate came about. Votes are shown as
 * an anonymous distribution, never with voter names.
 */
export function formatEstimateComment(ticket: Ticket, roomName: string): string {
  const revealed = ticket.rounds.filter((r) => r.status === "revealed");
  const how = ticket.resolution === "override" ? "set by the facilitator" : "agreement";
  const scale = scaleOf(ticket.scale);
  const value = scale.names ? `${cardLabel(ticket.estimate, scale.id)} (${scale.unitName})` : `${ticket.estimate} ${scale.unitName}`;
  const lines = [
    `Planning Poker estimate: ${value} (${how} after ${revealed.length} round${revealed.length === 1 ? "" : "s"}) - ${roomName}`,
  ];
  for (const r of revealed) {
    const counts = new Map<string, number>();
    for (const c of Object.values(r.votes)) {
      const face = c === "coffee" ? "coffee" : cardLabel(c, r.scale);
      counts.set(face, (counts.get(face) ?? 0) + 1);
    }
    // Numeric cards in scale order, then "?" and the coffee break.
    const values = scaleOf(r.scale).values;
    const rank = (face: string) => {
      const i = values.findIndex((v) => cardLabel(v, r.scale) === face);
      return i < 0 ? values.length : i;
    };
    const dist = [...counts.entries()]
      .sort((a, b) => rank(a[0]) - rank(b[0]))
      .map(([card, n]) => (n > 1 ? `${card} x${n}` : card))
      .join(", ");
    const spread = r.stats?.spreadSteps;
    lines.push(`Round ${r.number}: ${dist}${spread != null ? ` (spread ${spread} step${spread === 1 ? "" : "s"})` : ""}`);
  }
  return lines.join("\n");
}
