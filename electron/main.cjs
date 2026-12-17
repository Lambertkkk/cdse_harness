/* Electron main process: serve the built frontend and proxy the local Python backend. */
const { app, BrowserWindow, shell, dialog, screen, ipcMain } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");

const REPO = path.resolve(__dirname, "..");
const PORT = Number(process.env.CDSESEHARNESS_PORT || 8777);
// 窗口/任务栏图标（build/icon.ico 由 scripts/make-icon.mjs 生成）
const ICON = path.join(REPO, "build", process.platform === "win32" ? "icon.ico" : "icon.png");

let backend = null;
let win = null;

function startBackend() {
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "",
    PYTHONPATH: [path.join(REPO, "backend"), process.env.PYTHONPATH || ""].filter(Boolean).join(";"),
    PYTHONIOENCODING: "utf-8",
  };
  backend = spawn("python", ["-m", "cdse_harness.server", String(PORT), "--host", "127.0.0.1"], {
    cwd: REPO,
    env,
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
  });
  if (backend.stderr) backend.stderr.on("data", (d) => process.stderr.write("[backend] " + d));
  backend.on("exit", (code) => { if (code !== 0 && code !== null) console.error("backend exited", code); });
}

async function healthOk() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/health`);
    return r.ok;
  } catch (_) {
    return false;
  }
}

async function waitHealth(retries = 80) {
  for (let i = 0; i < retries; i++) {
    if (await healthOk()) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function createWindow() {
  // Reuse a backend that is already listening (e.g. started separately). If none answers, start ours.
  let ok = await healthOk();
  if (!ok) {
    startBackend();
    ok = await waitHealth();
  }
  // workAreaSize 已经是 DIP，与 BrowserWindow 的 width/height 同单位；
  // 再除以 scaleFactor 会把窗口算得过小（高 DPI 下右栏被挤出可视区）。
  // 这里按 DIP 直接算，并显式定位，避免默认居中落到错误的坐标系。
  const disp = screen.getPrimaryDisplay();
  const area = { width: Math.round(disp.workAreaSize.width), height: Math.round(disp.workAreaSize.height) };
  const width = Math.min(1440, Math.max(1024, area.width - 24));
  const height = Math.min(960, Math.max(640, area.height - 48));
  const x = Math.max(0, Math.round((area.width - width) / 2));
  const y = Math.max(0, Math.round((area.height - height) / 2));
  // 无边框 + 自绘标题栏：系统深色标题栏与纯白界面割裂，且与顶栏重复占高度。
  // 拖拽/双击最大化交给 CSS 的 -webkit-app-region: drag，窗口按钮走 IPC。
  win = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: 960,
    minHeight: 620,
    title: "CdSe Research Harness · 量子点研究工台",
    icon: require("node:fs").existsSync(ICON) ? ICON : undefined,
    backgroundColor: "#ffffff",
    autoHideMenuBar: true,
    show: false,
    frame: false,
    titleBarStyle: "hidden",
    trafficLightPosition: { x: 14, y: 16 },
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // 自绘标题栏的窗口状态需要能推回渲染进程（最大化按钮图标切换）
  const pushState = () => {
    if (win && !win.isDestroyed()) {
      win.webContents.send("win:state", { maximized: win.isMaximized(), focused: win.isFocused() });
    }
  };
  win.on("maximize", pushState);
  win.on("unmaximize", pushState);
  win.on("focus", pushState);
  win.on("blur", pushState);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http")) shell.openExternal(url);
    return { action: "deny" };
  });
  // 自绘标题栏按钮
  ipcMain.on("win:minimize", () => win && win.minimize());
  ipcMain.on("win:toggle-maximize", () => {
    if (!win) return;
    win.isMaximized() ? win.unmaximize() : win.maximize();
  });
  ipcMain.on("win:close", () => win && win.close());
  // 兜底显示：show:false + 只监听 ready-to-show 时，若该事件已在上面的
  // loadURL 期间触发（监听注册晚了）或根本不触发，窗口会一直隐藏——
  // 用户看到的就是「程序跑了但没有界面」。这里加三重保险。
  let shown = false;
  const ensureShow = () => {
    if (shown || !win || win.isDestroyed()) return;
    shown = true;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };
  win.once("ready-to-show", ensureShow);
  win.webContents.once("did-finish-load", ensureShow);
  win.webContents.once("did-fail-load", ensureShow);
  setTimeout(ensureShow, 4000);
  if (ok) {
    await win.loadURL(`http://127.0.0.1:${PORT}/`);
  } else {
    dialog.showErrorBox("CdSe Research Harness 后端未启动",
      "本地 Python 服务未在 40 秒内就绪。请在仓库根目录确认已安装依赖（pip install rdkit scipy scikit-learn numpy openpyxl pypdf）且 python 在 PATH 中。");
    await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(
      "<body style='background:#f6f4ef;color:#1b211f;font-family:Segoe UI,sans-serif;padding:40px'>" +
      "<h2>后端未启动</h2><p>请确认 python 可用并运行过 <code>pip install -r requirements.txt</code>。</p></body>"));
  }
  ensureShow();
  win.on("closed", () => { win = null; });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(createWindow).catch((err) => {
    dialog.showErrorBox("CdSe Research Harness 启动失败", String((err && err.stack) || err));
    app.quit();
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
  app.on("before-quit", () => { if (backend) { try { backend.kill(); } catch (_) {} } });
}
