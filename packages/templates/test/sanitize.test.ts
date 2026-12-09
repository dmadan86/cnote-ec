import { describe, expect, it } from "vitest";
import { renderMustache } from "../src/assemble";
import { cleanEmailHtml, cleanPlainText, htmlToText, neutralizeMustache, removeHiddenSpans, sanitizeEmailHtml, stripTags } from "../src/sanitize";

describe("mustache safety", () => {
  it("escapes {{var}} for HTML", () => {
    expect(renderMustache("<p>{{name}}</p>", { name: `<script>alert(1)</script> & "x"` }, true)).toBe("<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;</p>");
  });
  it("does not escape when rendering plain text", () => {
    expect(renderMustache("Hi {{name}}", { name: "A & B" }, false)).toBe("Hi A & B");
  });
  it("strips triple-stash and ampersand tags (converted to escaped tags)", () => {
    expect(neutralizeMustache("{{{name}}} {{& name}} {{&name}}")).toBe("{{name}} {{name}} {{name}}");
    expect(renderMustache("{{{x}}}", { x: "<b>hi</b>" }, true)).toBe("&lt;b&gt;hi&lt;/b&gt;");
    expect(renderMustache("{{&x}}", { x: "<b>hi</b>" }, true)).toBe("&lt;b&gt;hi&lt;/b&gt;");
  });
  it("drops partials, delimiter changes and malformed tags; keeps sections", () => {
    expect(neutralizeMustache("{{> secret}}{{=<% %>=}}{{ a b }}")).toBe("");
    expect(renderMustache("{{#show}}yes{{/show}}{{^show}}no{{/show}}", { show: true }, true)).toBe("yes");
    expect(renderMustache("{{#show}}yes{{/show}}{{^show}}no{{/show}}", { show: "" }, true)).toBe("no");
  });
  it("removes triple-stash on save (sanitised HTML never contains it)", () => {
    const out = cleanEmailHtml("<p>{{{ body }}} and {{&raw}}</p>");
    expect(out).not.toContain("{{{");
    expect(out).not.toContain("{{&");
    expect(out).toContain("{{body}}");
  });
  it("rejects broken syntax on save", () => {
    expect(() => cleanEmailHtml("<p>{{#a}}open</p>")).toThrow(/syntax error/);
    expect(() => cleanPlainText("{{#a}} x")).toThrow(/syntax error/);
  });
});

describe("sanitizer allowlist", () => {
  it("removes script, event handlers and javascript: urls", () => {
    const out = sanitizeEmailHtml(`<p onclick="x()">a</p><script>alert(1)</script><a href="javascript:alert(1)">l</a><img src="x" onerror="alert(1)"><iframe src="https://e.com"></iframe>`);
    expect(out).not.toMatch(/script|onclick|onerror|javascript|iframe|<img/i);
    expect(out).toContain("<p>a</p>");
  });
  it("allows http/https/mailto links only and adds rel for _blank", () => {
    expect(sanitizeEmailHtml(`<a href="https://a.com" target="_blank">x</a>`)).toBe(`<a href="https://a.com" target="_blank" rel="noopener noreferrer">x</a>`);
    expect(sanitizeEmailHtml(`<a href="mailto:a@b.com">x</a>`)).toContain('href="mailto:a@b.com"');
    expect(sanitizeEmailHtml(`<a href="ftp://a.com">x</a>`)).not.toContain("href");
    expect(sanitizeEmailHtml(`<a href="/relative">x</a>`)).not.toContain("href");
    expect(sanitizeEmailHtml(`<a href="data:text/html,<b>">x</a>`)).not.toContain("href");
  });
  it("keeps template variables in href", () => {
    expect(sanitizeEmailHtml(`<a href="{{resetUrl}}">reset</a>`)).toContain('href="{{resetUrl}}"');
  });
  it("img src must be https or a template asset path", () => {
    const id = "123e4567-e89b-12d3-a456-426614174000";
    expect(sanitizeEmailHtml(`<img src="https://cdn.example.com/a.png" alt="a">`)).toContain("<img");
    expect(sanitizeEmailHtml(`<img src="/media/template-assets/${id}" alt="a">`)).toContain(`/media/template-assets/${id}`);
    expect(sanitizeEmailHtml(`<img src="http://cdn.example.com/a.png">`)).not.toContain("<img");
    expect(sanitizeEmailHtml(`<img src="data:image/png;base64,AAAA">`)).not.toContain("<img");
    expect(sanitizeEmailHtml(`<img src="/media/other/x">`)).not.toContain("<img");
  });
  it("filters style properties and values", () => {
    const out = sanitizeEmailHtml(`<p style="color: #ff0000; text-align: center; position: fixed; background: url(javascript:x); padding: 10px; width: expression(alert(1))">x</p>`);
    expect(out).toContain("color:#ff0000");
    expect(out).toContain("text-align:center");
    expect(out).toContain("padding:10px");
    expect(out).not.toMatch(/position|background:|expression|url\(/);
  });
  it("drops unknown tags/attributes but keeps their text", () => {
    const out = sanitizeEmailHtml(`<section class="x" id="y"><font color="red">hi</font><style>p{}</style></section>`);
    expect(out).toBe("hi");
  });
  it("keeps typical TipTap output", () => {
    const html = `<h2 style="text-align: center">T</h2><p><strong>b</strong> <em>i</em> <u>u</u> <s>s</s> <span style="color: rgb(1, 2, 3)">c</span></p><ul><li><p>a</p></li></ul><blockquote><p>q</p></blockquote><hr>`;
    const out = sanitizeEmailHtml(html);
    for (const t of ["<h2", "<strong>", "<em>", "<u>", "<s>", "<ul>", "<li>", "<blockquote>", "<hr"]) expect(out).toContain(t);
  });
  it("is idempotent", () => {
    const once = sanitizeEmailHtml(`<p style="color:#fff">{{name}} <a href="https://a.com?x=1&y=2">l</a></p>`);
    expect(sanitizeEmailHtml(once)).toBe(once);
  });
});

describe("htmlToText", () => {
  it("produces readable text with links", () => {
    const t = htmlToText(`<h2>Hi &amp; welcome</h2><p>Click <a href="https://a.com/x?a=1&amp;b=2">here</a></p><ul><li>one</li><li>two</li></ul>`);
    expect(t).toContain("Hi & welcome");
    expect(t).toContain("here (https://a.com/x?a=1&b=2)");
    expect(t).toContain("- one");
  });
});

describe("linear-time scanners (CodeQL js/polynomial-redos, js/incomplete-multi-character-sanitization)", () => {
  const LEGACY_TAG = /\{\{\{([\s\S]*?)\}\}\}|\{\{([\s\S]*?)\}\}/g;
  // Tag boundaries as the old regex found them; each tag is then neutralised on its own.
  const legacyNeutralize = (src: string) => src.replace(LEGACY_TAG, (m) => neutralizeMustache(m));
  const pick = (alphabet: string[], n: number, seed: number) => {
    let x = seed;
    let out = "";
    for (let i = 0; i < n; i++) {
      x = (x * 1103515245 + 12345) % 2147483648;
      out += alphabet[x % alphabet.length];
    }
    return out;
  };

  it("neutralizeMustache finds the same tags as the old regex on random brace soup", () => {
    for (let seed = 1; seed <= 3000; seed++) {
      const s = pick(["{", "}", "a", " ", "&", "#", "/", "x.y"], 1 + (seed % 24), seed);
      expect(neutralizeMustache(s)).toBe(legacyNeutralize(s));
    }
  });

  it("neutralizeMustache stays fast on unclosed tag runs", () => {
    const t0 = performance.now();
    neutralizeMustache("{{{{{{a".repeat(20_000));
    neutralizeMustache("{{{a }} ".repeat(20_000));
    neutralizeMustache("{{".repeat(50_000));
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it("htmlToText drops style/script/head/title blocks and stays fast on unclosed openers", () => {
    expect(htmlToText("<HEAD><title>x</title></head><p>Hi</p><Script>evil()</SCRIPT><style>p{}</style>")).toBe("Hi");
    expect(htmlToText("<p>a</p><head>unclosed <p>b</p>")).toContain("unclosed");
    const t0 = performance.now();
    htmlToText("<head".repeat(20_000));
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it("removeHiddenSpans removes the same spans as the old regex on random tag soup", () => {
    const legacy = (h: string) => h.replace(/<span[^>]*display:\s*none[^>]*>[\s\S]*?<\/span>/gi, "");
    const parts = ["<span", "<SPAN", " style=\"", "display:none", "display: none", "DISPLAY:NONE", "display:", ">", "</span>", "</SPAN>", "x", " ", "\""];
    for (let seed = 1; seed <= 4000; seed++) {
      const s = pick(parts, 1 + (seed % 16), seed);
      expect(removeHiddenSpans(s), JSON.stringify(s)).toBe(legacy(s));
    }
  });

  it("htmlToText drops hidden preheader spans, keeps visible ones, and stays fast on repeated span openers", () => {
    expect(htmlToText('<span style="display:none">preview</span><p>Body <span style="color: red">red</span></p>')).toBe("Body red");
    expect(htmlToText('<SPAN STYLE="DISPLAY: NONE">a</SPAN><span>b</span>')).toBe("b");
    const t0 = performance.now();
    removeHiddenSpans("<span".repeat(30_000));
    removeHiddenSpans("<span" + "display:none".repeat(30_000));
    removeHiddenSpans("<span display:none>".repeat(30_000));
    removeHiddenSpans("<span>x".repeat(30_000));
    htmlToText("<span".repeat(20_000) + ">");
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it("stripTags gives the fixed point of repeated /<[^>]*>/g removal in one linear pass", () => {
    const legacy = (input: string) => {
      let s = input;
      let prev: string;
      do {
        prev = s;
        s = s.replace(/<[^>]*>/g, "");
      } while (s !== prev);
      return s;
    };
    for (let seed = 1; seed <= 4000; seed++) {
      const s = pick(["<", ">", "a", "b", "/", " ", "<script>", "</"], 1 + (seed % 20), seed);
      expect(stripTags(s), JSON.stringify(s)).toBe(legacy(s));
    }
    const t0 = performance.now();
    stripTags("<".repeat(100_000));
    stripTags("<a".repeat(50_000) + ">");
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it("cleanPlainText and link labels strip tags completely", () => {
    expect(cleanPlainText("a <scr<script>ipt>alert(1)</script> b")).not.toMatch(/<script/i);
    expect(htmlToText('<a href="https://x.in">go <b>now</b></a>')).toBe("go now (https://x.in)");
  });
});
