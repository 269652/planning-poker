// Pure helpers of the desktop app (no Electron here, so they can be tested).

/** The Jira address as typed (or pasted from the address bar) → the base URL. HTTPS only. */
export function normalizeJiraUrl(input) {
  let text = String(input ?? "").trim();
  if (!text) throw new Error("Please enter the address of your Jira.");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try { url = new URL(text); } catch { throw new Error("That is not a valid address."); }
  if (url.protocol !== "https:") throw new Error("The Jira address must start with https:// (your token is sent there).");
  if (url.username || url.password) throw new Error("The address must not contain a user name or password.");
  // Drop page paths copied from the browser, keep a context path such as /jira.
  const path = url.pathname.replace(/\/(secure|browse|projects|issues|plugins|login\.jsp)(\/.*)?$/i, "").replace(/\/+$/, "");
  return url.origin + path;
}

/** Where Jira Server / Data Center lists your personal access tokens. */
export const tokenPageUrl = (jiraUrl) =>
  `${normalizeJiraUrl(jiraUrl)}/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens`;
