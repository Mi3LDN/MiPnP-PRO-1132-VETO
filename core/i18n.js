'use strict';
// MiPnP+ PRO translations (v3.0). Works in Node (main process, reports) and in the renderer (window.MiI18n).
// Supports BOTH structured key lookups (k(key, params)) and backward-compatible English prose catalogues.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MiI18n = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const LANGS = [
    { code: 'en', name: 'English', english: 'English' },
    { code: 'es', name: 'Español', english: 'Spanish' },
    { code: 'fr', name: 'Français', english: 'French' },
    { code: 'de', name: 'Deutsch', english: 'German' },
    { code: 'it', name: 'Italiano', english: 'Italian' },
    { code: 'pt', name: 'Português', english: 'Portuguese' },
    { code: 'nl', name: 'Nederlands', english: 'Dutch' },
    { code: 'pl', name: 'Polski', english: 'Polish' },
    { code: 'tr', name: 'Türkçe', english: 'Turkish' },
    { code: 'ar', name: 'العربية', english: 'Arabic', dir: 'rtl' },
    { code: 'hi', name: 'हिन्दी', english: 'Hindi' },
    { code: 'zh', name: '简体中文', english: 'Chinese' },
    { code: 'ja', name: '日本語', english: 'Japanese' },
    { code: 'ko', name: '한국어', english: 'Korean' }
  ];
  const CODES = LANGS.map(l => l.code);
  // Languages the built-in Helvetica PDF can draw (WinAnsi). Others are printed through Chromium.
  const WINANSI = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl'];

  // Pick the first supported language from the system's preferred list (e.g. ["pt-BR", "en-GB"]).
  function detect(preferred) {
    for (const tag of [].concat(preferred || [])) {
      const t = String(tag || '').toLowerCase().replace('_', '-');
      const base = t.split('-')[0];
      if (CODES.includes(base)) return base;
    }
    return 'en';
  }
  const isSupported = code => CODES.includes(code);
  const info = code => LANGS.find(l => l.code === code) || LANGS[0];

  const fill = (s, args) => String(s).replace(/\{(\d+|[a-zA-Z0-9_]+)\}/g, (m, key) => {
    if (Array.isArray(args)) {
      const idx = Number(key);
      return Number.isInteger(idx) && args[idx] !== undefined ? String(args[idx]) : m;
    }
    if (args && typeof args === 'object' && Object.prototype.hasOwnProperty.call(args, key)) {
      return String(args[key]);
    }
    return m;
  });

  const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function translator(locale) {
    const strings = (locale && locale.strings) || {};
    const keys = (locale && locale.keys) || {};
    const code = (locale && locale.code) || 'en';
    const exact = new Map(), templates = [], cache = new Map();
    for (const [en, tx] of Object.entries(strings)) {
      if (!tx) continue;
      if (/\{\d+\}/.test(en)) {
        const parts = en.split(/\{(\d+)\}/);
        let re = '^', order = [], literal = 0;
        parts.forEach((p, i) => {
          if (i % 2) { re += '(.+?)'; order.push(Number(p)); }
          else { re += escapeRe(p); literal += p.length; }
        });
        templates.push({ re: new RegExp(re + '$', 's'), order, tx, literal, dot: en.includes(' · ') });
      } else exact.set(en, tx);
    }
    templates.sort((a, b) => b.literal - a.literal);

    // Structured key lookup with named/positional parameter interpolation + safe fallback.
    function k(key, fallback, params) {
      const template = (code !== 'en' && keys[key]) ? keys[key] : (keys[key] || fallback || key);
      return params !== undefined ? fill(template, params) : String(template);
    }

    function tr(text) {
      if (text === null || text === undefined) return text;
      if (typeof text === 'object' && text.key) return k(text.key, text.fallback, text.params);
      const s = String(text);
      if (code === 'en' || !s.trim()) return s;
      if (cache.has(s)) return cache.get(s);
      let out = exact.get(s);
      if (out === undefined) {
        const lead = s.match(/^\s*/)[0], trail = s.match(/\s*$/)[0], core = s.trim();
        if (core !== s) out = exact.has(core) ? lead + exact.get(core) + trail : undefined;
      }
      const apply = list => {
        for (const t of list) {
          const m = s.match(t.re);
          if (!m) continue;
          const args = [];
          t.order.forEach((slot, i) => { const v = m[i + 1]; args[slot] = /[A-Za-z]{3}/.test(v) ? tr(v) : v; });
          return fill(t.tx, args);
        }
        return undefined;
      };
      if (out === undefined && s.includes(' · ')) {
        out = apply(templates.filter(t => t.dot));
        if (out === undefined) {
          const parts = s.split(' · '), tx = parts.map(p => tr(p));
          if (tx.some((p, i) => p !== parts[i])) out = tx.join(' · ');
        }
      }
      if (out === undefined) out = apply(templates);
      if (out === undefined) out = s;
      if (cache.size < 5000) cache.set(s, out);
      return out;
    }

    function t(template, ...args) {
      if (code === 'en') return fill(template, args);
      const tx = /\{\d+\}/.test(template) ? strings[template] : exact.get(template);
      return tx ? fill(tx, args) : fill(template, args);
    }

    return { code, dir: info(code).dir || 'ltr', tr, t, k, has: en => Boolean(strings[en] || keys[en]) };
  }

  return { LANGS, CODES, WINANSI, detect, isSupported, info, translator, fill };
});
