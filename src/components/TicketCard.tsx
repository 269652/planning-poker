"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_EDIT_DESCRIPTION_CHARS, MAX_SUMMARY_CHARS } from "@/core/protocol";
import type { TicketView } from "@/core/room";
import { formatEstimate, trendLabel } from "@/ui/format";
import { parseInline, parseJiraMarkup, type Block } from "@/ui/jiraMarkup";
import { parseJira, toJira } from "@/ui/richText";
import RichEditor, { type RichEditorHandle } from "./RichEditor";

function InlineText({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((n, i) => {
        switch (n.kind) {
          case "strong": return <strong key={i}>{n.text}</strong>;
          case "em": return <em key={i}>{n.text}</em>;
          case "code": return <code key={i}>{n.text}</code>;
          case "link": return <a key={i} href={n.href} target="_blank" rel="noreferrer noopener">{n.text}</a>;
          default: return <span key={i}>{n.text}</span>;
        }
      })}
    </>
  );
}

function BlockView({ b }: { b: Block }) {
  switch (b.kind) {
    case "heading": return <h4 className={`md-h md-h${Math.min(b.level, 4)}`}><InlineText text={b.text} /></h4>;
    case "paragraph": return <p>{b.text.split("\n").map((l, i) => <span key={i}>{i > 0 && <br />}<InlineText text={l} /></span>)}</p>;
    case "list": {
      const items = b.items.map((it, i) => <li key={i}><InlineText text={it} /></li>);
      return b.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
    }
    case "code": return <pre><code>{b.text}</code></pre>;
    case "quote": return <blockquote><InlineText text={b.text} /></blockquote>;
    case "table":
      return (
        <div className="md-table">
          <table>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>{r.cells.map((c, j) => (r.header ? <th key={j}><InlineText text={c} /></th> : <td key={j}><InlineText text={c} /></td>))}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/** A Jira description rendered like on the ticket card (used by expanded rows in the import list). */
export function JiraDescription({ text }: { text: string }) {
  const blocks = useMemo(() => parseJiraMarkup(text), [text]);
  if (!text.trim()) return <p className="muted small">No description.</p>;
  return <div className="md">{blocks.map((b, i) => <BlockView key={i} b={b} />)}</div>;
}

const TYPE_TONE: Record<string, string> = { bug: "bug", story: "story", task: "task", "sub-task": "task", subtask: "task", epic: "epic", spike: "spike" };

type Edit = { ticketId: string; key: string | null; source: TicketView["source"]; title: string; original: { title: string; description: string } };

/**
 * Host or PM: edits a ticket's title and description (WYSIWYG or Markdown; saved as Jira wiki
 * markup). Bound to the ticket it was opened on, even if the table moves on meanwhile.
 */
function TicketEditor({ edit, current, onSave, onClose }: {
  edit: Edit; current: boolean;
  onSave: (ticketId: string, fields: { title?: string; description?: string }) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(edit.title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const editor = useRef<RichEditorHandle>(null);
  const initial = useMemo(() => parseJira(edit.original.description), [edit.original.description]);
  const toJiraTicket = edit.source === "jira" && !!edit.key;

  const save = async () => {
    const fields: { title?: string; description?: string } = {};
    const t = title.trim();
    if (!t) { setError("The title must not be empty."); return; }
    if (t !== edit.original.title) fields.title = t;
    // Only a description that really changed is sent (Jira's own formatting stays untouched otherwise).
    const description = toJira(editor.current?.blocks() ?? initial);
    if (description !== toJira(initial)) fields.description = description;
    if (description.length > MAX_EDIT_DESCRIPTION_CHARS) { setError(`The description is too long (${description.length} of ${MAX_EDIT_DESCRIPTION_CHARS} characters).`); return; }
    if (!fields.title && fields.description === undefined) { onClose(); return; }
    setSaving(true); setError(null);
    try {
      await onSave(edit.ticketId, fields);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => { if (!dirty || window.confirm("Discard your changes?")) onClose(); };

  return (
    <div className="ticket-edit" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); void save(); } }}>
      {!current && <p className="wb failed small">You are editing {edit.key ?? "a ticket"}, which is no longer on the table.</p>}
      <label className="small muted">Title
        <input className="ticket-edit-title" value={title} maxLength={MAX_SUMMARY_CHARS} onChange={(e) => { setTitle(e.target.value); setDirty(true); }} />
      </label>
      <RichEditor ref={editor} initial={initial} onDirty={() => setDirty(true)} />
      {error && <p className="error small">{error}</p>}
      <div className="row end">
        <span className="grow muted small">{toJiraTicket ? `Saved to ${edit.key} in Jira (as Jira wiki markup).` : "Saved in this session."} Ctrl+Enter saves.</span>
        <button type="button" onClick={cancel} disabled={saving}>Cancel</button>
        <button type="button" className="primary" onClick={() => void save()} disabled={saving}>
          {saving ? "Saving…" : toJiraTicket ? "Save to Jira" : "Save"}
        </button>
      </div>
    </div>
  );
}

/** The ticket under estimation, styled like a Jira issue so the whole team reads the same thing. */
export default function TicketCard({ ticket, roundNumber, onEdit }: {
  ticket: TicketView; roundNumber: number;
  /** Host or PM: saves the title/description. */
  onEdit?: (ticketId: string, fields: { title?: string; description?: string }) => Promise<void>;
}) {
  const [editing, setEditing] = useState<Edit | null>(null);
  const blocks = useMemo(() => parseJiraMarkup(ticket.description ?? ""), [ticket.description]);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const trend = trendLabel(ticket.convergence.trend);
  const type = ticket.issueType ?? (ticket.source === "manual" ? "Manual" : "Issue");
  const tone = TYPE_TONE[type.toLowerCase()] ?? "other";

  useEffect(() => { setExpanded(false); }, [ticket.id]);
  useEffect(() => {
    const el = body.current;
    if (el) setOverflows(el.scrollHeight > el.clientHeight + 4);
  }, [blocks, expanded]);

  return (
    <article className="panel issue" aria-label={`Current ticket ${ticket.key ?? ticket.title}`}>
      <div className="issue-meta">
        <span className={`issue-type ${tone}`} title={type}>{type}</span>
        {ticket.key && (ticket.url
          ? <a className="issue-key" href={ticket.url} target="_blank" rel="noreferrer noopener" title="Open in Jira">{ticket.key} ↗</a>
          : <span className="issue-key">{ticket.key}</span>)}
        {ticket.jiraStatus && <span className="issue-status">{ticket.jiraStatus}</span>}
        <span className="grow" />
        <span className={`chip ${trend.tone}`}>{trend.text}</span>
        <span className="chip">Round {roundNumber}</span>
        {onEdit && !editing && (
          <button
            type="button" className="small edit-btn" title={ticket.source === "jira" ? "Edit the title and description (saved to Jira)" : "Edit the title and description"}
            onClick={() => setEditing({
              ticketId: ticket.id, key: ticket.key ?? null, source: ticket.source, title: ticket.title,
              original: { title: ticket.title, description: ticket.description ?? "" },
            })}
          >✎ Edit</button>
        )}
      </div>
      {editing && onEdit ? (
        <TicketEditor edit={editing} current={editing.ticketId === ticket.id} onSave={onEdit} onClose={() => setEditing(null)} />
      ) : (
      <>
      <h2 className="issue-title">{ticket.title}</h2>
      <div className="issue-facts small">
        <span>Story points in Jira: <b>{ticket.currentEstimate ?? "none"}</b></span>
        {ticket.status === "estimated" && <span>Estimated here: <b className="good">{formatEstimate(ticket.estimate, ticket.scale)}</b></span>}
      </div>
      {blocks.length > 0 ? (
        <>
          <div ref={body} className={`issue-body md ${expanded ? "expanded" : ""}`}>
            {blocks.map((b, i) => <BlockView key={i} b={b} />)}
          </div>
          {(overflows || expanded) && (
            <button className="link small" onClick={() => setExpanded((e) => !e)}>{expanded ? "Show less" : "Show full description"}</button>
          )}
        </>
      ) : (
        <p className="muted small">No description.</p>
      )}
      </>
      )}
    </article>
  );
}
