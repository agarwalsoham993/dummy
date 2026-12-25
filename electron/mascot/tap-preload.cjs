const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("tap", {
  pcm: (buf) => ipcRenderer.send("companion:pcm", buf),
  ready: (rate) => ipcRenderer.send("companion:pcm-ready", rate),
  failed: (why) => ipcRenderer.send("companion:pcm-failed", why),
});
