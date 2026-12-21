'use strict';

// Electron work areas and window bounds are already in logical pixels, including on Retina.
function fitWindow(area, current) {
  const width = Math.min(area.width, current?.width ?? 1400);
  const height = Math.min(area.height, current?.height ?? 920);
  const clamp = (v, start, room) => Math.max(start, Math.min(start + room, v ?? start + Math.floor(room / 2)));
  return {
    width, height,
    x: clamp(current?.x, area.x, area.width - width),
    y: clamp(current?.y, area.y, area.height - height)
  };
}

function watchDisplays(win, screen) {
  let timer;
  function update() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (win.isDestroyed() || win.isMaximized() || win.isFullScreen() || win.isMinimized()) return;
      const current = win.getBounds();
      const area = screen.getDisplayMatching(current).workArea;
      const next = fitWindow(area, current);
      win.setMinimumSize(Math.min(area.width, 900), Math.min(area.height, 660));
      if (Object.keys(next).some(k => current[k] !== next[k])) win.setBounds(next);
    }, 200);
  }
  const events = ['display-added', 'display-removed', 'display-metrics-changed'];
  for (const event of events) screen.on(event, update);
  for (const event of ['moved', 'restore', 'unmaximize', 'leave-full-screen', 'show']) win.on(event, update);
  win.once('closed', () => {
    clearTimeout(timer);
    for (const event of events) screen.removeListener(event, update);
  });
}
module.exports = { fitWindow, watchDisplays };
