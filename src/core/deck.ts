/**
 * The planning decks. A room estimates on one *scale*; each scale is an ordered list of numeric
 * cards plus the two special cards "?" (cannot estimate / need more info) and "coffee" (break).
 *
 * Cards are always plain numbers (so they can be stored, compared and written to Jira); a scale may
 * give them names (T-shirt sizes: 1 = XS … 6 = XXL).
 *
 * Fibonacci's 100 is not a Fibonacci number (the next one after 89 is 144); it is kept as the
 * deliberate top-of-scale "epic, needs splitting" card so the deck spans 0..100.
 */
export type SpecialCard = "?" | "coffee";
export type NumericCard = number;
export type Card = NumericCard | SpecialCard;

export const SCALE_IDS = ["fibonacci", "hours", "days", "tshirt"] as const;
export type ScaleId = (typeof SCALE_IDS)[number];

export interface Scale {
  id: ScaleId;
  /** Shown in the dropdown. */
  label: string;
  /** Appended to a final estimate ("8 h"); empty when the card names speak for themselves. */
  unit: string;
  /** What the unit means, for hints and the Jira comment. */
  unitName: string;
  values: readonly number[];
  /** Card face for a value, where it is not the number itself. */
  names?: Readonly<Record<number, string>>;
}

export const SCALES: Readonly<Record<ScaleId, Scale>> = {
  fibonacci: {
    id: "fibonacci", label: "Fibonacci (story points)", unit: "SP", unitName: "story points",
    values: [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 100],
  },
  hours: {
    id: "hours", label: "Hours", unit: "h", unitName: "hours",
    values: [0.5, 1, 2, 4, 6, 8, 12, 16, 24, 32, 40],
  },
  days: {
    id: "days", label: "Person days (PT)", unit: "PT", unitName: "person days",
    values: [0.5, 1, 2, 3, 5, 8, 13, 20],
  },
  tshirt: {
    id: "tshirt", label: "T-shirt sizes", unit: "", unitName: "T-shirt size",
    values: [1, 2, 3, 4, 5, 6],
    names: { 1: "XS", 2: "S", 3: "M", 4: "L", 5: "XL", 6: "XXL" },
  },
};

export const DEFAULT_SCALE: ScaleId = "fibonacci";

export function isScaleId(x: unknown): x is ScaleId {
  return typeof x === "string" && (SCALE_IDS as readonly string[]).includes(x);
}

/** Tolerant lookup: rooms saved before scales existed have none, and mean Fibonacci. */
export function scaleOf(id: ScaleId | undefined | null): Scale {
  return SCALES[id && isScaleId(id) ? id : DEFAULT_SCALE];
}

/** The numeric cards of the default (Fibonacci) scale. */
export const NUMERIC_CARDS: readonly NumericCard[] = SCALES.fibonacci.values;
export const SPECIAL_CARDS: readonly SpecialCard[] = ["?", "coffee"];
export const DECK: readonly Card[] = [...NUMERIC_CARDS, ...SPECIAL_CARDS];

/** The full deck of a scale: its numeric cards, then "?" and coffee. */
export function deckOf(scale: ScaleId | undefined): readonly Card[] {
  return [...scaleOf(scale).values, ...SPECIAL_CARDS];
}

/** Is it a card of *some* scale? (Whether it fits the round's scale is the room's call.) */
export function isCard(x: unknown): x is Card {
  if (x === "?" || x === "coffee") return true;
  return typeof x === "number" && SCALE_IDS.some((id) => (SCALES[id].values as readonly number[]).includes(x));
}

/** A card of the given scale (default: Fibonacci) that is not "?" or coffee. */
export function isNumericCard(x: unknown, scale?: ScaleId): x is NumericCard {
  return typeof x === "number" && (scaleOf(scale).values as readonly number[]).includes(x);
}

/** Position of a numeric card on a scale. Distances between indices are "steps". */
export function cardIndex(card: Card, scale?: ScaleId): number {
  if (!isNumericCard(card, scale)) throw new Error(`Card ${String(card)} has no position on the ${scaleOf(scale).id} scale`);
  return scaleOf(scale).values.indexOf(card);
}
