const { contextBridge, ipcRenderer } = require("electron");

// The dashboard reads numbers and manages the provider list; it never sees a key.
contextBridge.exposeInMainWorld("dash", {
  get: (days) => ipcRenderer.invoke("dash:get", days),
  providers: (ids, off) => ipcRenderer.invoke("dash:providers", ids, off),
  action: (name, arg) => ipcRenderer.invoke("dash:action", name, arg),
  chats: () => ipcRenderer.invoke("dash:chats"),
  chat: (op, id) => ipcRenderer.invoke("dash:chat", op, id),
  storage: () => ipcRenderer.invoke("dash:storage"),
  onTab: (fn) => ipcRenderer.on("dash-tab", (_e, tab) => fn(tab)),
});
