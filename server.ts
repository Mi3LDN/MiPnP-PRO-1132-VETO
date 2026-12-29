/**
 * Live Web Preview Server for 1132 VETO by MiPnP+ PRO (v3.0.0) on port 3000.
 * Serves the upgraded desktop renderer + real Node diagnostic engine + SSE stream + product website.
 */
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { DiagnosticReport } from './core/types';

// Core zero-dependency CommonJS modules
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { osSummary, OFFICIAL, supportGuidance } = require('./core/diagnostics');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { resolveStateRoot } = require('./core/paths');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { networkPreflight, mediaPermissions } = require('./core/environment');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { preview } = require('./core/repairs');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { deepPreview } = require('./core/advanced');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { AutonomousEngine } = require('./core/engine');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Store } = require('./core/store');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { sanitized } = require('./core/report');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { isSupported } = require('./core/i18n');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pkg = require('./package.json');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const basedir = resolveStateRoot();
fs.mkdirSync(basedir, { recursive: true, mode: 0o700 });

const store = new Store(basedir);
const browserStore = {
  get: () => ({
    ...store.get(),
    automaticZoomUpdates: false,
    automaticSafeMaintenance: false,
    maintenanceConsent: false,
    advancedResetEnabled: false,
    startZoomAfterCare: false,
    closeZoomFirst: false
  }),
  record: (...args: unknown[]) => store.record(...args),
  addBackup: () => { throw new Error('Native desktop app required for file repairs.'); }
};

const engine = new AutonomousEngine(basedir, browserStore, { networkPreflight, mediaPermissions });
const clients = new Set<express.Response>();

function emit(type: string, data: unknown): void {
  const payload = `event: ${type}\ndata: ${JSON.stringify(sanitized(data))}\n\n`;
  for (const client of clients) {
    try { client.write(payload); } catch { clients.delete(client); }
  }
}

engine.on('event', (x: unknown) => emit('task', x));
engine.on('check', (x: unknown) => emit('check', x));
engine.on('start', (x: unknown) => emit('start', x));
engine.on('complete', (x: DiagnosticReport) => emit('complete', x));

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

const crypto = require('node:crypto') as typeof import('node:crypto');
const sessionSecret = crypto.randomBytes(32).toString('hex');
const tokenValid = (t: unknown): boolean => typeof t === 'string'
  && t.length === sessionSecret.length
  && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(sessionSecret));

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) { try { out[k] = decodeURIComponent(v); } catch { out[k] = v; } }
  }
  return out;
}

const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const ALLOWED_ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  const host = String(req.headers.host || '');
  if (!ALLOWED_HOSTS.has(host)) {
    res.status(403).json({ error: 'Non-local host rejected.' });
    return;
  }
  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    res.status(403).json({ error: 'Cross-origin request rejected.' });
    return;
  }
  if (tokenValid(req.query.t)) {
    res.setHeader('Set-Cookie', `veto_preview=${sessionSecret}; HttpOnly; SameSite=Strict; Path=/`);
  }
  next();
});

function requireSession(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const cookies = parseCookies(req.headers.cookie);
  const token = req.query.t || req.headers['x-veto-token'] || cookies.veto_preview;
  if (!tokenValid(token)) {
    res.status(403).json({ error: 'Unauthorised local preview session.' });
    return;
  }
  next();
}

const SAFE_ID = /^[a-f0-9]{8}-[a-f0-9-]{27,36}$/i;
const FILES: Record<string, string> = { pdf: 'summary.pdf', txt: 'summary.txt', json: 'report.json', ansi: 'summary.ansi' };

app.get('/events', requireSession, (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  clients.add(res);
  res.write('retry: 3000\n\n');
  req.on('close', () => clients.delete(res));
});

app.get('/api/report', requireSession, (req, res) => {
  const id = String(req.query.id || '');
  const format = String(req.query.format || '');
  if (!SAFE_ID.test(id) || !Object.prototype.hasOwnProperty.call(FILES, format)) {
    res.status(400).json({ error: 'Invalid report selection.' });
    return;
  }
  try {
    const file = engine.reports.exportFile(id, format);
    const name = `MiPnP-VETO-${id.slice(0, 8)}.${format}`;
    res.setHeader('Content-Type', format === 'pdf' ? 'application/pdf' : format === 'json' ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `${req.query.dl === 'yes' ? 'attachment' : 'inline'}; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

async function dispatch(op: string, arg: Record<string, unknown> = {}): Promise<unknown> {
  switch (op) {
    case 'bootstrap':
      return {
        appVersion: pkg.version,
        system: osSummary(),
        settings: store.get(),
        reports: engine.reports.list().slice(0, 25),
        currentRun: engine.getCurrent(),
        guidance: supportGuidance(),
        platform: process.platform
      };
    case 'run:start': return engine.run({ profile: 'quick' });
    case 'run:cancel': return { accepted: engine.cancel() };
    case 'run:current': return engine.getCurrent();
    case 'run:list': return engine.reports.list().slice(0, 50);
    case 'run:detail': return engine.reports.get(String(arg.id || ''));
    case 'store:read': return store.get();
    case 'store:update': {
      const vals = (arg.values || {}) as Record<string, unknown>;
      const permitted: Record<string, unknown> = {};
      if (typeof vals.reduceMotion === 'boolean') permitted.reduceMotion = vals.reduceMotion;
      if (typeof vals.reportsInEnglish === 'boolean') permitted.reportsInEnglish = vals.reportsInEnglish;
      if (['system', 'light', 'dark'].includes(String(vals.theme))) permitted.theme = vals.theme;
      if (typeof vals.language === 'string' && isSupported(vals.language)) permitted.language = vals.language;
      store.patch(permitted);
      return store.get();
    }
    case 'repair:preview': return arg.action === 'deep' ? deepPreview() : preview(String(arg.action || 'cache'));
    case 'repair:apply': throw new Error('System repairs require the desktop application and native OS authorisation.');
    case 'repair:restore': throw new Error('Recovery restoration requires the desktop application.');
    case 'zoom:update': throw new Error('Zoom installation and updates require the desktop application.');
    case 'zoom:launch': throw new Error('Zoom launch requires the desktop application.');
    case 'support:links': return OFFICIAL;
    case 'zoom:meeting': return { zoomRunning: false, inMeeting: false, checked: false, evidence: [] };
    case 'device:record': {
      const device = String(arg.device || '');
      const status = String(arg.status || '');
      const detail = typeof arg.detail === 'string' ? arg.detail : '';
      return store.setDeviceTest(device, status, detail);
    }
    case 'app:update-check': return require('./core/app-update').checkAppUpdate();
    default: throw new Error('Unsupported operation.');
  }
}

app.post('/api/:op', requireSession, async (req, res) => {
  try {
    const result = await dispatch(req.params.op, req.body || {});
    res.json({ ok: true, result: sanitized(result) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Static assets (renderer, assets, core/i18n.js only, locales, website)
app.use('/renderer', express.static(path.join(ROOT, 'renderer'), { etag: false }));
app.use('/assets', express.static(path.join(ROOT, 'assets'), { etag: false }));
app.use('/locales', express.static(path.join(ROOT, 'locales'), { etag: false }));
app.get('/core/i18n.js', (_req, res) => res.sendFile(path.join(ROOT, 'core', 'i18n.js')));
app.use('/website', express.static(path.join(ROOT, 'website'), { etag: false }));

app.get('/', (_req, res) => {
  res.redirect(`/renderer/index.html?t=${sessionSecret}`);
});

// The diagnostic engine is for local preview only; host the static website separately.
// Do not expose unauthenticated reports or control endpoints on a public interface.
app.listen(PORT, '127.0.0.1', () => {
  console.log(`MiPnP+ PRO 1132 VETO v${pkg.version} preview running on http://127.0.0.1:${PORT}/renderer/index.html?t=${sessionSecret}`);
});
