/** Matches a plain issue key such as PROJ-123. */
const KEY = /^[A-Z][A-Z0-9_]*-\d+$/i;

/**
 * The issue key in a pasted Jira address or bare key, or null when the text is neither. Understands
 * `…/browse/PROJ-123`, board and backlog links (`?selectedIssue=PROJ-123`), `?issueKey=` / `?issue=`
 * and `/issues/PROJ-123`; a single line of text only.
 */
export function issueKeyFromJiraInput(text: string): string | null {
  const s = text.trim();
  if (!s || /\s/.test(s)) return null;
  if (KEY.test(s)) return s.toUpperCase();
  let url: URL;
  try { url = new URL(s); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  for (const name of ["selectedIssue", "issueKey", "issue", "key"]) {
    const v = url.searchParams.get(name);
    if (v && KEY.test(v)) return v.toUpperCase();
  }
  const m = /\/(?:browse|issues?)\/([A-Z][A-Z0-9_]*-\d+)(?:[/?#]|$)/i.exec(url.pathname);
  return m ? m[1].toUpperCase() : null;
}
