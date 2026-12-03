// One-click setup: you sign in to Jira in a window of the app (SSO and 2FA work as in a browser), and
// the app then creates a personal access token with that session. The password is never read, and the
// session is kept in memory only (a partition without "persist:") and cleared afterwards.
import { BrowserWindow, session } from "electron";

const EXPIRES_IN_DAYS = 90;

/** Runs inside the Jira page: null while not signed in, otherwise the new token or why there is none. */
const createScript = (base, name) => `(async () => {
  const base = ${JSON.stringify(base)};
  const me = await fetch(base + "/rest/api/2/myself", { headers: { accept: "application/json" } });
  if (!me.ok) return null;
  const r = await fetch(base + "/rest/pat/latest/tokens", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", "x-atlassian-token": "no-check" },
    body: JSON.stringify({ name: ${JSON.stringify(name)}, expirationDuration: ${EXPIRES_IN_DAYS} }),
  });
  if (!r.ok) return { status: r.status, detail: (await r.text()).slice(0, 300) };
  return { token: (await r.json()).rawToken };
})()`;

export async function createTokenByLogin(jiraUrl, parent) {
  const ses = session.fromPartition("jira-login");
  const login = new BrowserWindow({
    width: 960, height: 760, parent: parent ?? undefined, title: "Sign in to Jira", autoHideMenuBar: true,
    webPreferences: { session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  // Jira limits token names to 40 characters.
  const name = `Planning Poker ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      let busy = false;
      login.on("closed", () => reject(new Error("The sign-in window was closed before a token was created.")));
      timer = setInterval(async () => {
        if (busy || login.isDestroyed()) return;
        // Only ask on Jira's own pages, never on a single sign-on provider's.
        const at = login.webContents.getURL();
        if (!(at === jiraUrl || at.startsWith(`${jiraUrl}/`)) || login.webContents.isLoading()) return;
        busy = true;
        try {
          const r = await login.webContents.executeJavaScript(createScript(jiraUrl, name));
          if (r?.token) resolve(r.token);
          else if (r) {
            reject(new Error(r.status === 404
              ? "This Jira does not offer personal access tokens through its API. Create one by hand below."
              : `Jira did not create a token (answer ${r.status}: ${r.detail || "no details"}). Create one by hand below.`));
          }
        } catch { /* the page navigated away meanwhile: try again */ }
        busy = false;
      }, 1500);
      login.loadURL(`${jiraUrl}/login.jsp`).catch((e) => {
        if (!/ERR_ABORTED/.test(e.message)) reject(new Error(`Could not open ${jiraUrl}: ${e.message}`));
      });
    });
  } finally {
    clearInterval(timer);
    if (!login.isDestroyed()) login.destroy();
    await ses.clearStorageData();
  }
}
