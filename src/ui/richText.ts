/**
 * Rich text for editing ticket descriptions: one small document model, with converters from and to
 * Jira wiki markup (what Jira's REST v2 stores), Markdown (the editor's source view; pasted text),
 * the editor's HTML, and the editor's DOM.
 *
 *   load:  Jira markup ─parseJira→ blocks ─toHtml→ editor
 *   save:  editor DOM ─domToBlocks→ blocks ─toJira→ Jira markup
 *   source view / pasting Markdown:  parseMd ⇄ toMd
 *
 * Safety: HTML is only ever produced by `toHtml`, which escapes all text and links http(s)/mailto
 * only. Pasted HTML is parsed into blocks (in an inert document) and re-rendered, never inserted.
 *
 * Jira constructs the model doesn't know ({color}, {panel}, !image.png!, [~user] …) stay plain text
 * and pass through unchanged, so editing a description doesn't destroy them.
 */

export type Inl =
  | { t: "text"; v: string }
  | { t: "b" | "i" | "s"; c: Inl[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inl[] }
  | { t: "br" };

export interface ListItem { c: Inl[]; sub: ListBlock[] }
export interface ListBlock { t: "ul" | "ol"; items: ListItem[] }
export interface TableCell { header: boolean; c: Inl[] }

export type Blk =
  | { t: "p"; c: Inl[] }
  | { t: "h"; level: number; c: Inl[] }
  | ListBlock
  | { t: "pre"; lang?: string; v: string }
  | { t: "quote"; c: Blk[] }
  | { t: "table"; rows: { cells: TableCell[] }[] }
  | { t: "hr" };

export const SAFE_HREF = /^(?:https?:\/\/|mailto:)[^\s<>"]+$/i;

function pushText(out: Inl[], v: string): void {
  if (!v) return;
  const last = out[out.length - 1];
  if (last?.t === "text") last.v += v;
  else out.push({ t: "text", v });
}

function pushAll(out: Inl[], ns: Inl[]): void {
  for (const n of ns) if (n.t === "text") pushText(out, n.v); else out.push(n);
}

/** Lines of a paragraph (or list item) joined with line breaks. */
function joinLines(lines: string[], inline: (s: string) => Inl[]): Inl[] {
  const out: Inl[] = [];
  lines.forEach((l, k) => { if (k) out.push({ t: "br" }); pushAll(out, inline(l)); });
  return out;
}

export function plainText(ns: Inl[]): string {
  return ns.map((n) => (n.t === "text" || n.t === "code" ? n.v : n.t === "br" ? "\n" : n.t === "link" || n.t === "b" || n.t === "i" || n.t === "s" ? plainText(n.c) : "")).join("");
}

/** Builds nested lists from items that carry their own nesting (Jira: "*#" markers). */
function nest(items: { kinds: ("ul" | "ol")[]; c: Inl[] }[]): ListBlock {
  const root: ListBlock = { t: items[0].kinds[0], items: [] };
  for (const it of items) {
    let list = root;
    for (let d = 1; d < it.kinds.length; d++) {
      let parent = list.items[list.items.length - 1];
      if (!parent) { parent = { c: [], sub: [] }; list.items.push(parent); }
      let sub = parent.sub[parent.sub.length - 1];
      if (!sub || sub.t !== it.kinds[d]) { sub = { t: it.kinds[d], items: [] }; parent.sub.push(sub); }
      list = sub;
    }
    list.items.push({ c: it.c, sub: [] });
  }
  return root;
}

// ---- Jira wiki markup → blocks ------------------------------------------------------------------

const JIRA_INLINE = new RegExp(
  [
    String.raw`(\\\\)`, // 1 \\ forced line break
    String.raw`(\\[^\s])`, // 2 an escaped character: kept as written
    String.raw`\{\{(.+?)\}\}`, // 3 {{monospace}}
    String.raw`\[([^\]|\n]*)\|((?:https?:\/\/|mailto:)[^\]\s|]+)\]`, // 4, 5 [text|url]
    String.raw`\[((?:https?:\/\/|mailto:)[^\]\s|]+)\]`, // 6 [url]
    String.raw`(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])`, // 7 *bold*
    String.raw`(?<![\w_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w_])`, // 8 _italic_
    String.raw`(?<![\w-])-(?=[^\s-])([^-\n]*?[^\s-])-(?![\w-])`, // 9 -strike-
  ].join("|"),
  "g",
);

export function parseJiraInline(text: string): Inl[] {
  const out: Inl[] = [];
  let pos = 0;
  for (const m of text.matchAll(JIRA_INLINE)) {
    pushText(out, text.slice(pos, m.index));
    pos = m.index! + m[0].length;
    if (m[1] !== undefined) out.push({ t: "br" });
    else if (m[2] !== undefined) pushText(out, m[2]);
    else if (m[3] !== undefined) out.push({ t: "code", v: m[3] });
    else if (m[5] !== undefined) out.push({ t: "link", href: m[5], c: m[4] ? parseJiraInline(m[4]) : [{ t: "text", v: m[5] }] });
    else if (m[6] !== undefined) out.push({ t: "link", href: m[6], c: [{ t: "text", v: m[6] }] });
    else if (m[7] !== undefined) out.push({ t: "b", c: parseJiraInline(m[7]) });
    else if (m[8] !== undefined) out.push({ t: "i", c: parseJiraInline(m[8]) });
    else if (m[9] !== undefined) out.push({ t: "s", c: parseJiraInline(m[9]) });
  }
  pushText(out, text.slice(pos));
  return out;
}

/** `{code:java}`, `{code:language=java|title=x}` → "java". */
function codeLang(params: string): string | undefined {
  for (const p of params.replace(/^:/, "").split("|")) {
    if (!p) continue;
    if (!p.includes("=")) return p.trim() || undefined;
    const [k, v] = p.split("=");
    if (k.trim() === "language" && v?.trim()) return v.trim();
  }
  return undefined;
}

/** One table row: `||h||h||`, `|c|c|`, or mixed. `|` inside [links] and {{code}} is not a separator. */
function jiraRow(row: string): { cells: TableCell[] } {
  const cells: { header: boolean; text: string }[] = [];
  let cur: { header: boolean; text: string } | null = null;
  let bracket = 0;
  let code = false;
  for (let k = 0; k < row.length; k++) {
    if (!code && row.startsWith("{{", k)) { code = true; if (cur) cur.text += "{{"; k++; continue; }
    if (code && row.startsWith("}}", k)) { code = false; if (cur) cur.text += "}}"; k++; continue; }
    const ch = row[k];
    if (!code && ch === "[") bracket++;
    else if (!code && ch === "]" && bracket > 0) bracket--;
    if (!code && bracket === 0 && ch === "|" && row[k - 1] !== "\\") {
      const header = row[k + 1] === "|";
      if (header) k++;
      if (cur) cells.push(cur);
      cur = { header, text: "" };
      continue;
    }
    if (cur) cur.text += ch;
  }
  if (cur && cur.text.trim()) cells.push(cur);
  return { cells: cells.map((c) => ({ header: c.header, c: parseJiraInline(c.text.trim()) })) };
}

const JIRA_LIST = /^([*#]+|-)\s+(.*)$/;

function jiraBlocks(lines: string[]): Blk[] {
  const out: Blk[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) { out.push({ t: "p", c: joinLines(para, parseJiraInline) }); para = []; } };

  for (let i = 0; i < lines.length; i++) {
    const tr = lines[i].trim();

    const code = /^\{(code|noformat)(:[^}]*)?\}(.*)$/.exec(tr);
    if (code) {
      flush();
      const close = `{${code[1]}}`;
      const body: string[] = [];
      let rest = code[3];
      let after = "";
      for (;;) {
        const at = rest.indexOf(close);
        if (at >= 0) { body.push(rest.slice(0, at)); after = rest.slice(at + close.length).trim(); break; }
        body.push(rest);
        if (++i >= lines.length) break;
        rest = lines[i];
      }
      const lang = code[1] === "code" && code[2] ? codeLang(code[2]) : undefined;
      out.push({ t: "pre", ...(lang ? { lang } : {}), v: body.join("\n").replace(/^\n+|\n+$/g, "") });
      if (after) out.push({ t: "p", c: parseJiraInline(after) });
      continue;
    }

    const quote = /^\{quote\}(.*)$/.exec(tr);
    if (quote) {
      flush();
      const body: string[] = [];
      let rest = quote[1];
      for (;;) {
        const at = rest.indexOf("{quote}");
        if (at >= 0) { body.push(rest.slice(0, at)); break; }
        body.push(rest);
        if (++i >= lines.length) break;
        rest = lines[i];
      }
      const c = jiraBlocks(body);
      if (c.length) out.push({ t: "quote", c });
      continue;
    }

    if (!tr) { flush(); continue; }

    const h = /^h([1-6])\.\s*(.*)$/.exec(tr);
    if (h) { flush(); out.push({ t: "h", level: Number(h[1]), c: parseJiraInline(h[2]) }); continue; }

    const bq = /^bq\.\s?(.*)$/.exec(tr);
    if (bq) { flush(); out.push({ t: "quote", c: [{ t: "p", c: parseJiraInline(bq[1]) }] }); continue; }

    if (/^-{4,}$/.test(tr)) { flush(); out.push({ t: "hr" }); continue; }

    if (tr.startsWith("|")) {
      flush();
      const rows: { cells: TableCell[] }[] = [];
      for (; i < lines.length && lines[i].trim().startsWith("|"); i++) {
        const row = jiraRow(lines[i].trim());
        if (row.cells.length) rows.push(row);
      }
      i--;
      if (rows.length) out.push({ t: "table", rows });
      continue;
    }

    if (JIRA_LIST.test(tr)) {
      flush();
      const items: { kinds: ("ul" | "ol")[]; c: Inl[] }[] = [];
      for (; i < lines.length; i++) {
        const m = JIRA_LIST.exec(lines[i].trim());
        if (!m) break;
        const markers = m[1] === "-" ? "*" : m[1];
        const kinds = [...markers].map((ch) => (ch === "#" ? "ol" : "ul") as "ul" | "ol");
        if (items.length && kinds[0] !== items[0].kinds[0]) break; // another kind of list starts
        items.push({ kinds, c: parseJiraInline(m[2]) });
      }
      i--;
      out.push(nest(items));
      continue;
    }

    para.push(tr);
  }
  flush();
  return out;
}

export function parseJira(src: string): Blk[] {
  return jiraBlocks(src.replace(/\r\n?/g, "\n").split("\n"));
}

// ---- blocks → Jira wiki markup ------------------------------------------------------------------

/** Markers must hug the text: surrounding spaces go outside (`*bold* `, not `*bold *`). */
function hug(marker: string, inner: string, close = marker): string {
  const core = inner.trim();
  if (!core) return inner;
  const lead = /^\s*/.exec(inner)![0];
  const trail = /\s*$/.exec(inner)![0];
  return `${lead}${marker}${core}${close}${trail}`;
}

const BR_MARK = "\u0000";

/** Inline nodes as Jira markup; a line break becomes `br` (spaces around it are dropped). */
function jiraInl(ns: Inl[], br: string): string {
  return jiraInlRaw(ns, br).replace(/ *\u0000 */g, br);
}

function jiraInlRaw(ns: Inl[], br: string): string {
  return ns.map((n) => {
    switch (n.t) {
      case "text": return n.v.replace(/\u0000/g, "");
      case "br": return BR_MARK;
      case "code": return n.v ? `{{${n.v}}}` : "";
      case "b": return hug("*", jiraInlRaw(n.c, br));
      case "i": return hug("_", jiraInlRaw(n.c, br));
      case "s": return hug("-", jiraInlRaw(n.c, br));
      case "link": {
        const label = plainText(n.c).trim();
        return label && label !== n.href ? `[${jiraInlRaw(n.c, br).trim()}|${n.href}]` : `[${n.href}]`;
      }
    }
  }).join("");
}

const JIRA_BR = " \\\\ ";

function jiraList(l: ListBlock, prefix: string): string {
  const mark = prefix + (l.t === "ol" ? "#" : "*");
  return l.items.map((it) => [`${mark} ${jiraInl(it.c, JIRA_BR).trim()}`, ...it.sub.map((s) => jiraList(s, mark))].join("\n")).join("\n");
}

function jiraBlock(b: Blk): string {
  switch (b.t) {
    case "p": return jiraInl(b.c, "\n").trim();
    case "h": return `h${b.level}. ${jiraInl(b.c, JIRA_BR).trim()}`;
    case "ul": case "ol": return jiraList(b, "");
    case "pre": return `{code${b.lang ? `:${b.lang}` : ""}}\n${b.v}\n{code}`;
    case "quote": {
      const only = b.c.length === 1 && b.c[0].t === "p" ? b.c[0] : null;
      if (only && only.t === "p" && !only.c.some((n) => n.t === "br")) return `bq. ${jiraInl(only.c, "\n").trim()}`;
      return `{quote}\n${toJira(b.c)}\n{quote}`;
    }
    case "table":
      return b.rows.map((r) => r.cells.map((c) => `${c.header ? "||" : "|"}${jiraInl(c.c, JIRA_BR).trim() || " "}`).join("")
        + (r.cells[r.cells.length - 1]?.header ? "||" : "|")).join("\n");
    case "hr": return "----";
  }
}

export function toJira(blocks: Blk[]): string {
  return blocks.map(jiraBlock).filter((s) => s.trim() !== "").join("\n\n");
}

// ---- Markdown → blocks --------------------------------------------------------------------------

const MD_INLINE = new RegExp(
  [
    String.raw`\\([!-\/:-@\[-\x60{-~])`, // 1 \escaped punctuation
    String.raw`(<[Bb][Rr]\s*\/?>)`, // 2 <br>
    String.raw`(\x60+)(.+?)\3`, // 3, 4 `code`
    String.raw`\[([^\]\n]*)\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"\n]*")?\s*\)`, // 5, 6 [text](url "title")
    String.raw`<((?:https?:\/\/|mailto:)[^>\s]+)>`, // 7 <autolink>
    String.raw`\*\*(?=\S)(.+?)(?<=\S)\*\*`, // 8 **bold**
    String.raw`__(?=\S)(.+?)(?<=\S)__`, // 9 __bold__
    String.raw`~~(?=\S)(.+?)(?<=\S)~~`, // 10 ~~strike~~
    String.raw`\*(?=[^\s*])(.+?)(?<=[^\s*])\*`, // 11 *italic*
    String.raw`(?<![\w_])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![\w_])`, // 12 _italic_
  ].join("|"),
  "g",
);

export function parseMdInline(text: string): Inl[] {
  const out: Inl[] = [];
  let pos = 0;
  for (const m of text.matchAll(MD_INLINE)) {
    pushText(out, text.slice(pos, m.index));
    pos = m.index! + m[0].length;
    if (m[1] !== undefined) pushText(out, m[1]);
    else if (m[2] !== undefined) out.push({ t: "br" });
    else if (m[4] !== undefined) {
      const v = /^ .*[^ ].* $/.test(m[4]) ? m[4].slice(1, -1) : m[4];
      out.push({ t: "code", v });
    } else if (m[6] !== undefined) {
      if (SAFE_HREF.test(m[6])) out.push({ t: "link", href: m[6], c: m[5] ? parseMdInline(m[5]) : [{ t: "text", v: m[6] }] });
      else pushText(out, m[0]);
    } else if (m[7] !== undefined) out.push({ t: "link", href: m[7], c: [{ t: "text", v: m[7] }] });
    else if (m[8] !== undefined || m[9] !== undefined) out.push({ t: "b", c: parseMdInline(m[8] ?? m[9]) });
    else if (m[10] !== undefined) out.push({ t: "s", c: parseMdInline(m[10]) });
    else if (m[11] !== undefined || m[12] !== undefined) out.push({ t: "i", c: parseMdInline(m[11] ?? m[12]) });
  }
  pushText(out, text.slice(pos));
  return out;
}

const MD_FENCE = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/;
const MD_HEADING = /^\s{0,3}(#{1,6})\s+(.*)$/;
const MD_HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const MD_QUOTE = /^\s{0,3}>/;
const MD_TABLE = /^\s*\|/;
const MD_LI = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const MD_TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const blank = (l: string | undefined) => l === undefined || /^\s*$/.test(l);
const startsBlock = (l: string) => MD_FENCE.test(l) || MD_HEADING.test(l) || MD_HR.test(l) || MD_QUOTE.test(l) || MD_TABLE.test(l) || MD_LI.test(l);

function mdCells(row: string): string[] {
  let r = row.trim();
  if (r.startsWith("|")) r = r.slice(1);
  if (r.endsWith("|") && !r.endsWith("\\|")) r = r.slice(0, -1);
  return r.split(/(?<!\\)\|/).map((c) => c.trim());
}

function mdBlocks(ls: string[]): Blk[] {
  const out: Blk[] = [];
  let i = 0;
  while (i < ls.length) {
    const l = ls[i];
    if (blank(l)) { i++; continue; }

    const fence = MD_FENCE.exec(l);
    if (fence) {
      const closeRe = new RegExp(`^\\s*${fence[1][0] === "`" ? "`" : "~"}{${fence[1].length},}\\s*$`);
      const body: string[] = [];
      i++;
      while (i < ls.length && !closeRe.test(ls[i])) body.push(ls[i++]);
      i++;
      out.push({ t: "pre", ...(fence[2] ? { lang: fence[2] } : {}), v: body.join("\n") });
      continue;
    }

    const h = MD_HEADING.exec(l);
    if (h) {
      out.push({ t: "h", level: h[1].length, c: parseMdInline(h[2].replace(/\s+#+\s*$/, "").trim()) });
      i++;
      continue;
    }

    if (MD_HR.test(l)) { out.push({ t: "hr" }); i++; continue; }

    if (MD_QUOTE.test(l)) {
      const body: string[] = [];
      while (i < ls.length && MD_QUOTE.test(ls[i])) body.push(ls[i++].replace(/^\s{0,3}>\s?/, ""));
      const c = mdBlocks(body);
      if (c.length) out.push({ t: "quote", c });
      continue;
    }

    if (MD_TABLE.test(l)) {
      const raw: string[] = [];
      while (i < ls.length && MD_TABLE.test(ls[i])) raw.push(ls[i++]);
      const header = raw.length > 1 && MD_TABLE_SEP.test(raw[1]);
      const rows = raw.filter((_, k) => !(header && k === 1)).map((r, k) => ({
        cells: mdCells(r).map((c) => ({ header: header && k === 0, c: parseMdInline(c) })),
      }));
      out.push({ t: "table", rows });
      continue;
    }

    if (MD_LI.test(l)) {
      const items: { indent: number; ordered: boolean; text: string[] }[] = [];
      while (i < ls.length) {
        const m = MD_LI.exec(ls[i]);
        if (m) {
          const indent = m[1].replace(/\t/g, "    ").length;
          const ordered = /\d/.test(m[2]);
          if (items.length && indent <= items[0].indent && ordered !== items[0].ordered) break; // another list
          items.push({ indent, ordered, text: [m[3]] });
          i++;
          continue;
        }
        if (!blank(ls[i]) && items.length && !startsBlock(ls[i])) { items[items.length - 1].text.push(ls[i].trim()); i++; continue; }
        if (blank(ls[i]) && i + 1 < ls.length && MD_LI.test(ls[i + 1])) { i++; continue; } // a loose list
        break;
      }
      const root: ListBlock = { t: items[0].ordered ? "ol" : "ul", items: [] };
      const stack: { indent: number; list: ListBlock }[] = [{ indent: items[0].indent, list: root }];
      for (const it of items) {
        while (stack.length > 1 && it.indent < stack[stack.length - 1].indent) stack.pop();
        let top = stack[stack.length - 1];
        const parent = top.list.items[top.list.items.length - 1];
        if (it.indent > top.indent && parent) {
          const sub: ListBlock = { t: it.ordered ? "ol" : "ul", items: [] };
          parent.sub.push(sub);
          stack.push({ indent: it.indent, list: sub });
          top = stack[stack.length - 1];
        }
        top.list.items.push({ c: joinLines(it.text, parseMdInline), sub: [] });
      }
      out.push(root);
      continue;
    }

    const para: string[] = [];
    while (i < ls.length && !blank(ls[i]) && (para.length === 0 || !startsBlock(ls[i]))) para.push(ls[i++].trim());
    out.push({ t: "p", c: joinLines(para, parseMdInline) });
  }
  return out;
}

export function parseMd(src: string): Blk[] {
  return mdBlocks(src.replace(/\r\n?/g, "\n").split("\n"));
}

/** Does pasted plain text look like Markdown (worth formatting)? */
export function looksLikeMarkdown(text: string): boolean {
  return /^\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|```|~~~|\|)/m.test(text)
    || /\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|~~[^~\n]+~~/.test(text);
}

// ---- blocks → Markdown --------------------------------------------------------------------------

const escMd = (v: string) => v.replace(/[\\`*_[\]~<]/g, "\\$&");

/** A paragraph line that would read as a block (list, heading, quote, table, rule) gets escaped. */
function escLineStart(line: string): string {
  if (MD_HR.test(line)) return `\\${line.trimStart()}`;
  const num = /^(\s*\d+)([.)])(\s|$)/.exec(line);
  if (num) return `${num[1]}\\${num[2]}${line.slice(num[0].length - num[3].length)}`;
  return line.replace(/^(\s*)([-+#>|])(?=\s|$|#|\|)/, "$1\\$2");
}

function mdInl(ns: Inl[], br: string): string {
  return ns.map((n) => {
    switch (n.t) {
      case "text": return escMd(n.v);
      case "br": return br;
      case "code": {
        if (!n.v) return "";
        const ticks = n.v.includes("`") ? "``" : "`";
        const pad = n.v.startsWith("`") || n.v.endsWith("`") ? " " : "";
        return `${ticks}${pad}${n.v}${pad}${ticks}`;
      }
      case "b": return hug("**", mdInl(n.c, br));
      case "i": return hug("*", mdInl(n.c, br));
      case "s": return hug("~~", mdInl(n.c, br));
      case "link": return `[${mdInl(n.c, br)}](${n.href})`;
    }
  }).join("");
}

function mdList(l: ListBlock, indent: string): string {
  return l.items.map((it, k) => {
    const marker = l.t === "ol" ? `${k + 1}.` : "-";
    const sub = indent + " ".repeat(marker.length + 1);
    return [`${indent}${marker} ${mdInl(it.c, "<br>").trim()}`, ...it.sub.map((s) => mdList(s, sub))].join("\n");
  }).join("\n");
}

function mdBlock(b: Blk): string {
  switch (b.t) {
    case "p": return mdInl(b.c, "\n").trim().split("\n").map(escLineStart).join("\n");
    case "h": return `${"#".repeat(b.level)} ${mdInl(b.c, "<br>").trim()}`;
    case "ul": case "ol": return mdList(b, "");
    case "pre": {
      const fence = b.v.includes("```") ? "~~~" : "```";
      return `${fence}${b.lang ?? ""}\n${b.v}\n${fence}`;
    }
    case "quote": return toMd(b.c).split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n");
    case "table": {
      const rows = b.rows.map((r) => `| ${r.cells.map((c) => mdInl(c.c, "<br>").trim().replace(/(?<!\\)\|/g, "\\|") || " ").join(" | ")} |`);
      const first = b.rows[0]?.cells;
      if (first?.length && first.every((c) => c.header)) rows.splice(1, 0, `| ${first.map(() => "---").join(" | ")} |`);
      return rows.join("\n");
    }
    case "hr": return "---";
  }
}

export function toMd(blocks: Blk[]): string {
  return blocks.map(mdBlock).filter((s) => s.trim() !== "").join("\n\n");
}

// ---- blocks → editor HTML -----------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function inlineHtml(ns: Inl[]): string {
  return ns.map((n) => {
    switch (n.t) {
      case "text": return esc(n.v);
      case "br": return "<br>";
      case "code": return `<code>${esc(n.v)}</code>`;
      case "b": return `<strong>${inlineHtml(n.c)}</strong>`;
      case "i": return `<em>${inlineHtml(n.c)}</em>`;
      case "s": return `<s>${inlineHtml(n.c)}</s>`;
      case "link": return SAFE_HREF.test(n.href) ? `<a href="${esc(n.href)}">${inlineHtml(n.c)}</a>` : inlineHtml(n.c);
    }
  }).join("");
}

function htmlBlock(b: Blk): string {
  switch (b.t) {
    case "p": return `<p>${inlineHtml(b.c) || "<br>"}</p>`;
    case "h": return `<h${b.level}>${inlineHtml(b.c) || "<br>"}</h${b.level}>`;
    case "ul": case "ol":
      return `<${b.t}>${b.items.map((it) => `<li>${inlineHtml(it.c) || "<br>"}${it.sub.map(htmlBlock).join("")}</li>`).join("")}</${b.t}>`;
    case "pre": return `<pre${b.lang ? ` data-lang="${esc(b.lang)}"` : ""}>${esc(b.v) || "<br>"}</pre>`;
    case "quote": return `<blockquote>${toHtml(b.c)}</blockquote>`;
    case "table":
      return `<table><tbody>${b.rows.map((r) => `<tr>${r.cells.map((c) => {
        const tag = c.header ? "th" : "td";
        return `<${tag}>${inlineHtml(c.c) || "<br>"}</${tag}>`;
      }).join("")}</tr>`).join("")}</tbody></table>`;
    case "hr": return "<hr>";
  }
}

export function toHtml(blocks: Blk[]): string {
  return blocks.length ? blocks.map(htmlBlock).join("") : "<p><br></p>";
}

// ---- editor DOM → blocks ------------------------------------------------------------------------

/** What the walker needs from a DOM node (real DOM nodes fit; tests use plain objects). */
export interface DomLike {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<DomLike>;
  getAttribute?(name: string): string | null;
  style?: { fontWeight?: string; fontStyle?: string; textDecoration?: string; textDecorationLine?: string };
}

const ELEMENT = 1;
const TEXT = 3;
const BLOCK_TAGS = new Set([
  "P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI", "PRE", "BLOCKQUOTE", "TABLE", "THEAD", "TBODY", "TFOOT",
  "TR", "TD", "TH", "HR", "SECTION", "ARTICLE", "HEADER", "FOOTER", "MAIN", "ASIDE", "NAV", "FIGURE", "FIGCAPTION", "DL", "DT", "DD",
  "ADDRESS", "CENTER", "DETAILS", "SUMMARY", "BODY", "HTML",
]);
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "HEAD", "META", "LINK", "TITLE", "NOSCRIPT", "IFRAME", "OBJECT", "EMBED", "SVG", "CANVAS", "BUTTON", "INPUT", "SELECT", "TEXTAREA"]);

const tagOf = (n: DomLike) => n.nodeName.toUpperCase();
const kids = (n: DomLike) => Array.from(n.childNodes);
const isEl = (n: DomLike) => n.nodeType === ELEMENT;

function containsBlock(n: DomLike): boolean {
  return kids(n).some((k) => isEl(k) && (BLOCK_TAGS.has(tagOf(k)) || containsBlock(k)));
}

/** Whitespace at the edges of lines goes; empty text and edge line breaks too. */
function trimInl(ns: Inl[]): Inl[] {
  const out = ns.filter((n) => !(n.t === "text" && n.v === ""));
  out.forEach((n, k) => {
    if (n.t !== "text") return;
    if (k === 0 || out[k - 1].t === "br") n.v = n.v.replace(/^ +/, "");
    if (k === out.length - 1 || out[k + 1].t === "br") n.v = n.v.replace(/ +$/, "");
  });
  const r = out.filter((n) => !(n.t === "text" && n.v === ""));
  while (r[0]?.t === "br") r.shift();
  while (r[r.length - 1]?.t === "br") r.pop();
  return r;
}

function inline(n: DomLike, out: Inl[]): void {
  if (n.nodeType === TEXT) {
    pushText(out, (n.textContent ?? "").replace(/\u200b/g, "").replace(/\u00a0/g, " ").replace(/[\t\n\r ]+/g, " "));
    return;
  }
  if (!isEl(n)) return;
  const tag = tagOf(n);
  if (SKIP_TAGS.has(tag)) return;
  if (tag === "BR") { out.push({ t: "br" }); return; }
  if (tag === "IMG") { const alt = n.getAttribute?.("alt"); if (alt) pushText(out, alt); return; }
  if (tag === "CODE" || tag === "KBD" || tag === "TT" || tag === "SAMP") {
    const v = (n.textContent ?? "").replace(/\u200b/g, "").replace(/\u00a0/g, " ");
    if (v) out.push({ t: "code", v });
    return;
  }
  const inner: Inl[] = [];
  for (const k of kids(n)) inline(k, inner);
  if (tag === "A") {
    const href = (n.getAttribute?.("href") ?? "").trim();
    if (SAFE_HREF.test(href) && inner.length) out.push({ t: "link", href, c: inner });
    else pushAll(out, inner);
    return;
  }
  const wraps: ("b" | "i" | "s")[] = [];
  const fw = n.style?.fontWeight ?? "";
  const deco = `${n.style?.textDecoration ?? ""} ${n.style?.textDecorationLine ?? ""}`;
  if ((tag === "B" || tag === "STRONG") && !/^(normal|[1-5]00)$/.test(fw)) wraps.push("b");
  if (tag === "SPAN" && (fw === "bold" || Number(fw) >= 600)) wraps.push("b");
  if (tag === "EM" || tag === "I" || tag === "CITE" || tag === "VAR" || (tag === "SPAN" && n.style?.fontStyle === "italic")) wraps.push("i");
  if (tag === "S" || tag === "STRIKE" || tag === "DEL" || (tag === "SPAN" && /line-through/.test(deco))) wraps.push("s");
  let c = inner;
  for (const w of wraps) if (c.length) c = [{ t: w, c }];
  pushAll(out, c);
}

/** Inline content of an element; nested blocks (a <p> in a cell or list item) become line breaks. */
function inlinesOf(n: DomLike): Inl[] {
  const out: Inl[] = [];
  for (const k of kids(n)) {
    if (isEl(k) && (BLOCK_TAGS.has(tagOf(k)) || containsBlock(k))) {
      const tag = tagOf(k);
      if (tag === "UL" || tag === "OL") continue; // the caller nests lists
      const inner = inlinesOf(k);
      if (inner.length) {
        if (out.length && out[out.length - 1].t !== "br") out.push({ t: "br" });
        pushAll(out, inner);
      }
    } else inline(k, out);
  }
  return trimInl(out);
}

function listOf(n: DomLike): ListBlock {
  const list: ListBlock = { t: tagOf(n) === "OL" ? "ol" : "ul", items: [] };
  for (const k of kids(n)) {
    if (!isEl(k)) {
      const v = (k.textContent ?? "").trim();
      if (v) list.items.push({ c: [{ t: "text", v }], sub: [] });
      continue;
    }
    const tag = tagOf(k);
    if (tag === "LI") {
      const sub = kids(k).filter((c) => isEl(c) && (tagOf(c) === "UL" || tagOf(c) === "OL")).map(listOf).filter((s) => s.items.length);
      list.items.push({ c: inlinesOf(k), sub });
    } else if (tag === "UL" || tag === "OL") {
      // Browsers indent by putting a list straight into a list: it belongs to the item before.
      const s = listOf(k);
      if (!s.items.length) continue;
      const last = list.items[list.items.length - 1];
      if (last) last.sub.push(s); else list.items.push({ c: [], sub: [s] });
    } else {
      const c = inlinesOf(k);
      if (c.length) list.items.push({ c, sub: [] });
    }
  }
  return list;
}

function tableOf(n: DomLike): Blk[] {
  const rows: { cells: TableCell[] }[] = [];
  const visit = (x: DomLike) => {
    for (const k of kids(x)) {
      if (!isEl(k)) continue;
      const tag = tagOf(k);
      if (tag === "TR") {
        const cells = kids(k).filter((c) => isEl(c) && (tagOf(c) === "TD" || tagOf(c) === "TH"))
          .map((c) => ({ header: tagOf(c) === "TH", c: inlinesOf(c) }));
        if (cells.length) rows.push({ cells });
      } else if (tag === "THEAD" || tag === "TBODY" || tag === "TFOOT") visit(k);
    }
  };
  visit(n);
  return rows.length ? [{ t: "table", rows }] : [];
}

function blockOf(n: DomLike): Blk[] {
  const tag = tagOf(n);
  if (/^H[1-6]$/.test(tag)) {
    const c = inlinesOf(n);
    return c.length ? [{ t: "h", level: Number(tag[1]), c }] : [];
  }
  if (tag === "UL" || tag === "OL") { const l = listOf(n); return l.items.length ? [l] : []; }
  if (tag === "PRE") {
    const lang = n.getAttribute?.("data-lang") || /language-([\w+#.-]+)/.exec(n.getAttribute?.("class") ?? "")?.[1];
    const v = (n.textContent ?? "").replace(/\u200b/g, "").replace(/\u00a0/g, " ").replace(/\n$/, "");
    return [{ t: "pre", ...(lang ? { lang } : {}), v }];
  }
  if (tag === "BLOCKQUOTE") { const c = domToBlocks(n); return c.length ? [{ t: "quote", c }] : []; }
  if (tag === "TABLE") return tableOf(n);
  if (tag === "HR") return [{ t: "hr" }];
  return domToBlocks(n); // p, div, sections, and inline wrappers that hold blocks
}

export function domToBlocks(root: DomLike): Blk[] {
  const out: Blk[] = [];
  let para: Inl[] = [];
  const flush = () => { const c = trimInl(para); para = []; if (c.length) out.push({ t: "p", c }); };
  for (const n of kids(root)) {
    if (isEl(n)) {
      const tag = tagOf(n);
      if (SKIP_TAGS.has(tag)) continue;
      if (BLOCK_TAGS.has(tag) || containsBlock(n)) { flush(); out.push(...blockOf(n)); continue; }
    }
    inline(n, para);
  }
  flush();
  return out;
}

// ---- shortcuts ----------------------------------------------------------------------------------

export const jiraToMarkdown = (jira: string) => toMd(parseJira(jira));
export const markdownToJira = (md: string) => toJira(parseMd(md));
