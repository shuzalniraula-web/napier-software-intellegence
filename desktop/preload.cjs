/**
 * Nykst Overlay — preload script
 * 
 * Bridges Electron's secure sandbox (nodeIntegration: false, contextIsolation: true)
 * with the renderer process. Exposes only the minimal API the overlay needs.
 */

const { contextBridge, ipcRenderer } = require('electron');

// ── Expose a secure namespace to the renderer ───────────────────────
contextBridge.exposeInMainWorld('nykstOverlay, {
  // Load the current verdict from Nykst's backend
  loadVerdict: async (options = {}) => {
    try {
      const response = await fetch('/api/self/blast-radius', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(options.authToken ? { 'Authorization': `Bearer ${options.authToken}` } : {}),
        },
        body: JSON.stringify({
          before: options.beforeCode || '',
          after: options.afterCode || '',
          path: options.path || 'unknown',
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      return data;
    } catch (err) {
      console.error('nykstOverlay loadVerdict error:', err);
      return { verdict: 'unavailable', evidence: err.message };
    }
  },

  // Toggle detail view size (dispatches a CustomEvent for the renderer)
  setDetailView: (visible) => {
    const event = new CustomEvent('nykst:detail-toggle', { detail: visible });
    window.dispatchEvent(event);
  },
});