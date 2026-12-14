// Keep the complete window inside the current display, including after unplugging a monitor.
function fitWindowBounds(mode, current, workArea, previous) {
  if (!['portrait', 'landscape'].includes(mode)) throw new Error('Invalid window layout');
  const height = Math.min(mode === 'portrait' ? (previous?.height || 940) : (previous?.height || 880), workArea.height);
  const width = Math.min(mode === 'portrait' ? (previous?.width || Math.min(620, Math.round(height * 0.74))) : (previous?.width || 1380), workArea.width);
  const origin = mode === 'landscape' && previous ? previous : {
    x: Math.round(current.x + (current.width - width) / 2),
    y: Math.round(current.y + (current.height - height) / 2),
  };
  return {
    x: Math.max(workArea.x, Math.min(origin.x, workArea.x + workArea.width - width)),
    y: Math.max(workArea.y, Math.min(origin.y, workArea.y + workArea.height - height)),
    width, height,
  };
}
// Window resizing changes available space, never the user's chosen text size.
function getWindowScale(value = 1) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(2, Math.max(0.5, value)) : 1;
}
// The discover design is drawn on a 1280×720 canvas. The window shows that canvas at a
// fixed scale (width / 1280) so proportions stay identical as the window resizes.
const DESIGN_CANVAS_WIDTH = 1280;
function getDesignScale(width, designWidth = DESIGN_CANVAS_WIDTH) {
  if (!Number.isFinite(width) || width <= 0) return 1;
  if (!Number.isFinite(designWidth) || designWidth <= 0) return 1;
  return Math.min(3, Math.max(0.5, width / designWidth));
}
function saveWindowZoom(store, direction) {
  if (!['in', 'out', 'reset'].includes(direction)) throw new Error('Invalid zoom direction');
  const settings = store.getSettings() || {};
  const current = getWindowScale(settings.ui_zoom);
  const next = direction === 'reset' ? 1 : Math.round((current + (direction === 'in' ? 0.1 : -0.1)) * 10) / 10;
  store.saveSettings({ ...settings, ui_zoom: getWindowScale(next) });
}
const validBounds = bounds => bounds && ['x', 'y', 'width', 'height'].every(key =>
  Number.isSafeInteger(bounds[key]) && Math.abs(bounds[key]) <= 2147483647)
  && bounds.width > 0 && bounds.height > 0;

function restoreMainWindowBounds(store, screen) {
  try {
    const saved = store.getSettings()?.main_window_state;
    if (!validBounds(saved?.bounds)) return {};
    const display = screen.getAllDisplays().find(item => item.id === saved.displayId) || screen.getPrimaryDisplay();
    if (!display) return {};
    const bounds = fitWindowBounds('landscape', saved.bounds, display.workArea, {
      width: saved.bounds.width, height: saved.bounds.height,
      x: saved.bounds.x, y: saved.bounds.y,
    });
    return { ...bounds,
      minWidth: Math.min(900, bounds.width),
      minHeight: Math.min(620, bounds.height),
    };
  } catch (_) { return {}; }
}

function rememberMainWindowBounds(win, { store, screen, isNormal }) {
  let lastNormal = null;
  let enteringFullScreen = false;
  let persistTimer = null;
  const capture = () => {
    if (win.isDestroyed() || enteringFullScreen || !isNormal()
      || win.isFullScreen?.() || win.isMinimized?.() || win.isVisible?.() === false) return;
    // macOS emits intermediate resize events before maximize; its final normal bounds undo those frames.
    const bounds = win.isMaximized?.() ? win.getNormalBounds?.() : win.getBounds?.();
    if (!validBounds(bounds)) return;
    const display = screen.getDisplayMatching(bounds);
    if (!Number.isSafeInteger(display.id)) return;
    lastNormal = { bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, displayId: display.id };
  };
  const persist = () => {
    if (!lastNormal) return;
    try {
      const settings = store.getSettings();
      if (JSON.stringify(settings.main_window_state) !== JSON.stringify(lastNormal)) {
        store.saveSettings({ ...settings, main_window_state: lastNormal });
      }
    } catch (_) { /* The store reports storage errors; window memory must not block closing. */ }
  };
  const schedulePersist = () => {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      capture();
      persist();
    }, 500);
  };
  capture();
  win.on('move', () => { capture(); schedulePersist(); });
  win.on('resize', () => { capture(); schedulePersist(); });
  win.on('maximize', () => { capture(); schedulePersist(); });
  win.on('will-enter-full-screen', () => { capture(); enteringFullScreen = true; });
  win.on('leave-full-screen', () => { enteringFullScreen = false; capture(); schedulePersist(); });
  win.on('close', () => {
    clearTimeout(persistTimer);
    persistTimer = null;
    capture();
    persist();
  });
}

module.exports = { fitWindowBounds, getWindowScale, getDesignScale, DESIGN_CANVAS_WIDTH, saveWindowZoom, restoreMainWindowBounds, rememberMainWindowBounds };
