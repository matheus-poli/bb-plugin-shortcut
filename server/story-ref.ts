// Story references in free text: ids, `sc-<id>`, story URLs.

/** `sc-123`, `123`, or a story URL → 123. */
export function parseStoryRef(text: string): number | null {
  const trimmed = text.trim();
  const match =
    trimmed.match(/^(?:sc-)?(\d{1,8})$/i) ??
    trimmed.match(/shortcut\.com\/[^/]+\/story\/(\d{1,8})/i);
  return match === null ? null : Number(match[1]);
}

/** The first `sc-123` in a branch name or title. */
export function storyIdIn(text: string | null | undefined): number | null {
  const match = (text ?? "").match(/(?:^|[^a-z0-9])sc-(\d{1,8})(?![0-9])/i);
  return match === null ? null : Number(match[1]);
}
