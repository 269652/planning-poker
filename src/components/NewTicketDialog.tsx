"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_EDIT_DESCRIPTION_CHARS, MAX_SUMMARY_CHARS } from "@/core/protocol";
import { markdownToJira } from "@/ui/richText";
import { JiraDescription } from "./TicketCard";

/** Wraps the selection (or inserts a placeholder) and keeps the textarea selection on the wrapped text. */
function wrap(el: HTMLTextAreaElement, set: (v: string) => void, before: string, after = before, placeholder = "text") {
  const { selectionStart: a, selectionEnd: b, value } = el;
  const mid = a === b ? placeholder : value.slice(a, b);
  set(value.slice(0, a) + before + mid + after + value.slice(b));
  requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + before.length, a + before.length + mid.length); });
}

/** Prefixes every selected line (bullet list, numbered list, quote). */
function prefixLines(el: HTMLTextAreaElement, set: (v: string) => void, prefix: (i: number) => string) {
  const { selectionStart: a, selectionEnd: b, value } = el;
  const from = value.lastIndexOf("\n", a - 1) + 1;
  const nl = value.indexOf("\n", b);
  const to = nl === -1 ? value.length : nl;
  const lines = value.slice(from, to).split("\n").map((l, i) => prefix(i) + l);
  const text = lines.join("\n");
  set(value.slice(0, from) + text + value.slice(to));
  requestAnimationFrame(() => { el.focus(); el.setSelectionRange(from, from + text.length); });
}

/**
 * Host or PM: a roomier place to write a new ticket — title and a multiline Markdown description with a
 * live preview next to it (rendered exactly like the ticket card). Stored as Jira wiki markup.
 */
export default function NewTicketDialog({ initialTitle = "", onAdd, onClose }: {
  initialTitle?: string;
  onAdd: (title: string, description: string | undefined) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [md, setMd] = useState("");
  const [dirty, setDirty] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const titleEl = useRef<HTMLInputElement>(null);
  const jira = useMemo(() => markdownToJira(md), [md]);
  const tooLong = jira.length > MAX_EDIT_DESCRIPTION_CHARS;
  const canAdd = !!title.trim() && !tooLong;

  useEffect(() => { (initialTitle ? area.current : titleEl.current)?.focus(); }, [initialTitle]);

  const setText = (v: string) => { setMd(v); setDirty(true); };
  const close = () => { if (!dirty || window.confirm("Discard this ticket?")) onClose(); };
  const submit = () => { if (canAdd) onAdd(title.trim(), md.trim() ? jira : undefined); };

  const act = (f: (el: HTMLTextAreaElement) => void) => () => { if (area.current) f(area.current); };
  const tools: { label: string; title: string; run: () => void; cls?: string }[] = [
    { label: "B", title: "Bold (Ctrl+B)", cls: "b", run: act((el) => wrap(el, setText, "**")) },
    { label: "I", title: "Italic (Ctrl+I)", cls: "i", run: act((el) => wrap(el, setText, "_")) },
    { label: "</>", title: "Inline code", run: act((el) => wrap(el, setText, "`", "`", "code")) },
    { label: "Link", title: "Link (Ctrl+K)", run: act((el) => wrap(el, setText, "[", "](https://)", "text")) },
    { label: "H", title: "Heading", run: act((el) => prefixLines(el, setText, () => "## ")) },
    { label: "• List", title: "Bullet list", run: act((el) => prefixLines(el, setText, () => "- ")) },
    { label: "1. List", title: "Numbered list", run: act((el) => prefixLines(el, setText, (i) => `${i + 1}. `)) },
    { label: "❝", title: "Quote", run: act((el) => prefixLines(el, setText, () => "> ")) },
    { label: "Code block", title: "Code block", run: act((el) => wrap(el, setText, "```\n", "\n```", "code")) },
  ];

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === "b") { e.preventDefault(); tools[0].run(); }
    else if (mod && k === "i") { e.preventDefault(); tools[1].run(); }
    else if (mod && k === "k") { e.preventDefault(); tools[3].run(); }
    else if (e.key === "Enter" && !mod && !e.shiftKey) {
      // Enter at the end of a list item continues the list; on an empty item it ends it.
      const el = e.currentTarget;
      if (el.selectionStart !== el.selectionEnd) return;
      const pos = el.selectionStart;
      const start = el.value.lastIndexOf("\n", pos - 1) + 1;
      const line = el.value.slice(start, pos);
      const m = /^(\s*)(?:([-*])|(\d+)\.)\s(.*)$/.exec(line);
      if (!m || el.value.slice(pos, pos + 1) !== "" && el.value[pos] !== "\n") return;
      e.preventDefault();
      if (!m[4]) { setText(el.value.slice(0, start) + el.value.slice(pos)); requestAnimationFrame(() => el.setSelectionRange(start, start)); return; }
      const next = `\n${m[1]}${m[2] ?? `${Number(m[3]) + 1}.`} `;
      setText(el.value.slice(0, pos) + next + el.value.slice(pos));
      requestAnimationFrame(() => el.setSelectionRange(pos + next.length, pos + next.length));
    }
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div
        className="modal panel new-ticket" role="dialog" aria-modal="true" aria-label="New ticket" onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.stopPropagation(); close(); }
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); submit(); }
        }}
      >
        <div className="ticket-head"><h2>New ticket</h2></div>
        <label className="small muted">Title
          <input ref={titleEl} className="ticket-edit-title" value={title} maxLength={MAX_SUMMARY_CHARS}
            onChange={(e) => { setTitle(e.target.value); setDirty(true); }} placeholder="What needs to be estimated?" />
        </label>
        <div className="nt-toolbar" role="toolbar" aria-label="Formatting">
          {tools.map((t) => (
            <button key={t.label} type="button" className={`rte-btn nt-btn ${t.cls ?? ""}`} title={t.title} onMouseDown={(e) => e.preventDefault()} onClick={t.run}>{t.label}</button>
          ))}
        </div>
        <div className="nt-panes">
          <label className="nt-pane">
            <span className="small muted">Description · Markdown</span>
            <textarea ref={area} className="nt-source" value={md} spellCheck={false} onKeyDown={onKeyDown}
              onChange={(e) => setText(e.target.value)} placeholder={"Describe it — **bold**, _italic_, `code`, - lists, ## headings…"} />
          </label>
          <div className="nt-pane">
            <span className="small muted">Preview</span>
            <div className="nt-preview">
              {md.trim() ? <JiraDescription text={jira} /> : <p className="muted small">The formatted description appears here as you type.</p>}
            </div>
          </div>
        </div>
        {tooLong && <p className="error small">The description is too long ({jira.length} of {MAX_EDIT_DESCRIPTION_CHARS} characters).</p>}
        <div className="row end">
          <span className="grow muted small">Ctrl+Enter adds the ticket.</span>
          <button type="button" onClick={close}>Cancel</button>
          <button type="button" className="primary" disabled={!canAdd} onClick={submit}>Add ticket</button>
        </div>
      </div>
    </div>
  );
}
