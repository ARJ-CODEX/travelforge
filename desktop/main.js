/* TravelForge Windows desktop shell by A.R.J.
   Security: sandboxed renderer, context isolation, no Node exposure, no IPC surface,
   navigation and window-open locked to the local app files. */
"use strict";
const { app, BrowserWindow, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");

/* Packaged: shared files sit beside main.js inside the asar.
   Development: they sit in the parent folder. */
const APP_ROOT = fs.existsSync(path.join(__dirname, "index.html"))
  ? __dirname : path.join(__dirname, "..");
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
    let allowClose = false, exitPromptOpen = false, exitCheckFailed = false;
    w.on("close", (event) => {
      if (allowClose) return;
      event.preventDefault();
      if (exitPromptOpen) return;
      exitPromptOpen = true;
      w.webContents.executeJavaScript(
        "window.__arjRequestExit ? window.__arjRequestExit() : null")
        .then((ok) => {
          exitPromptOpen = false;
          if (ok) { allowClose = true; if (!w.isDestroyed()) w.close(); }
          else if (ok === null) {
            /* Exit hook missing (renderer broke before defining it): fail
               closed once, but a second close attempt still exits instead
               of trapping the window forever on a false resolve. */
            if (exitCheckFailed) { allowClose = true; if (!w.isDestroyed()) w.close(); }
            else exitCheckFailed = true;
          }
        })
        .catch(() => {
          /* Fail closed once so unsaved work is not lost silently if the
             renderer check breaks; a second close attempt still exits. */
          exitPromptOpen = false;
          if (exitCheckFailed) { allowClose = true; if (!w.isDestroyed()) w.close(); }
          else exitCheckFailed = true;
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
  /* No before-quit handler: app.quit() (Ctrl+Q, Quit menu, session end)
     must still pass through the window close guard above so Stay/Exit is
     asked first. Removing window listeners here would silently bypass it.
     This shell creates no child processes, workers, timers, or connections,
     so quitting leaves nothing behind. */
}
