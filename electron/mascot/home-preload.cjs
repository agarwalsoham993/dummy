const { contextBridge, ipcRenderer } = require("electron");

// The home panel can read the app's state, flip two switches and press four buttons. Nothing else.
contextBridge.exposeInMainWorld("home", {
  get: () => ipcRenderer.invoke("home:get"),
  power: (on) => ipcRenderer.invoke("home:power", on),
  autostart: (on) => ipcRenderer.invoke("home:autostart", on),
  go: (what) => ipcRenderer.invoke("home:go", what), // "chat" | "settings" | "quit"
  onState: (fn) => ipcRenderer.on("home:state", (_e, s) => fn(s)),
});
