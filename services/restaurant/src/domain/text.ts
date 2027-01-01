// Letters that Unicode normalisation does not split into a base letter and an accent.
const SPECIAL_LETTERS: Record<string, string> = { đ: 'dj', ß: 'ss', æ: 'ae', ø: 'o', ł: 'l' };

/**
 * Lower-cases text and removes accents, so "Ëmbëlsira" and "embelsira" or "Tavë kosi"
 * and "tave kosi" match. Used both when indexing restaurants and when reading a search.
 */
export function foldText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .replace(/[đßæøł]/g, (letter) => SPECIAL_LETTERS[letter] ?? letter);
}

/** Splits a search into folded words; anything that is not a letter or digit is dropped. */
export function searchWords(query: string, max = 8): string[] {
  return (foldText(query).match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, max);
}

/**
 * Builds a Postgres prefix query ("piz" finds "pizza") from a search. The words only
 * contain letters and digits, so they cannot inject tsquery operators.
 */
export function toPrefixTsQuery(query: string): string | null {
  const words = searchWords(query);
  return words.length > 0 ? words.map((w) => `${w}:*`).join(' & ') : null;
}

/** Makes a URL-friendly name: "Ëmbëlsira Dea" becomes "embelsira-dea". */
export function slugify(value: string): string {
  const slug = foldText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || 'restaurant';
}

const CUISINE_NAMES: Record<string, string> = {
  bbq: 'BBQ',
};

/** Display name for a cuisine slug: "middle-eastern" becomes "Middle Eastern". */
export function cuisineName(slug: string): string {
  return (
    CUISINE_NAMES[slug] ??
    slug
      .split('-')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  );
}
