const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("helper", {
  state: () => ipcRenderer.invoke("state"),
  onState: (fn) => ipcRenderer.on("state", (_e, s) => fn(s)),
  connect: (jiraUrl, token) => ipcRenderer.invoke("connect", { jiraUrl, token }),
  oneClick: (jiraUrl) => ipcRenderer.invoke("oneClick", jiraUrl),
  disconnect: () => ipcRenderer.invoke("disconnect"),
  openTokenPage: (jiraUrl) => ipcRenderer.invoke("openTokenPage", jiraUrl),
  openSite: () => ipcRenderer.invoke("openSite"),
  copySite: () => ipcRenderer.invoke("copySite"),
});
