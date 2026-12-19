'use strict';
// MiPnP+ PRO translations. Works in Node (main process, reports) and in the renderer (window.MiI18n).
// English text is the key. A catalogue maps English strings, including templates with {0}, {1}…
// placeholders, to translated strings. Anything not in the catalogue is shown in English.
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

  const fill = (s, args) => String(s).replace(/\{(\d+)\}/g, (m, i) => (args[i] === undefined ? m : String(args[i])));
  const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function translator(locale) {
    const strings = (locale && locale.strings) || {};
    const code = (locale && locale.code) || 'en';
    const exact = new Map(), templates = [], cache = new Map();
    for (const [en, tx] of Object.entries(strings)) {
      if (!tx) continue;
      if (/\{\d+\}/.test(en)) {
        const parts = en.split(/\{(\d+)\}/);
        let re = '^', order = [], literal = 0;
        parts.forEach((p, i) => { if (i % 2) { re += '(.+?)'; order.push(Number(p)); } else { re += escapeRe(p); literal += p.length; } });
        templates.push({ re: new RegExp(re + '$', 's'), order, tx, literal, dot: en.includes(' · ') });
      } else exact.set(en, tx);
    }
    // Most specific templates first (more fixed text wins).
    templates.sort((a, b) => b.literal - a.literal);

    // Translate a whole English string, such as an engine message with numbers already filled in.
    function tr(text) {
      if (text === null || text === undefined) return text;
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
        // A pattern that itself contains " · " wins; otherwise treat it as a list and translate each part.
        out = apply(templates.filter(t => t.dot));
        if (out === undefined) { const parts = s.split(' · '), tx = parts.map(p => tr(p)); if (tx.some((p, i) => p !== parts[i])) out = tx.join(' · '); }
      }
      if (out === undefined) out = apply(templates);
      if (out === undefined) out = s;
      if (cache.size < 5000) cache.set(s, out);
      return out;
    }
    // Format an English template with values, in the current language.
    function t(template, ...args) {
      if (code === 'en') return fill(template, args);
      const tx = /\{\d+\}/.test(template) ? strings[template] : exact.get(template);
      return tx ? fill(tx, args) : fill(template, args);
    }
    return { code, dir: info(code).dir || 'ltr', tr, t, has: en => Boolean(strings[en]) };
  }

  return { LANGS, CODES, WINANSI, detect, isSupported, info, translator, fill };
});
