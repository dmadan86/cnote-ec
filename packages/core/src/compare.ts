/**
 * Code-unit order for strings: the order `Array.prototype.sort()` uses with no
 * comparator, made explicit (SonarCloud S2871). Use it for ids, keys, slugs and
 * hashes where the order feeds cache keys or canonical output; use
 * `localeCompare` for labels people read.
 */
export function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
