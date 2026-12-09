// Custom fields: what a story has, Priority's order, and Shortcut's colours.
// Shared by the server (CLI, list order, prompt) and the app.
import type { CustomField, StorySummary } from "../server/types";

type WithFields = Pick<StorySummary, "customFields">;

/** Shortcut's built-in Priority field, when the workspace uses it. */
export function priorityField(fields: CustomField[]): CustomField | null {
  return fields.find((field) => field.canonicalName === "priority") ?? null;
}

export type FieldValue = {
  field: CustomField;
  valueId: string;
  name: string;
  /** A CSS colour for Shortcut's colour key; null when the value has none. */
  color: string | null;
  /** The value's index in the field: 0 is the first (for Priority, the most urgent). */
  rank: number;
};

/** The story's value for one field, or null when it has none. */
export function valueOf(story: WithFields, field: CustomField | null): FieldValue | null {
  if (field === null) return null;
  const chosen = story.customFields.find((value) => value.fieldId === field.id);
  if (chosen === undefined) return null;
  const rank = field.values.findIndex((value) => value.id === chosen.valueId);
  if (rank === -1) return null;
  const value = field.values[rank];
  return {
    field,
    valueId: chosen.valueId,
    name: value?.name ?? chosen.value,
    color: shortcutColor(value?.color ?? null),
    rank,
  };
}

/** The story's values for the given fields, in the fields' order. */
export function valuesOf(story: WithFields, fields: CustomField[]): FieldValue[] {
  return fields.flatMap((field) => valueOf(story, field) ?? []);
}

export type Priority = FieldValue & {
  /** For colour: the top third of the scale is high, the bottom third low. */
  level: "high" | "medium" | "low";
};

export function priorityOf(story: WithFields, field: CustomField | null): Priority | null {
  const value = valueOf(story, field);
  if (value === null) return null;
  const count = value.field.values.length;
  const scale = count > 1 ? value.rank / (count - 1) : 0;
  return { ...value, level: scale < 1 / 3 ? "high" : scale <= 2 / 3 ? "medium" : "low" };
}

/**
 * Most urgent first, stories without a priority last; Shortcut's own order
 * (position) breaks ties, as on a Shortcut board.
 */
export function byPriority(field: CustomField | null): (a: StorySummary, b: StorySummary) => number {
  const rank = (story: StorySummary) => valueOf(story, field)?.rank ?? Number.POSITIVE_INFINITY;
  return (a, b) => {
    const difference = rank(a) - rank(b);
    if (difference !== 0 && !Number.isNaN(difference)) return difference;
    return a.position - b.position;
  };
}

/** Fields named in a comma-separated list (case-insensitive), in the list's order. */
export function fieldsNamed(names: string, fields: CustomField[]): CustomField[] {
  return names
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name.length > 0)
    .flatMap((name) => fields.find((field) => field.name.trim().toLowerCase() === name) ?? [])
    .filter((field, index, list) => list.indexOf(field) === index);
}

// Shortcut's colour keys, as CSS colours readable on light and dark themes.
const SHORTCUT_COLORS: Record<string, string> = {
  red: "#e5484d",
  orange: "#f76b15",
  yellow: "#e2b33e",
  "yellow-green": "#9ac93f",
  green: "#30a46c",
  turquoise: "#12a594",
  "sky-blue": "#4fb8e8",
  blue: "#3e63dd",
  "midnight-blue": "#3451b2",
  purple: "#8e4ec6",
  fuchsia: "#d6409f",
  pink: "#e93d82",
  brass: "#a18072",
  gray: "#8b8d98",
  slate: "#64748b",
  black: "#52525b",
};

export function shortcutColor(key: string | null): string | null {
  return key === null ? null : (SHORTCUT_COLORS[key] ?? null);
}
