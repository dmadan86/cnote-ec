import { DomainError } from "@cnote/core";
import Mustache from "mustache";
import sanitizeHtml from "sanitize-html";

// ---------------------------------------------------------------------------------------------
// Mustache safety. Staff content is logic-less: escaped {{var}} and sections only. Unescaped output
// ({{{x}}} / {{&x}}), partials, delimiter changes and lambdas-by-name are neutralised on save AND
// again before every render (defence in depth).
// ---------------------------------------------------------------------------------------------

const NAME = /^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)*$/;
// Logic-less means data only: never resolve Object.prototype members ({{constructor}}, {{__proto__}}, {{toString}}, ...).
const PROTO_KEYS = new Set(Object.getOwnPropertyNames(Object.prototype));
const isName = (n: string) => NAME.test(n) && !n.split(".").some((seg) => PROTO_KEYS.has(seg));
/**
 * Replaces every Mustache tag, with the same leftmost-match semantics as /\{\{\{([\s\S]*?)\}\}\}|\{\{([\s\S]*?)\}\}/g.
 * That regex was quadratic on unclosed "{{" runs (CodeQL js/polynomial-redos); this scanner is linear because once a
 * closing delimiter is known to be absent from some position on, it is never searched for again.
 */
function replaceMustacheTags(src: string, fn: (triple: string | undefined, dbl: string | undefined) => string): string {
  // Collected as segments and joined once: the output is assembled from slices of `src` and from `fn`, never from
  // string concatenation with the input, so no input text is spliced into template syntax (CodeQL js/unsafe-code-construction).
  const parts: string[] = [];
  let last = 0;
  let from = 0;
  let noTripleClose = false;
  for (;;) {
    const open = src.indexOf("{{", from);
    if (open < 0) break;
    let triple: string | undefined;
    let dbl: string | undefined;
    let end = -1;
    if (!noTripleClose && src.startsWith("{{{", open)) {
      const close = src.indexOf("}}}", open + 3);
      if (close < 0) noTripleClose = true;
      else {
        triple = src.slice(open + 3, close);
        end = close + 3;
      }
    }
    if (end < 0) {
      const close = src.indexOf("}}", open + 2);
      if (close < 0) break; // no "}}" anywhere after this point, so no later tag can match either
      dbl = src.slice(open + 2, close);
      end = close + 2;
    }
    parts.push(src.slice(last, open), fn(triple, dbl));
    last = from = end;
  }
  parts.push(src.slice(last));
  return parts.join("");
}

/** Rewrites `{{{x}}}` and `{{&x}}` to escaped `{{x}}`; drops partials, delimiter switches and malformed tags. */
export function neutralizeMustache(src: string): string {
  return replaceMustacheTags(src, (triple, dbl) => {
    if (triple !== undefined) {
      const name = triple.trim().replace(/^&\s*/, "");
      return isName(name) || name === "." ? `{{${name}}}` : "";
    }
    const inner = (dbl ?? "").trim();
    if (inner === "" ) return "";
    const sigil = inner[0]!;
    if (sigil === "!") return `{{!${inner.slice(1).replace(/[{}]/g, "")}}}`;
    if (sigil === ">" || sigil === "=" || sigil === "<" || sigil === "$" || sigil === "~") return "";
    if (sigil === "&") {
      const n = inner.slice(1).trim();
      return isName(n) ? `{{${n}}}` : "";
    }
    if (sigil === "#" || sigil === "^" || sigil === "/") {
      const n = inner.slice(1).trim();
      return isName(n) ? `{{${sigil}${n}}}` : "";
    }
    return isName(inner) || inner === "." ? `{{${inner}}}` : "";
  });
}

/** Names referenced by {{name}} / sections (top-level segment), for "unknown variable" warnings. */
export function referencedVariables(src: string): string[] {
  const out = new Set<string>();
  const walk = (tokens: unknown[]) => {
    for (const t of tokens as [string, string, number, number, unknown[]?][]) {
      if (["name", "#", "^", "&"].includes(t[0])) out.add(t[1].split(".")[0]!);
      if (t[4]) walk(t[4]);
    }
  };
  try {
    walk(Mustache.parse(src) as unknown[]);
  } catch {
    /* syntax errors are reported by assertValidSyntax */
  }
  return [...out];
}

export function assertValidSyntax(src: string, what = "Template"): void {
  try {
    Mustache.parse(src);
  } catch (e) {
    throw new DomainError("validation", `${what} has a syntax error: ${e instanceof Error ? e.message : "invalid tags"}. Check that every {{#section}} has a matching {{/section}}.`);
  }
}

// ---------------------------------------------------------------------------------------------
// HTML sanitiser (email allowlist)
// ---------------------------------------------------------------------------------------------

const VAR = String.raw`\{\{[\w.]+\}\}`;
// The style parser cannot read "{{var}}" (braces open a CSS block), so variables inside style attributes travel through
// the sanitiser as opaque tokens (mv0x<hex of name>x) and are restored afterwards.
const STYLE_TOKEN = String.raw`mv0x[0-9a-f]{2,80}x`;
const COLOR = new RegExp(String.raw`^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*[\d.]+\s*)?\)|[a-z]{3,20}|${STYLE_TOKEN})$`, "i");
const LEN = /^(-?\d+(\.\d+)?(px|%|em|rem)?|auto)(\s+(-?\d+(\.\d+)?(px|%|em|rem)?|auto)){0,3}$/i;
const SIZE = /^(\d+(\.\d+)?(px|%)|auto|none)$/i;
const STYLES = {
  color: [COLOR],
  "background-color": [COLOR],
  "text-align": [/^(left|right|center|justify)$/i],
  "font-weight": [/^(normal|bold|[1-9]00)$/i],
  "font-style": [/^(normal|italic)$/i],
  "text-decoration": [/^(none|underline|line-through)$/i],
  padding: [LEN],
  margin: [LEN],
  "border-radius": [LEN],
  width: [SIZE],
  "max-width": [SIZE],
};

export const TEMPLATE_ASSET_PATH = /^\/media\/template-assets\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IS_VAR_ONLY = new RegExp(`^${VAR}$`);

function isSafeImgSrc(src: string): boolean {
  if (TEMPLATE_ASSET_PATH.test(src) || IS_VAR_ONLY.test(src)) return true;
  try {
    const u = new URL(src);
    return u.protocol === "https:" && !u.username && !u.password;
  } catch {
    return false;
  }
}
const isSafeHref = (href: string) => /^(https?:\/\/|mailto:|\{\{)/i.test(href.trim()) && !/^\s*(javascript|data|vbscript):/i.test(href);

function options(): sanitizeHtml.IOptions {
  return {
    allowedTags: ["p", "h1", "h2", "h3", "strong", "b", "em", "i", "u", "s", "a", "ul", "ol", "li", "blockquote", "br", "hr", "img", "table", "thead", "tbody", "tr", "td", "th", "span", "div"],
    allowedAttributes: {
      a: ["href", "title", "target", "rel", "style"],
      img: ["src", "alt", "width", "height", "style"],
      table: ["width", "cellpadding", "cellspacing", "border", "align", "role", "style"],
      td: ["colspan", "rowspan", "align", "valign", "width", "style"],
      th: ["colspan", "rowspan", "align", "valign", "width", "style"],
      tr: ["style"],
      p: ["style"], h1: ["style"], h2: ["style"], h3: ["style"], blockquote: ["style"], li: ["style"], ul: ["style"], ol: ["style"], span: ["style"], div: ["style"],
    },
    allowedStyles: { "*": STYLES },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: { img: ["https"] },
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    transformTags: {
      a: (tagName, attribs) => {
        const out: Record<string, string> = { ...attribs };
        if (out.href !== undefined && !isSafeHref(out.href)) delete out.href;
        if (out.target && out.target !== "_blank") delete out.target;
        if (out.target === "_blank") out.rel = "noopener noreferrer";
        else delete out.rel;
        return { tagName, attribs: out };
      },
      img: (tagName, attribs) => {
        const out: Record<string, string> = { ...attribs };
        if (out.src !== undefined && !isSafeImgSrc(out.src)) delete out.src;
        for (const k of ["width", "height"]) if (out[k] !== undefined && !/^\d{1,4}%?$/.test(out[k]!)) delete out[k];
        return { tagName, attribs: out };
      },
    },
    exclusiveFilter: (frame) => frame.tag === "img" && !frame.attribs.src,
  };
}

const STYLE_ATTR = /(\sstyle\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi;
const tokenizeStyleVars = (html: string) =>
  html.replace(STYLE_ATTR, (_m, head: string, dq: string | undefined, sq: string | undefined) => {
    const v = (dq ?? sq ?? "").replace(/\{\{([\w.]+)\}\}/g, (_x, name: string) => `mv0x${Buffer.from(name).toString("hex")}x`);
    return `${head}"${v.replace(/"/g, "&quot;")}"`;
  });
const restoreStyleVars = (html: string) =>
  html.replace(/(\sstyle=")([^"]*)"/g, (_m, head: string, v: string) => `${head}${v.replace(/mv0x([0-9a-f]{2,80})x/g, (_x, hex: string) => {
    const name = Buffer.from(hex, "hex").toString();
    return /^[\w.]+$/.test(name) ? `{{${name}}}` : "";
  })}"`);

function sanitizeOnce(html: string): string {
  return neutralizeMustache(restoreStyleVars(sanitizeHtml(tokenizeStyleVars(neutralizeMustache(html)), options())));
}

/**
 * Sanitise staff-authored (or rendered) HTML for email. Idempotent: the parser can re-nest elements on re-parse
 * (e.g. `<p><p>`), so the pass is repeated until it reaches a fixed point. Mustache tags are neutralised first and last.
 */
export function sanitizeEmailHtml(html: string): string {
  let out = sanitizeOnce(html);
  for (let i = 0; i < 5; i++) {
    const next = sanitizeOnce(out);
    if (next === out) break;
    out = next;
  }
  return out;
}

/** Validate + sanitise on save; throws DomainError("validation") for broken Mustache syntax. */
export function cleanEmailHtml(html: string, what = "Content"): string {
  const clean = sanitizeEmailHtml(html);
  assertValidSyntax(clean, what);
  return clean;
}

/**
 * Removes every `<...>` tag (a "<" up to the next ">"), with the result of repeating /<[^>]*>/g until nothing changes,
 * so removing one tag can never splice together a new one (CodeQL js/incomplete-multi-character-sanitization). One
 * pass is already that fixed point: a "<" with no later ">" means no later tag exists at all, so whatever "<" is left
 * has no ">" after it. Linear, unlike the regex, which rescanned to the end from every unclosed "<" (Sonar S8786).
 */
/** @internal exported for tests; not part of the package entry. */
export function stripTags(s: string): string {
  const parts: string[] = [];
  let last = 0;
  for (;;) {
    const lt = s.indexOf("<", last);
    if (lt < 0) break;
    const gt = s.indexOf(">", lt + 1);
    if (gt < 0) break;
    parts.push(s.slice(last, lt));
    last = gt + 1;
  }
  parts.push(s.slice(last));
  return parts.join("");
}

const BLOCK_CLOSERS: Record<string, RegExp> = { style: /<\/style>/gi, script: /<\/script>/gi, head: /<\/head>/gi, title: /<\/title>/gi };
/**
 * Removes `<style|script|head|title ...>...</same>` blocks (case-insensitive, shortest match), like
 * /<(style|script|head|title)[\s\S]*?<\/\1>/gi but in linear time: that regex was quadratic on many unclosed opening
 * tags (CodeQL js/polynomial-redos). A tag whose closing tag is absent is never searched for again.
 */
function removeBlocks(html: string): string {
  const opener = /<(style|script|head|title)/gi;
  const unclosed = new Set<string>();
  let out = "";
  let last = 0;
  for (let m = opener.exec(html); m; m = opener.exec(html)) {
    const tag = m[1]!.toLowerCase();
    if (unclosed.has(tag)) continue;
    const closer = BLOCK_CLOSERS[tag]!;
    closer.lastIndex = m.index + m[0].length;
    const c = closer.exec(html);
    if (!c) {
      unclosed.add(tag);
      continue;
    }
    out += html.slice(last, m.index);
    last = c.index + c[0].length;
    opener.lastIndex = last;
  }
  return out + html.slice(last);
}

const SPAN_OPEN = /<span/gi;
const SPAN_CLOSE = /<\/span>/gi;
const HIDDEN = /display:\s*none/gi;
/**
 * Removes `<span ...display:none...>...</span>` (case-insensitive, shortest match), with the same leftmost-match result as
 * /<span[^>]*display:\s*none[^>]*>[\s\S]*?<\/span>/gi but in linear time: that regex was quadratic on many `<span` or
 * `display:none` repetitions inside one unterminated tag (CodeQL js/polynomial-redos). Every `<span` start between two
 * `>` shares the same tag end, so the last `display:none` before that `>` is found once per tag end, and a missing
 * `>` or `</span>` ends the scan, because no later start could match either.
 */
/** @internal exported for tests; not part of the package entry. */
export function removeHiddenSpans(html: string): string {
  const parts: string[] = [];
  let last = 0;
  let tagEnd = -1; // the `>` closing the tag region scanned last
  let lastHidden = -1; // start of the last `display:\s*none` match fully inside that region
  SPAN_OPEN.lastIndex = 0;
  for (let m = SPAN_OPEN.exec(html); m; m = SPAN_OPEN.exec(html)) {
    const attrsFrom = m.index + m[0].length;
    if (attrsFrom > tagEnd) {
      tagEnd = html.indexOf(">", attrsFrom);
      if (tagEnd < 0) break;
      lastHidden = -1;
      // scan only this tag's text, so each character is looked at in one region at most
      const attrs = html.slice(attrsFrom, tagEnd);
      HIDDEN.lastIndex = 0;
      for (let h = HIDDEN.exec(attrs); h; h = HIDDEN.exec(attrs)) lastHidden = attrsFrom + h.index;
    }
    if (lastHidden < attrsFrom) continue;
    SPAN_CLOSE.lastIndex = tagEnd + 1;
    const close = SPAN_CLOSE.exec(html);
    if (!close) break;
    parts.push(html.slice(last, m.index));
    last = close.index + close[0].length;
    SPAN_OPEN.lastIndex = last;
  }
  parts.push(html.slice(last));
  return parts.join("");
}

/** Plain-text channels (in_app / sms / whatsapp) and subjects: no HTML at all, Mustache neutralised. */
export function cleanPlainText(text: string, what = "Content", { multiline = true } = {}): string {
  let t = stripTags(neutralizeMustache(text).replace(/\r\n?/g, "\n"));
  if (!multiline) t = t.replace(/\s*\n\s*/g, " ");
  t = t.trim();
  assertValidSyntax(t, what);
  return t;
}

/** Convert email HTML to a readable plain-text alternative. */
export function htmlToText(html: string): string {
  let h = removeHiddenSpans(removeBlocks(html))
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<hr\s*\/?>/gi, "\n----------\n")
    .replace(/<\/(p|div|h[1-6]|tr|table|blockquote|ul|ol)>/gi, "\n\n")
    .replace(/<\/t[dh]>/gi, "  ")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<img[^>]*alt="([^"]*)"[^>]*>/gi, (_m, alt: string) => (alt ? `[${alt}]` : ""))
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, text: string) => {
      const label = stripTags(text).trim();
      const url = href.replace(/&amp;/g, "&");
      return !label || label === url ? url : `${label} (${url})`;
    });
  h = sanitizeHtml(h, { allowedTags: [], allowedAttributes: {} });
  h = h
    .replace(/&nbsp;|\u00a0/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(?:39|x27);/g, "'")
    .replace(/&amp;/g, "&");
  return h.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
}
