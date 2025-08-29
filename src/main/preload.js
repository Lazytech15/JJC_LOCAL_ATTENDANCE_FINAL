const { contextBridge } = require("electron")

// Minimal preload script for future extensibility
contextBridge.exposeInMainWorld("electronAPI", {
  // Reserved for future Electron-specific functionality if needed
  platform: process.platform,
  version: process.versions.electron,
  getApiBaseUrl: () => 'http://localhost:3001'
})