// Planning Poker Jira helper as a desktop app: asks for the Jira address and a personal access
// token once, stores the token encrypted by the operating system, and runs the same local helper
// as `node jira-helper.mjs` — in the background, with a tray icon.
import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, safeStorage, shell, Tray } from "electron";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiraHelper, DEFAULT_ORIGINS } from "./jira-helper.mjs";
import { normalizeJiraUrl, tokenPageUrl } from "./config.mjs";
import { createTokenByLogin } from "./login.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 8787; // the website looks for the helper here
const SITE = DEFAULT_ORIGINS[0];

let win = null;
let tray = null;
let server = null;
let quitting = false;
let state = { running: false, user: null, jiraUrl: "", error: null };

const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; } };

function loadSettings() {
  const s = readJson(settingsFile());
  let token = null;
  if (s.token) { try { token = safeStorage.decryptString(Buffer.from(s.token, "base64")); } catch { /* another user or machine */ } }
  return { jiraUrl: s.jiraUrl ?? readJson(path.join(here, "defaults.json")).jiraUrl ?? "", token };
}

function saveSettings(jiraUrl, token) {
  if (!safeStorage.isEncryptionAvailable()) return false; // never write the token in plain text
  writeFileSync(settingsFile(), JSON.stringify({ jiraUrl, token: safeStorage.encryptString(token).toString("base64") }), { mode: 0o600 });
  return true;
}

function setState(next) {
  state = { running: false, user: null, error: null, jiraUrl: state.jiraUrl, ...next };
  tray?.setToolTip(state.running ? `Jira helper: connected as ${state.user}` : "Jira helper: not connected");
  win?.webContents.send("state", state);
}

async function stopServer() {
  if (!server) return;
  const s = server;
  server = null;
  s.closeAllConnections();
  await new Promise((resolve) => s.close(() => resolve()));
}

/** Checks the token against Jira first; only a working one is served (and saved). */
async function connect(jiraUrl, token) {
  await stopServer();
  const next = createJiraHelper({ jira: { baseUrl: jiraUrl, token, auth: "bearer" }, origins: DEFAULT_ORIGINS });
  const s = await next.jiraStatus();
  if (!s.ok) {
    throw new Error(/answered (401|403|302)/.test(s.error)
      ? "Jira did not accept the token. Check that you copied it completely and that it has not expired."
      : s.error.replace(" — check the token in .env", ""));
  }
  await new Promise((resolve, reject) => {
    next.once("error", (e) => reject(new Error(e.code === "EADDRINUSE"
      ? `Port ${PORT} is already in use — is another Jira helper running? Close it and try again.`
      : e.message)));
    next.listen(PORT, "127.0.0.1", resolve);
  });
  server = next;
  setState({ running: true, user: s.user, jiraUrl });
}

function showWindow() {
  if (win) { win.show(); win.focus(); return; }
  win = new BrowserWindow({
    width: 560, height: 720, title: "Planning Poker Jira Helper", autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.once("ready-to-show", () => win.show());
  // Closing the window keeps the helper running in the tray.
  win.on("close", (e) => { if (!quitting && state.running) { e.preventDefault(); win.hide(); } });
  win.on("closed", () => { win = null; if (!state.running) app.quit(); });
  void win.loadFile(path.join(here, "index.html"));
}

/** A small blue dot (BGRA), so no image file is needed. */
function trayIcon() {
  const size = 32;
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (Math.hypot(x - 15.5, y - 15.5) <= 14) px.set([219, 91, 59, 255], (y * size + x) * 4);
  }
  return nativeImage.createFromBitmap(px, { width: size, height: size, scaleFactor: 2 });
}

ipcMain.handle("state", () => ({ ...state, jiraUrl: state.jiraUrl || loadSettings().jiraUrl }));
ipcMain.handle("connect", async (_e, input) => {
  try {
    const jiraUrl = normalizeJiraUrl(input?.jiraUrl);
    const token = String(input?.token ?? "").trim();
    if (!token) throw new Error("Please paste your personal access token.");
    await connect(jiraUrl, token);
    return { ok: true, saved: saveSettings(jiraUrl, token) };
  } catch (e) {
    setState({ error: e.message });
    return { ok: false, error: e.message };
  }
});
let signingIn = false;
ipcMain.handle("oneClick", async (_e, input) => {
  if (signingIn) return { ok: false, error: "The sign-in window is already open." };
  signingIn = true;
  try {
    const jiraUrl = normalizeJiraUrl(input);
    const token = await createTokenByLogin(jiraUrl, win);
    await connect(jiraUrl, token);
    return { ok: true, saved: saveSettings(jiraUrl, token) };
  } catch (e) {
    setState({ error: e.message });
    return { ok: false, error: e.message };
  } finally {
    signingIn = false;
  }
});
ipcMain.handle("disconnect", async () => {
  await stopServer();
  rmSync(settingsFile(), { force: true });
  setState({});
});
ipcMain.handle("openTokenPage", (_e, jiraUrl) => {
  try { void shell.openExternal(tokenPageUrl(jiraUrl)); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle("openSite", () => shell.openExternal(SITE));
ipcMain.handle("copySite", () => clipboard.writeText(SITE));

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", showWindow);
  app.on("before-quit", () => { quitting = true; });
  app.on("window-all-closed", () => { if (!state.running) app.quit(); });
  app.on("activate", showWindow);
  void app.whenReady().then(async () => {
    tray = new Tray(trayIcon());
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Open", click: showWindow },
      { label: "Open Planning Poker", click: () => void shell.openExternal(SITE) },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]));
    tray.on("click", showWindow);
    setState({});
    const saved = existsSync(settingsFile()) ? loadSettings() : null;
    if (saved?.token) {
      try { await connect(saved.jiraUrl, saved.token); } catch (e) { setState({ error: e.message, jiraUrl: saved.jiraUrl }); }
    }
    showWindow();
  });
}
