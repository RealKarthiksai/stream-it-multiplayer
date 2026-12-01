const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('pulseDesktop', {
  isPackagedApp: true,
  platform: process.platform,
});
