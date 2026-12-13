const { contextBridge, ipcRenderer } = require("electron");

// The setup page can read settings and save them; a key goes in and is never read back.
contextBridge.exposeInMainWorld("setup", {
  get: () => ipcRenderer.invoke("setup:get"),
  browse: () => ipcRenderer.invoke("setup:browse"),
  save: (settings, secret) => ipcRenderer.invoke("setup:save", settings, secret),
  calibrate: (names) => ipcRenderer.invoke("setup:calibrate", names),
  test: () => ipcRenderer.invoke("setup:test"),
  action: (name) => ipcRenderer.invoke("setup:action", name),
  providerKey: (id, value) => ipcRenderer.invoke("setup:provider-key", id, value),
  dashboard: () => ipcRenderer.invoke("setup:dashboard"),
  // named Gemini keys: ops "add" (name, key), "rename" (id, name), "update" (id, key), "remove" (id), "models" (id)
  grants: (op, key) => ipcRenderer.invoke("setup:grants", op, key),
  keys: (op, a, b) => ipcRenderer.invoke("setup:keys", op, a, b),
});
