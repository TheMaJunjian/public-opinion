/** PostgreSQL JSON rejects a lone surrogate. Preserve the existing UTF-16
 * bounds, backing off one unit if the limit splits a supplementary character. */
export function boundedExcerpt(text: string, limit: number) {
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
}
