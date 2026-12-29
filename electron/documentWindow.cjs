const { BrowserWindow } = require('electron');

function createDocumentWindow(options) {
  if (process.platform !== 'darwin') return new BrowserWindow(options);

  // A native macOS Space can still be entering fullscreen when Esc arrives.
  // Keep HTML fullscreen for the slide element, but use the current desktop
  // for the window so entering and leaving the show are synchronous.
  const win = new BrowserWindow({
    ...options,
    webPreferences: { ...options.webPreferences, disableHtmlFullscreenWindowResize: true },
  });
  let enteredForSlides = false;
  win.webContents.on('enter-html-full-screen', () => {
    if (win.isFullScreen() || win.isSimpleFullScreen()) return;
    win.setSimpleFullScreen(true);
    enteredForSlides = true;
  });
  const restoreWindow = () => {
    if (!enteredForSlides || win.isDestroyed()) return;
    enteredForSlides = false;
    if (win.isSimpleFullScreen()) win.setSimpleFullScreen(false);
  };
  win.webContents.on('leave-html-full-screen', restoreWindow);
  win.webContents.on('render-process-gone', restoreWindow);
  return win;
}

module.exports = { createDocumentWindow };
