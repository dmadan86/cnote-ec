// Pure string helpers, written without backtracking-prone regexes. The earlier regex forms
// (/^[^\s@]+@[^\s@]+\.[^\s@]+$/, /[.,;:!?)\]]+$/, an unanchored masking regex) were quadratic on crafted input
// (CodeQL js/polynomial-redos). Each helper here is linear and keeps the old behaviour.

/** Same acceptance as /^[^\s@]+@[^\s@]+\.[^\s@]+$/: one "@", no whitespace, a "." in the domain with text on both sides. */
export function isEmailAddress(s: string): boolean {
  if (/\s/.test(s)) return false;
  const at = s.indexOf("@");
  if (at < 1 || s.indexOf("@", at + 1) !== -1) return false;
  const domain = s.slice(at + 1);
  const dot = domain.indexOf(".", 1);
  return dot > 0 && dot < domain.length - 1;
}

const TRAILING_PUNCT = new Set([".", ",", ";", ":", "!", "?", ")", "]"]);
/** Drops sentence punctuation stuck to the end of a link ("https://x/y)." -> "https://x/y"). */
export function stripTrailingPunctuation(s: string): string {
  let end = s.length;
  while (end > 0 && TRAILING_PUNCT.has(s[end - 1]!)) end--;
  return s.slice(0, end);
}

const LOCAL_CHAR = /[A-Za-z0-9._%+-]/;
const DOMAIN_AT = /@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/y;
/**
 * Masks every address inside free text ("user@x.in" → "u***@x.in"). Equivalent to replacing
 * /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g with "$1***$2", in one pass.
 */
export function maskEmailsInText(s: string): string {
  let out = "";
  let last = 0;
  let runStart = -1; // start of the current run of local-part characters, -1 when not in one
  // a while loop, not a for loop: a matched address moves the cursor past its domain (Sonar S2310)
  let i = -1;
  while (++i < s.length) {
    const c = s[i]!;
    if (c === "@" && runStart >= 0) {
      DOMAIN_AT.lastIndex = i;
      const m = DOMAIN_AT.exec(s);
      if (m) {
        out += `${s.slice(last, runStart)}${s[runStart]}***${m[0]}`;
        last = i + m[0].length;
        i = last - 1;
        runStart = -1;
        continue;
      }
    }
    if (LOCAL_CHAR.test(c)) {
      if (runStart < 0) runStart = i;
    } else runStart = -1;
  }
  return out + s.slice(last);
}
