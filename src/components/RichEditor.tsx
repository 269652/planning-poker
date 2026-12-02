"use client";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  type Blk, type DomLike, SAFE_HREF, domToBlocks, inlineHtml, looksLikeMarkdown, parseMd, toHtml, toMd,
} from "@/ui/richText";

export interface RichEditorHandle {
  /** The document as it is now (from whichever view is open). */
  blocks(): Blk[];
}

type Mode = "visual" | "markdown";

/** Line icons (24x24, stroke = currentColor), so the toolbar follows the theme. */
const ICONS: Record<string, React.ReactNode> = {
  h2: <text x="12" y="17" textAnchor="middle" fontSize="12" fontWeight="700" fill="currentColor" stroke="none">H2</text>,
  h3: <text x="12" y="17" textAnchor="middle" fontSize="12" fontWeight="700" fill="currentColor" stroke="none">H3</text>,
  p: <path d="M13 4v16M17 4v16M19 4H9.5a4.5 4.5 0 0 0 0 9H13" />,
  bold: <path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" />,
  italic: <path d="M19 4h-9M14 20H5M15 4 9 20" />,
  strike: <path d="M16 4H9a3 3 0 0 0-2.83 4M14 12a4 4 0 0 1 0 8H6M4 12h16" />,
  code: <path d="m16 18 6-6-6-6M8 6l-6 6 6 6" />,
  link: <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />,
  ul: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  ol: <path d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1" />,
  indent: <path d="M3 8l4 4-4 4M21 12H11M21 6H11M21 18H11" />,
  outdent: <path d="M7 8l-4 4 4 4M21 12H11M21 6H11M21 18H11" />,
  quote: <path d="M7 7h4v4c0 3-1.5 5-4 6M15 7h4v4c0 3-1.5 5-4 6" />,
  pre: <path d="M4 4h16v16H4zM10 9l-2.5 3 2.5 3M14 9l2.5 3-2.5 3" />,
};
const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[name]}</svg>
);

/** Which formatting the cursor is in (lights up the matching buttons). */
type Active = Partial<Record<"bold" | "italic" | "strike" | "ul" | "ol" | "h2" | "h3" | "quote" | "pre", boolean>>;

/**
 * A small WYSIWYG editor (contentEditable) with a Markdown source view. Pasted Markdown and HTML
 * are converted into the editor's own formatting — never inserted as they are.
 */
const RichEditor = forwardRef<RichEditorHandle, { initial: Blk[]; onDirty?: () => void; label?: string }>(
  function RichEditor({ initial, onDirty, label = "Description" }, ref) {
    const [mode, setMode] = useState<Mode>("visual");
    const [md, setMd] = useState("");
    const area = useRef<HTMLDivElement>(null);
    const doc = useRef<Blk[]>(initial);
    const [active, setActive] = useState<Active>({});
    const [empty, setEmpty] = useState(initial.length === 0);
    const checkEmpty = () => {
      const el = area.current;
      if (el) setEmpty(!el.textContent?.trim() && !el.querySelector("hr,table,li"));
    };

    // Follow the cursor: light up the formatting it is in.
    useEffect(() => {
      if (mode !== "visual") return;
      const update = () => {
        const el = area.current;
        const sel = document.getSelection();
        if (!el || !sel || !sel.anchorNode || !el.contains(sel.anchorNode)) return;
        const q = (c: string) => { try { return document.queryCommandState(c); } catch { return false; } };
        let block = "";
        for (let n: Node | null = sel.anchorNode; n && n !== el; n = n.parentNode) {
          const tag = n.nodeName.toLowerCase();
          if (["h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre"].includes(tag)) { block = tag; break; }
        }
        setActive({
          bold: q("bold"), italic: q("italic"), strike: q("strikeThrough"),
          ul: q("insertUnorderedList"), ol: q("insertOrderedList"),
          h2: block === "h1" || block === "h2", h3: /^h[3-6]$/.test(block), quote: block === "blockquote", pre: block === "pre",
        });
      };
      document.addEventListener("selectionchange", update);
      return () => document.removeEventListener("selectionchange", update);
    }, [mode]);

    const readVisual = () => (area.current ? domToBlocks(area.current as unknown as DomLike) : doc.current);
    useImperativeHandle(ref, () => ({ blocks: () => (mode === "visual" ? readVisual() : parseMd(md)) }), [mode, md]);

    // The editable area is filled by hand (React doesn't manage its content), once per switch to it.
    useEffect(() => {
      if (mode !== "visual" || !area.current) return;
      area.current.innerHTML = toHtml(doc.current);
      checkEmpty();
    }, [mode]);

    const switchTo = (next: Mode) => {
      if (next === mode) return;
      if (next === "markdown") { doc.current = readVisual(); setMd(toMd(doc.current)); }
      else doc.current = parseMd(md);
      setMode(next);
    };

    const exec = (cmd: string, value?: string) => {
      area.current?.focus();
      document.execCommand(cmd, false, value);
      onDirty?.();
      checkEmpty();
      document.dispatchEvent(new Event("selectionchange"));
    };
    // Clicking the active block style again turns it back into normal text.
    const block = (tag: string, on?: boolean) => exec("formatBlock", `<${on ? "p" : tag}>`);
    const inlineCode = () => {
      const text = window.getSelection()?.toString() || "code";
      exec("insertHTML", `<code>${inlineHtml([{ t: "text", v: text }])}</code>&#8203;`);
    };
    const link = () => {
      const url = window.prompt("Link (https://…)", "https://");
      if (!url) return;
      if (!SAFE_HREF.test(url.trim())) { window.alert("Only http(s) and mailto links are possible."); return; }
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) exec("createLink", url.trim());
      else exec("insertHTML", inlineHtml([{ t: "link", href: url.trim(), c: [{ t: "text", v: url.trim() }] }]));
    };

    const onPaste = (e: React.ClipboardEvent) => {
      e.preventDefault();
      const html = e.clipboardData.getData("text/html");
      const text = e.clipboardData.getData("text/plain");
      let blocks: Blk[];
      if (text && (!html || looksLikeMarkdown(text))) blocks = parseMd(text);
      else if (html) blocks = domToBlocks(new DOMParser().parseFromString(html, "text/html").body as unknown as DomLike); // inert document
      else return;
      if (blocks.length === 0) return;
      // A single line goes in where the cursor is; more becomes blocks.
      const only = blocks.length === 1 && blocks[0].t === "p" ? blocks[0] : null;
      document.execCommand("insertHTML", false, only && only.t === "p" ? inlineHtml(only.c) : toHtml(blocks));
      onDirty?.();
      checkEmpty();
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); link(); }
      // Tab indents list items (and keeps focus in the editor).
      if (e.key === "Tab" && (document.queryCommandState("insertUnorderedList") || document.queryCommandState("insertOrderedList"))) {
        e.preventDefault();
        exec(e.shiftKey ? "outdent" : "indent");
      }
    };

    // Buttons keep the selection in the editor (mousedown would move the focus).
    const keep = (e: React.MouseEvent) => e.preventDefault();
    const Btn = ({ title, icon, on, onClick }: { title: string; icon: string; on?: boolean; onClick: () => void }) => (
      <button
        type="button" className={`rte-btn ${on ? "on" : ""}`} title={title} aria-label={title} aria-pressed={on ?? undefined}
        onMouseDown={keep} onClick={onClick} disabled={mode !== "visual"}
      ><Icon name={icon} /></button>
    );

    return (
      <div className="rte">
        <div className="rte-toolbar" role="toolbar" aria-label={`${label} formatting`}>
          <div className="rte-group">
            <Btn title="Heading" icon="h2" on={active.h2} onClick={() => block("h2", active.h2)} />
            <Btn title="Subheading" icon="h3" on={active.h3} onClick={() => block("h3", active.h3)} />
            <Btn title="Normal text" icon="p" onClick={() => block("p")} />
          </div>
          <div className="rte-group">
            <Btn title="Bold (Ctrl+B)" icon="bold" on={active.bold} onClick={() => exec("bold")} />
            <Btn title="Italic (Ctrl+I)" icon="italic" on={active.italic} onClick={() => exec("italic")} />
            <Btn title="Strikethrough" icon="strike" on={active.strike} onClick={() => exec("strikeThrough")} />
            <Btn title="Inline code" icon="code" onClick={inlineCode} />
            <Btn title="Link (Ctrl+K)" icon="link" onClick={link} />
          </div>
          <div className="rte-group">
            <Btn title="Bullet list" icon="ul" on={active.ul} onClick={() => exec("insertUnorderedList")} />
            <Btn title="Numbered list" icon="ol" on={active.ol} onClick={() => exec("insertOrderedList")} />
            <Btn title="Indent list item (Tab)" icon="indent" onClick={() => exec("indent")} />
            <Btn title="Outdent list item (Shift+Tab)" icon="outdent" onClick={() => exec("outdent")} />
          </div>
          <div className="rte-group">
            <Btn title="Quote" icon="quote" on={active.quote} onClick={() => block("blockquote", active.quote)} />
            <Btn title="Code block" icon="pre" on={active.pre} onClick={() => block("pre", active.pre)} />
          </div>
          <span className="grow" />
          <div className="rte-modes" role="tablist" aria-label="Editor view">
            <button type="button" role="tab" aria-selected={mode === "visual"} className={mode === "visual" ? "on" : ""} onClick={() => switchTo("visual")}>Visual</button>
            <button type="button" role="tab" aria-selected={mode === "markdown"} className={mode === "markdown" ? "on" : ""} onClick={() => switchTo("markdown")}>Markdown</button>
          </div>
        </div>
        {mode === "visual" ? (
          <div
            ref={area} className={`rte-area md ${empty ? "empty" : ""}`} data-placeholder="Describe the ticket…"
            contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={label}
            onInput={() => { onDirty?.(); checkEmpty(); }} onPaste={onPaste} onKeyDown={onKeyDown}
            onFocus={() => { try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch { /* older browsers */ } }}
          />
        ) : (
          <textarea
            className="rte-source" value={md} spellCheck={false} placeholder="Markdown: **bold**, _italic_, - lists, ## headings…" aria-label={`${label} (Markdown)`}
            onChange={(e) => { setMd(e.target.value); onDirty?.(); }}
          />
        )}
      </div>
    );
  },
);

export default RichEditor;
