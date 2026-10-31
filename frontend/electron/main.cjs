const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, shell } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");

const isDev = !app.isPackaged;
const THEME = {
  canvas: "#0c0a08"
};

nativeTheme.themeSource = "dark";
let backendProcess = null;

function startPackagedBackend() {
  if (isDev || backendProcess) return;
  const executable = path.join(
    process.resourcesPath,
    "backend",
    process.platform === "win32" ? "midas-backend.exe" : "midas-backend"
  );
  const dataDirectory = app.getPath("userData");
  const importDirectory = path.join(app.getPath("documents"), "Midas", "Imports");
  const databasePath = path.join(dataDirectory, "midas.sqlite3").replaceAll("\\", "/");
  backendProcess = spawn(executable, [], {
    windowsHide: true,
    env: {
      ...process.env,
      DATABASE_URL: `sqlite+pysqlite:///${databasePath}`,
      MIDAS_DATA_DIR: dataDirectory,
      MIDAS_IMPORT_DIR: importDirectory,
      API_HOST: "127.0.0.1",
      API_PORT: "8000",
      CORS_ORIGINS: "null,http://127.0.0.1:5173"
    }
  });
  backendProcess.on("exit", () => {
    backendProcess = null;
  });
}

async function waitForBackend() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch("http://127.0.0.1:8000/health");
      if (response.ok) return;
    } catch {
      // Backend is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The local backend did not start in time.");
}

function buildApplicationMenu() {
  const template = [
    {
      label: "File",
      submenu: [{ role: "quit" }]
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" }
      ]
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" }
      ]
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "close" }]
    }
  ];

  return Menu.buildFromTemplate(template);
}

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1040,
    minHeight: 720,
    backgroundColor: THEME.canvas,
    title: "Midas",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  Menu.setApplicationMenu(buildApplicationMenu());
  mainWindow.setAutoHideMenuBar(true);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  if (isDev) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL || "http://127.0.0.1:5173");
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}

ipcMain.handle("csv:select-directory", async () => {
  const result = await dialog.showOpenDialog({
    properties: ["openDirectory", "createDirectory"]
  });
  if (result.canceled || !result.filePaths.length) {
    return null;
  }
  return result.filePaths[0];
});

app.whenReady().then(async () => {
  startPackagedBackend();
  if (!isDev) {
    try {
      await waitForBackend();
    } catch (error) {
      dialog.showErrorBox("Midas could not start", String(error));
      app.quit();
      return;
    }
  }
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("before-quit", () => {
  if (backendProcess) {
    backendProcess.kill();
    backendProcess = null;
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
