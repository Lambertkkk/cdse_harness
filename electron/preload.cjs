const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cdse", {
  platform: process.platform,
  // 自绘标题栏的窗口控制
  minimize: () => ipcRenderer.send("win:minimize"),
  toggleMaximize: () => ipcRenderer.send("win:toggle-maximize"),
  close: () => ipcRenderer.send("win:close"),
  onState: (cb) => {
    const handler = (_e, state) => cb(state);
    ipcRenderer.on("win:state", handler);
    return () => ipcRenderer.removeListener("win:state", handler);
  },
});
