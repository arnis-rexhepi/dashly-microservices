/** Warm, food-friendly backgrounds for restaurants without a cover photo. */
export const COVER_COLORS = [
  '#7A2E1E',
  '#9C4A1A',
  '#2F5D50',
  '#3B4A6B',
  '#6B3E5E',
  '#8A6A1F',
  '#1F5C73',
  '#5A6B2F',
] as const;

/** Picks a cover colour from the name, so the same name always gets the same colour. */
export function coverColorFor(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COVER_COLORS[hash % COVER_COLORS.length] ?? COVER_COLORS[0];
}
