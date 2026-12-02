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

    const readVisual = () => (area.current ? domToBlocks(area.current as unknown as DomLike) : doc.current);
    useImperativeHandle(ref, () => ({ blocks: () => (mode === "visual" ? readVisual() : parseMd(md)) }), [mode, md]);

    // The editable area is filled by hand (React doesn't manage its content), once per switch to it.
    useEffect(() => {
      if (mode !== "visual" || !area.current) return;
      area.current.innerHTML = toHtml(doc.current);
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
    };
    const block = (tag: string) => exec("formatBlock", `<${tag}>`);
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
    const Btn = ({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) => (
      <button type="button" className="rte-btn" title={title} aria-label={title} onMouseDown={keep} onClick={onClick} disabled={mode !== "visual"}>{children}</button>
    );

    return (
      <div className="rte">
        <div className="rte-toolbar" role="toolbar" aria-label={`${label} formatting`}>
          <Btn title="Heading" onClick={() => block("h2")}>H2</Btn>
          <Btn title="Subheading" onClick={() => block("h3")}>H3</Btn>
          <Btn title="Normal text" onClick={() => block("p")}>¶</Btn>
          <span className="rte-sep" />
          <Btn title="Bold (Ctrl+B)" onClick={() => exec("bold")}><b>B</b></Btn>
          <Btn title="Italic (Ctrl+I)" onClick={() => exec("italic")}><i>I</i></Btn>
          <Btn title="Strikethrough" onClick={() => exec("strikeThrough")}><s>S</s></Btn>
          <Btn title="Inline code" onClick={inlineCode}>{"</>"}</Btn>
          <Btn title="Link (Ctrl+K)" onClick={link}>🔗</Btn>
          <span className="rte-sep" />
          <Btn title="Bullet list" onClick={() => exec("insertUnorderedList")}>•</Btn>
          <Btn title="Numbered list" onClick={() => exec("insertOrderedList")}>1.</Btn>
          <Btn title="Indent list item (Tab)" onClick={() => exec("indent")}>⇥</Btn>
          <Btn title="Outdent list item (Shift+Tab)" onClick={() => exec("outdent")}>⇤</Btn>
          <Btn title="Quote" onClick={() => block("blockquote")}>❝</Btn>
          <Btn title="Code block" onClick={() => block("pre")}>{"{ }"}</Btn>
          <span className="grow" />
          <div className="rte-modes" role="tablist" aria-label="Editor view">
            <button type="button" role="tab" aria-selected={mode === "visual"} className={mode === "visual" ? "on" : ""} onClick={() => switchTo("visual")}>Visual</button>
            <button type="button" role="tab" aria-selected={mode === "markdown"} className={mode === "markdown" ? "on" : ""} onClick={() => switchTo("markdown")}>Markdown</button>
          </div>
        </div>
        {mode === "visual" ? (
          <div
            ref={area} className="rte-area md" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={label}
            onInput={() => onDirty?.()} onPaste={onPaste} onKeyDown={onKeyDown}
            onFocus={() => { try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch { /* older browsers */ } }}
          />
        ) : (
          <textarea
            className="rte-source" value={md} spellCheck={false} aria-label={`${label} (Markdown)`}
            onChange={(e) => { setMd(e.target.value); onDirty?.(); }}
          />
        )}
      </div>
    );
  },
);

export default RichEditor;
