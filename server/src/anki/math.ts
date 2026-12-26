import { stripped } from "./text";

const tags = /<!--[^]*?-->|<\/?[a-z][\w:-]*(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const protectedHtml = /<(script|style|code|pre|textarea)\b(?:[^>"']|"[^"]*"|'[^']*')*>[^]*?(?:<\/\1\s*>|$)/gi;

// Keep offsets aligned with the original fragment, hiding delimiters in HTML.
export function renderMath(html: string): string {
  const masked = html
    .replace(/[\x00-\x04]/g, " ")
    .replace(protectedHtml, (s) => "\x00".repeat(s.length))
    .replace(tags, (s) => {
      if (/^<\/?anki-mathjax\b/i.test(s)) return (s[1] === "/" ? "\x02" : "\x01") + "\x04".repeat(s.length - 1);
      return (/^<\/?(?:br|div|p|li|table|tr|hr|h\d|section|blockquote)\b/i.test(s) ? "\x03" : "_").repeat(s.length);
    });
  const start = /\\[([]|\[(?:latex|\${1,2})\]|\x01\x04*|(?<!\\)\${1,2}/gi;
  const ends: Record<string, string> = {
    "\\(": "\\)",
    "\\[": "\\]",
    "[$]": "[/$]",
    "[$$]": "[/$$]",
    "[latex]": "[/latex]",
    $: "$",
    $$: "$$",
  };
  let last = 0,
    out = "";
  for (let m; (m = start.exec(masked));) {
    const open = m[0].toLowerCase();
    const from = start.lastIndex;
    const element = open[0] === "\x01";
    const close = element ? "\x02" : ends[open];
    const end = new RegExp((open.startsWith("$") ? "(?<!\\\\)" : "") + close.replace(/[\\()[\]$]/g, "\\$&"), "gi");
    end.lastIndex = from;
    const match = end.exec(masked);
    if (!match) continue;
    const body = masked.slice(from, match.index);
    if (
      body.includes("\x00") ||
      (open === "$" && (!body || /^[\s$]|[\s$]$|[\x03\r\n]/.test(body) || /[\d$]/.test(masked[end.lastIndex] ?? "")))
    )
      continue;
    let display = element ? /\bblock\s*=\s*["']?true/i.test(html.slice(m.index, from)) : ["\\[", "[$$]", "$$"].includes(open);
    const raw = html.slice(from, match.index);
    const cleaned = raw.replace(tags, (t) => (/^<\/?(?:br|div)\b/i.test(t) ? "\n" : ""));
    let tex = stripped(cleaned.replaceAll("<", "&lt;"));
    if (open === "[latex]") {
      const wrapped = /^(\${1,2})([^]*?)\1$/.exec(tex.trim());
      const env = /^\\begin\{(displaymath|equation\*?|align\*?)\}([^]*)\\end\{\1\}$/.exec(tex.trim());
      if (wrapped) {
        display = wrapped[1].length === 2;
        tex = wrapped[2];
      } else if (env) {
        display = true;
        tex = env[1].startsWith("align") ? "\\begin{aligned}" + env[2] + "\\end{aligned}" : env[2];
      } else {
        out += html.slice(last, m.index) + raw;
        last = start.lastIndex = end.lastIndex;
        continue;
      }
    }
    out += html.slice(last, m.index) + '<span class="anki-math" data-display="' + Number(display) + '">' + Bun.escapeHTML(tex) + "</span>";
    last = start.lastIndex = element ? match.index + /^\x02\x04*/.exec(masked.slice(match.index))![0].length : end.lastIndex;
  }
  return out + html.slice(last);
}
