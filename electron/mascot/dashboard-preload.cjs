const { contextBridge, ipcRenderer } = require("electron");

// The dashboard reads numbers and manages the provider list; it never sees a key.
contextBridge.exposeInMainWorld("dash", {
  get: (days) => ipcRenderer.invoke("dash:get", days),
  providers: (ids, off) => ipcRenderer.invoke("dash:providers", ids, off),
  action: (name) => ipcRenderer.invoke("dash:action", name),
});
