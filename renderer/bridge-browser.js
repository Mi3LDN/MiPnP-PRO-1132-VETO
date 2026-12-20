'use strict';
// Browser-mode bridge; Electron's secure preload API takes precedence.
(() => {
  if (window.veto) return;
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;

  const params = new URLSearchParams(location.search);
  const token = params.get('t') || '';

  // Scrub the per-session token from the browser URL bar immediately after capture
  // so it never lingers in history or screenshots (server also sets an HttpOnly cookie).
  if (token && typeof history?.replaceState === 'function') {
    params.delete('t');
    const clean = params.toString();
    history.replaceState(null, '', location.pathname + (clean ? '?' + clean : '') + location.hash);
  }

  const callbacks = new Map();
  const tokenSuffix = () => (token ? `?t=${encodeURIComponent(token)}` : '');

  const transport = async (action, body = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['X-Veto-Token'] = token;
    const response = await fetch(`/api/${action}${tokenSuffix()}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      cache: 'no-store',
      credentials: 'same-origin'
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw Error(data.error || 'Local API request failed.');
    return data.result;
  };

  const stream = new EventSource(`/events${tokenSuffix()}`, { withCredentials: true });
  const ready = new Promise(resolve => {
    stream.onopen = () => resolve(true);
    setTimeout(() => resolve(false), 1200);
  });

  for (const event of ['task', 'check', 'start', 'complete', 'toast', 'update', 'manual']) {
    stream.addEventListener(event, message => {
      try {
        const data = JSON.parse(message.data);
        for (const cb of callbacks.get(event) || []) cb(data);
      } catch (error) {
        console.error('Invalid local event', error);
      }
    });
  }

  const on = (event, cb) => {
    const set = callbacks.get(event) || new Set();
    set.add(cb);
    callbacks.set(event, set);
    return () => set.delete(cb);
  };

  const report = (id, format, dl) => {
    if (!/^[a-f0-9-]{36}$/i.test(id) || !['pdf', 'json', 'txt', 'ansi'].includes(format)) {
      throw Error('Invalid report request.');
    }
    const q = new URLSearchParams({ id, format, dl: dl ? 'yes' : 'no' });
    if (token) q.set('t', token);
    const url = `/api/report?${q.toString()}`;
    const a = document.createElement('a');
    a.href = url;
    if (dl) a.download = '';
    else { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    document.body.append(a);
    a.click();
    a.remove();
    return Promise.resolve(true);
  };

  window.veto = Object.freeze({
    transport: 'web',
    bootstrap: async () => { await ready; return transport('bootstrap'); },
    start: () => transport('run:start'),
    meetingStatus: () => transport('zoom:meeting'),
    checkAppUpdate: () => transport('app:update-check'),
    onAppUpdate: () => () => {},
    cancel: () => transport('run:cancel'),
    current: () => transport('run:current'),
    list: () => transport('run:list'),
    detail: id => transport('run:detail', { id }),
    export: (id, format) => report(id, format, true),
    openReport: (id, format) => report(id, format, false),
    preview: action => transport('repair:preview', { action }),
    repair: () => Promise.reject(Error('Desktop application required for repairs.')),
    restore: () => Promise.reject(Error('Desktop application required for recovery.')),
    settings: () => transport('store:read'),
    saveSettings: values => transport('store:update', { values }),
    zoomUpdate: () => transport('zoom:update'),
    openZoom: () => transport('zoom:launch'),
    openLink: key => transport('open:link', { key }),
    recordDeviceTest: (device, status, detail) => transport('device:record', { device, status, detail }),
    onTask: cb => on('task', cb),
    onCheck: cb => on('check', cb),
    onStart: cb => on('start', cb),
    onComplete: cb => on('complete', cb),
    onToast: cb => on('toast', cb),
    onUpdate: cb => on('update', cb),
    onManual: cb => on('manual', cb)
  });
})();
