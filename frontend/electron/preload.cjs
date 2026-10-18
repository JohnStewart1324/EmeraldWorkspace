const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("portfolioDesktop", {
  platform: process.platform,
  selectCsvDirectory: () => ipcRenderer.invoke("csv:select-directory")
});
