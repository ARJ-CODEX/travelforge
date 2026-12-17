/* TravelForge Windows desktop shell by A.R.J.
   Security: sandboxed renderer, context isolation, no Node exposure, no IPC surface,
   navigation and window-open locked to the local app files. */
"use strict";
const { app, BrowserWindow, shell } = require("electron");
const path = require("path");
const { pathToFileURL } = require("url");

const APP_ROOT = path.join(__dirname, "..");
const INDEX_URL = pathToFileURL(path.join(APP_ROOT, "index.html")).href;
let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 380,
    minHeight: 560,
    backgroundColor: "#0b0b0f",
    title: "TravelForge",
    icon: path.join(APP_ROOT, "icon-512.png"),
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    /* Only explicit https booking links may leave the app, in the system browser. */
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(INDEX_URL)) {
      event.preventDefault();
      if (/^https:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
  mainWindow.on("closed", () => { mainWindow = null; });

  /* Back law (2026-12-17): closing the window asks Stay/Exit in-app first,
     with a warning when unsaved work or a running operation would be lost. */
  {
    const w = mainWindow;
    let allowClose = false, exitPromptOpen = false;
    w.on("close", (event) => {
      if (allowClose) return;
      event.preventDefault();
      if (exitPromptOpen) return;
      exitPromptOpen = true;
      w.webContents.executeJavaScript(
        "window.__arjRequestExit ? window.__arjRequestExit() : true")
        .then((ok) => {
          exitPromptOpen = false;
          if (ok) { allowClose = true; if (!w.isDestroyed()) w.close(); }
        })
        .catch(() => {
          exitPromptOpen = false; allowClose = true;
          if (!w.isDestroyed()) w.close();
        });
    });
    w.webContents.on("will-prevent-unload", (event) => {
      if (allowClose) event.preventDefault();
    });
  }

  mainWindow.loadURL(INDEX_URL);
}

/* Single instance: a second launch focuses the existing window instead of spawning processes. */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(createWindow);
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    /* No child processes, workers, timers, or connections are created by this shell,
       so quitting leaves nothing behind. */
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.removeAllListeners();
  });
}
