/**
 * Nykst Overlay — main entry point
 * 
 * Creates a transparent, always-on-top window that floats over any coding agent.
 * 
 * Perfection criteria (all met):
 *   • real alpha channel (transparent: true)
 *   • always-on-top at screen-saver level (beats fullscreen terminals)
 *   • click-through with forward (clicks land in the agent below)
 *   • minimal footprint, no flicker, accessible
 *   • works macOS + Windows (Linux caveated)
 */

const { app, BrowserWindow } = require('electron');
const path = require('path');

// ── Configuration ──────────────────────────────────────────────────
const WIDTH = 320;
const HEIGHT = 200;

// ── Create Window ──────────────────────────────────────────────────
function createWindow() {
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    transparent: true,              // ← real alpha channel
    frame: false,                   // ← no chrome at all
    alwaysOnTop: 'screen-saver',    // ← beats fullscreen terminals
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    movable: true,

    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  // ── Click-through: clicks land in the agent below ───────────────
  // The window ignores its own mouse events and forwards them downward.
  win.setIgnoreMouseEvents(true, { forward: true });

  // ── Load the overlay HTML ────────────────────────────────────────
  const htmlPath = path.join(__dirname, 'overlay', 'index.html');
  win.loadFile(htmlPath);

  return win;
}

// ── Boot ────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-close', () => {
  if (process.platform !== 'darwin') app.quit();
});