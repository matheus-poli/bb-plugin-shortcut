// Shortcut's Priority field: what a story has, and the order it gives.
// Shared by the server (CLI, list order) and the app.
import type { PriorityField, StorySummary } from "../server/types";

export type Priority = {
  valueId: string;
  name: string;
  /** 0 is the most urgent value the field has. */
  rank: number;
  /** For colour: the top third of the scale is high, the bottom third low. */
  level: "high" | "medium" | "low";
};

export function priorityOf(story: Pick<StorySummary, "customFields">, field: PriorityField | null): Priority | null {
  if (field === null) return null;
  const chosen = story.customFields.find((value) => value.fieldId === field.id);
  if (chosen === undefined) return null;
  const rank = field.values.findIndex((value) => value.id === chosen.valueId);
  if (rank === -1) return null;
  const scale = field.values.length > 1 ? rank / (field.values.length - 1) : 0;
  return {
    valueId: chosen.valueId,
    name: field.values[rank]?.name ?? chosen.value,
    rank,
    level: scale < 1 / 3 ? "high" : scale <= 2 / 3 ? "medium" : "low",
  };
}

/**
 * Most urgent first, stories without a priority last; Shortcut's own order
 * (position) breaks ties, as on a Shortcut board.
 */
export function byPriority(field: PriorityField | null): (a: StorySummary, b: StorySummary) => number {
  const rank = (story: StorySummary) => priorityOf(story, field)?.rank ?? Number.POSITIVE_INFINITY;
  return (a, b) => {
    const difference = rank(a) - rank(b);
    if (difference !== 0 && !Number.isNaN(difference)) return difference;
    return a.position - b.position;
  };
}
